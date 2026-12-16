use super::PgDocumentStore;
use crate::{
    auth::Principal,
    drive::*,
    error::{EngineError, Result},
};
use async_trait::async_trait;
use sqlx::types::Json;
use uuid::Uuid;

#[async_trait]
impl DriveStore for PgDocumentStore {
    async fn drive_list(&self, actor: &Principal) -> Result<Vec<View>> {
        let mut tx = self.scoped(actor.tenant_id()).await?;
        let rows: Vec<(bool, Json<Item>)> = sqlx::query_as(
            "SELECT owner_id=$2, metadata FROM ovf.drive_item WHERE tenant_id=$1 AND
             (owner_id=$2 OR metadata->>'organization'='true' OR (metadata->'readers') ? $2)",
        )
        .bind(actor.tenant_id())
        .bind(actor.user_id())
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(rows
            .into_iter()
            .filter_map(|(own, Json(item))| item.view(own, actor.user_id()))
            .collect())
    }
    async fn drive_read(&self, actor: &Principal, id: Uuid) -> Result<(Item, Vec<u8>)> {
        let mut tx = self.scoped(actor.tenant_id()).await?;
        let (own,Json(mut item),bytes):(bool,Json<Item>,Vec<u8>)=sqlx::query_as(
          "SELECT owner_id=$3,metadata,body FROM ovf.drive_item WHERE tenant_id=$1 AND id=$2 AND body IS NOT NULL
          AND metadata->>'trashed'='false' AND (owner_id=$3 OR metadata->>'organization'='true' OR (metadata->'readers') ? $3)")
          .bind(actor.tenant_id()).bind(id).bind(actor.user_id()).fetch_optional(&mut *tx).await?.ok_or(EngineError::NotFound)?;
        if !item.readable(own, actor.user_id()) {
            return Err(EngineError::NotFound);
        }
        tx.commit().await?;
        item.readers.clear();
        Ok((item, bytes))
    }
    async fn drive_write(
        &self,
        actor: &Principal,
        c: &Change,
        bytes: Option<Vec<u8>>,
    ) -> Result<()> {
        let (tenant, user) = (actor.tenant_id(), actor.user_id());
        let mut tx = self.scoped(tenant).await?;
        // One writer per tenant keeps quota checks and all parent transitions atomic.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 33))")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        let prior: Option<String>=sqlx::query_scalar("SELECT fingerprint FROM ovf.drive_event WHERE tenant_id=$1 AND owner_id=$2 AND operation=$3")
            .bind(tenant).bind(user).bind(c.operation).fetch_optional(&mut *tx).await?;
        if let Some(old) = prior {
            return c.replay(&old);
        }
        let (total,count):(i64,i64)=sqlx::query_as(
            "SELECT coalesce(sum((metadata->>'size')::int),0),count(*) FROM ovf.drive_item WHERE tenant_id=$1")
            .bind(tenant).fetch_one(&mut *tx).await?;
        let items: Vec<Item> = sqlx::query_scalar::<_, Json<Item>>(
            "SELECT metadata FROM ovf.drive_item WHERE tenant_id=$1 AND owner_id=$2",
        )
        .bind(tenant)
        .bind(user)
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|row| row.0)
        .collect();
        let next = c.plan(&items, total as u64, count as usize, user)?;
        if next.is_none() {
            sqlx::query("UPDATE ovf.drive_transfer SET phase='deleting',updated=now() WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 AND phase='ready'")
                .bind(tenant).bind(user).bind(c.id).execute(&mut *tx).await?;
        }
        let changed=match next {
            Some(item) if c.revision==0=>sqlx::query("INSERT INTO ovf.drive_item (tenant_id,id,owner_id,metadata,body) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING")
              .bind(tenant).bind(c.id).bind(user).bind(Json(item)).bind(bytes).execute(&mut *tx).await?,
            Some(item)=>sqlx::query("UPDATE ovf.drive_item SET metadata=$4 WHERE tenant_id=$1 AND id=$2 AND owner_id=$3")
              .bind(tenant).bind(c.id).bind(user).bind(Json(item)).execute(&mut *tx).await?,
            None=>sqlx::query("DELETE FROM ovf.drive_item WHERE tenant_id=$1 AND id=$2 AND owner_id=$3")
              .bind(tenant).bind(c.id).bind(user).execute(&mut *tx).await?,
        };
        if changed.rows_affected() != 1 {
            return Err(EngineError::Conflict("item already exists".into()));
        }
        sqlx::query("INSERT INTO ovf.drive_event (tenant_id,owner_id,operation,item_id,fingerprint,revision) VALUES($1,$2,$3,$4,$5,$6)")
            .bind(tenant).bind(user).bind(c.operation).bind(c.id).bind(c.fingerprint()?).bind(i64::from(c.revision)+1).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}
