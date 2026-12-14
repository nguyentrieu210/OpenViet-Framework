//! Ordered, resumable Cloud uploads. PostgreSQL owns permissions, leases and publication.
//! Objects are immutable blocks in a separate bucket, never application attachments.
use super::PgDocumentStore;
use crate::{
    auth::Principal,
    blob::{sanitize_content_type, sanitize_filename, sha256_hex, BlobStore},
    drive::{Action, Change, Item, OBJECT_QUOTA, OBJECT_TENANT_QUOTA},
    error::{EngineError, Result},
};
use serde::{Deserialize, Serialize};
use sqlx::{types::Json, Postgres, Transaction};
use std::sync::Arc;
use uuid::Uuid;

pub const PART: usize = 4 * 1024 * 1024;
pub const MAX_FILE: u64 = 1024 * 1024 * 1024;

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub name: String,
    pub parent: Option<Uuid>,
    pub size: u64,
    pub content_type: String,
    pub hashes: Vec<String>,
}
impl Manifest {
    pub fn from_bytes(
        name: String,
        parent: Option<Uuid>,
        content_type: String,
        data: &[u8],
    ) -> Self {
        Self {
            name,
            parent,
            content_type,
            size: data.len() as u64,
            hashes: data.chunks(PART).map(sha256_hex).collect(),
        }
    }
    fn normalize(&mut self) -> Result<()> {
        if self.size > MAX_FILE
            || self.hashes.len() != self.size.div_ceil(PART as u64) as usize
            || self.hashes.iter().any(|s| {
                s.len() != 64
                    || !s
                        .bytes()
                        .all(|v| v.is_ascii_hexdigit() && !v.is_ascii_uppercase())
            })
        {
            return Err(EngineError::BadRequest("invalid file manifest".into()));
        }
        self.name = sanitize_filename(&self.name)?;
        self.content_type = sanitize_content_type(Some(&self.content_type));
        Ok(())
    }
    fn verify(&self, index: usize, bytes: &[u8]) -> Result<()> {
        if index >= self.hashes.len()
            || bytes.len() != PART.min(self.size as usize - index * PART)
            || sha256_hex(bytes) != self.hashes[index]
        {
            return Err(EngineError::BadRequest("block mismatch".into()));
        }
        Ok(())
    }
    fn command(&self, id: Uuid) -> Change {
        Change {
            id,
            operation: id,
            revision: 0,
            change: Action::Upload {
                name: self.name.clone(),
                parent: self.parent,
                size: self.size,
                content_type: self.content_type.clone(),
                hash: sha256_hex(self.hashes.concat().as_bytes()),
            },
        }
    }
}
#[derive(Clone)]
pub struct ObjectDrive {
    db: Arc<PgDocumentStore>,
    storage: Arc<dyn BlobStore>,
}
#[derive(Serialize)]
pub struct Progress {
    pub next: usize,
    pub complete: bool,
}
#[derive(Serialize)]
pub struct Usage {
    pub used: i64,
    pub reserved: i64,
    pub organization_used: i64,
    pub organization_reserved: i64,
    pub organization_count: i64,
}
pub struct Download {
    pub item: Item,
    prefix: Uuid,
    tenant: Uuid,
    manifest: Manifest,
    storage: Arc<dyn BlobStore>,
}
fn key(prefix: Uuid, i: usize) -> String {
    format!("drive-{prefix}-{i}")
}
impl Download {
    pub fn parts(&self) -> usize {
        self.manifest.hashes.len()
    }
    pub async fn read(&self, i: usize) -> Result<Vec<u8>> {
        if i >= self.parts() {
            return Err(EngineError::NotFound);
        }
        let bytes = self.storage.get(self.tenant, &key(self.prefix, i)).await?;
        self.manifest.verify(i, &bytes)?;
        Ok(bytes)
    }
}
fn check(actor: &Principal) -> Result<()> {
    if actor.can_access_workbench() {
        Ok(())
    } else {
        Err(EngineError::Denied)
    }
}
fn conflict(s: &str) -> EngineError {
    EngineError::Conflict(s.into())
}
type Tx<'a> = Transaction<'a, Postgres>;
type UploadRow = (Uuid, Json<Manifest>, i32, String);
impl ObjectDrive {
    pub fn new(db: Arc<PgDocumentStore>, storage: Arc<dyn BlobStore>) -> Self {
        Self { db, storage }
    }
    async fn locked(&self, a: &Principal) -> Result<Tx<'_>> {
        check(a)?;
        let mut tx = self.db.scoped(a.tenant_id()).await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,33))")
            .bind(a.tenant_id().to_string())
            .execute(&mut *tx)
            .await?;
        Ok(tx)
    }
    pub async fn usage(&self, a: &Principal) -> Result<Usage> {
        check(a)?;
        let mut tx = self.db.scoped(a.tenant_id()).await?;
        let (used,organization_used,organization_count):(i64,i64,i64)=sqlx::query_as(
            "SELECT coalesce(sum((metadata->>'size')::int) FILTER (WHERE owner_id=$2),0),coalesce(sum((metadata->>'size')::int),0),count(*) FROM ovf.drive_item WHERE tenant_id=$1")
            .bind(a.tenant_id()).bind(a.user_id()).fetch_one(&mut *tx).await?;
        let (reserved,organization_reserved):(i64,i64)=sqlx::query_as("SELECT coalesce(sum((manifest->>'size')::int) FILTER (WHERE owner_id=$2),0),coalesce(sum((manifest->>'size')::int),0) FROM ovf.drive_transfer WHERE tenant_id=$1 AND phase='open'")
            .bind(a.tenant_id()).bind(a.user_id()).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(Usage {
            used,
            reserved,
            organization_used,
            organization_reserved,
            organization_count,
        })
    }
    async fn plan(tx: &mut Tx<'_>, a: &Principal, id: Uuid, m: &Manifest) -> Result<Item> {
        let (mine,total,slots):(i64,i64,i64)=sqlx::query_as(
            "SELECT coalesce(sum((manifest->>'size')::int) FILTER (WHERE owner_id=$2),0),coalesce(sum((manifest->>'size')::int),0),count(*) FILTER (WHERE owner_id=$2)
             FROM ovf.drive_transfer WHERE tenant_id=$1 AND phase='open' AND id<>$3")
            .bind(a.tenant_id()).bind(a.user_id()).bind(id).fetch_one(&mut **tx).await?;
        let (used,count):(i64,i64)=sqlx::query_as("SELECT coalesce(sum((metadata->>'size')::int),0),count(*) FROM ovf.drive_item WHERE tenant_id=$1")
            .bind(a.tenant_id()).fetch_one(&mut **tx).await?;
        let pending:i64=sqlx::query_scalar("SELECT count(*) FROM ovf.drive_transfer WHERE tenant_id=$1 AND phase='open' AND id<>$2")
            .bind(a.tenant_id()).bind(id).fetch_one(&mut **tx).await?;
        let rows: Vec<Item> = sqlx::query_scalar::<_, Json<Item>>(
            "SELECT metadata FROM ovf.drive_item WHERE tenant_id=$1 AND owner_id=$2",
        )
        .bind(a.tenant_id())
        .bind(a.user_id())
        .fetch_all(&mut **tx)
        .await?
        .into_iter()
        .map(|i| i.0)
        .collect();
        if rows.len() + slots as usize >= 500 || slots >= 16 {
            return Err(conflict("drive quota exceeded"));
        }
        m.command(id)
            .plan_with_limits(
                &rows,
                (used + total) as u64,
                (count + pending) as usize,
                a.user_id(),
                (
                    OBJECT_QUOTA.saturating_sub(mine as u64),
                    OBJECT_TENANT_QUOTA,
                ),
            )?
            .ok_or(EngineError::NotFound)
    }
    async fn row(tx: &mut Tx<'_>, a: &Principal, id: Uuid) -> Result<Option<UploadRow>> {
        Ok(sqlx::query_as("SELECT prefix,manifest,next_part,phase FROM ovf.drive_transfer WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 FOR UPDATE")
            .bind(a.tenant_id()).bind(a.user_id()).bind(id).fetch_optional(&mut **tx).await?)
    }
    pub async fn start(&self, a: &Principal, id: Uuid, mut m: Manifest) -> Result<Progress> {
        m.normalize()?;
        let mut tx = self.locked(a).await?;
        if let Some((_, Json(prior), next, phase)) = Self::row(&mut tx, a, id).await? {
            if prior != m || phase == "deleting" {
                return Err(conflict("operation already used"));
            }
            tx.commit().await?;
            return Ok(Progress {
                next: next as usize,
                complete: phase == "ready",
            });
        }
        let used:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ovf.drive_event WHERE tenant_id=$1 AND owner_id=$2 AND operation=$3) OR EXISTS(SELECT 1 FROM ovf.drive_item WHERE tenant_id=$1 AND id=$3)")
            .bind(a.tenant_id()).bind(a.user_id()).bind(id).fetch_one(&mut *tx).await?;
        if used {
            return Err(conflict("operation already used"));
        }
        Self::plan(&mut tx, a, id, &m).await?;
        let inserted=sqlx::query("INSERT INTO ovf.drive_transfer(tenant_id,id,owner_id,prefix,manifest,phase) VALUES($1,$2,$3,$4,$5,'open') ON CONFLICT DO NOTHING")
            .bind(a.tenant_id()).bind(id).bind(a.user_id()).bind(Uuid::new_v4()).bind(Json(m)).execute(&mut *tx).await?;
        if inserted.rows_affected() != 1 {
            return Err(conflict("operation already used"));
        }
        tx.commit().await?;
        Ok(Progress {
            next: 0,
            complete: false,
        })
    }
    pub async fn put(&self, a: &Principal, id: Uuid, i: usize, bytes: Vec<u8>) -> Result<Progress> {
        check(a)?;
        let mut tx = self.db.scoped(a.tenant_id()).await?;
        let (prefix, Json(m), next, phase) = Self::row(&mut tx, a, id)
            .await?
            .ok_or(EngineError::NotFound)?;
        let next = next as usize;
        if phase == "deleting" || i > next {
            return Err(conflict("invalid upload position"));
        }
        m.verify(i, &bytes)?;
        if i == next {
            self.storage
                .put(a.tenant_id(), &key(prefix, i), bytes)
                .await?;
            sqlx::query("UPDATE ovf.drive_transfer SET next_part=next_part+1,updated=now() WHERE tenant_id=$1 AND id=$2 AND phase='open'")
                .bind(a.tenant_id()).bind(id).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(Progress {
            next: next.max(i + 1),
            complete: phase == "ready",
        })
    }
    pub async fn finish(&self, a: &Principal, id: Uuid) -> Result<()> {
        let mut tx = self.locked(a).await?;
        let (_, Json(m), next, phase) = Self::row(&mut tx, a, id)
            .await?
            .ok_or(EngineError::NotFound)?;
        if phase == "ready" {
            return Ok(());
        }
        if phase != "open" || next as usize != m.hashes.len() {
            return Err(conflict("incomplete upload"));
        }
        let item = Self::plan(&mut tx, a, id, &m).await?;
        let inserted=sqlx::query("INSERT INTO ovf.drive_item (tenant_id,id,owner_id,metadata,external_body) VALUES ($1,$2,$3,$4,true) ON CONFLICT DO NOTHING")
            .bind(a.tenant_id()).bind(id).bind(a.user_id()).bind(Json(item)).execute(&mut *tx).await?;
        if inserted.rows_affected() != 1 {
            return Err(conflict("item already exists"));
        }
        sqlx::query("INSERT INTO ovf.drive_event (tenant_id,owner_id,operation,item_id,fingerprint,revision) VALUES ($1,$2,$3,$3,$4,1)")
            .bind(a.tenant_id()).bind(a.user_id()).bind(id).bind(m.command(id).fingerprint()?).execute(&mut *tx).await?;
        sqlx::query("UPDATE ovf.drive_transfer SET phase='ready',updated=now() WHERE tenant_id=$1 AND id=$2")
            .bind(a.tenant_id()).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn cancel(&self, a: &Principal, id: Uuid) -> Result<()> {
        check(a)?;
        let mut tx = self.db.scoped(a.tenant_id()).await?;
        sqlx::query("UPDATE ovf.drive_transfer SET phase='deleting',updated=now() WHERE tenant_id=$1 AND owner_id=$2 AND id=$3 AND phase='open'")
            .bind(a.tenant_id()).bind(a.user_id()).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn download(&self, a: &Principal, id: Uuid) -> Result<Option<Download>> {
        check(a)?;
        let mut tx = self.db.scoped(a.tenant_id()).await?;
        let found:Option<(bool,Json<Item>,Uuid,Json<Manifest>)>=sqlx::query_as(
            "SELECT d.owner_id=$3,d.metadata,t.prefix,t.manifest FROM ovf.drive_item d JOIN ovf.drive_transfer t USING(tenant_id,id,owner_id)
             WHERE d.tenant_id=$1 AND d.id=$2 AND d.external_body AND t.phase='ready' AND
             (d.owner_id=$3 OR d.metadata->>'organization'='true' OR (d.metadata->'readers') ? $3)")
            .bind(a.tenant_id()).bind(id).bind(a.user_id()).fetch_optional(&mut *tx).await?;
        tx.commit().await?;
        let Some((own, Json(mut item), prefix, Json(manifest))) = found else {
            return Ok(None);
        };
        if !item.readable(own, a.user_id()) {
            return Err(EngineError::NotFound);
        }
        item.readers.clear();
        Ok(Some(Download {
            item,
            prefix,
            tenant: a.tenant_id(),
            manifest,
            storage: self.storage.clone(),
        }))
    }
    // Run only from the service's tenant maintenance loop. At most one legacy file
    // per transaction. Readers see either the old bytes or a verified manifest.
    pub async fn migrate_one(&self, tenant: Uuid) -> Result<bool> {
        let mut tx = self.db.scoped(tenant).await?;
        let found:Option<(String,Json<Item>,Vec<u8>)>=sqlx::query_as(
            "SELECT owner_id,metadata,body FROM ovf.drive_item WHERE tenant_id=$1 AND body IS NOT NULL LIMIT 1 FOR UPDATE SKIP LOCKED")
            .bind(tenant).fetch_optional(&mut *tx).await?;
        let Some((owner, Json(item), data)) = found else {
            tx.commit().await?;
            return Ok(false);
        };
        let m = Manifest::from_bytes(item.name, item.parent, item.content_type, &data);
        let prefix = item.id;
        for (i, block) in data.chunks(PART).enumerate() {
            let name = key(prefix, i);
            self.storage.put(tenant, &name, block.to_vec()).await?;
            m.verify(i, &self.storage.get(tenant, &name).await?)?;
        }
        sqlx::query("INSERT INTO ovf.drive_transfer(tenant_id,id,owner_id,prefix,manifest,next_part,phase) VALUES($1,$2,$3,$2,$4,$5,'ready')")
            .bind(tenant).bind(item.id).bind(owner).bind(Json(&m)).bind(m.hashes.len() as i32).execute(&mut *tx).await?;
        sqlx::query(
            "UPDATE ovf.drive_item SET body=NULL,external_body=true WHERE tenant_id=$1 AND id=$2",
        )
        .bind(tenant)
        .bind(item.id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(true)
    }
    pub async fn sweep(&self, tenant: Uuid) -> Result<()> {
        let mut tx = self.db.scoped(tenant).await?;
        let rows:Vec<(Uuid,Uuid,i32)>=sqlx::query_as(
            "UPDATE ovf.drive_transfer SET phase='deleting' WHERE tenant_id=$1 AND (phase='deleting' OR (phase='open' AND updated < now()-interval '24 hours')) RETURNING id,prefix,next_part")
            .bind(tenant).fetch_all(&mut *tx).await?;
        tx.commit().await?;
        for (id, prefix, next) in rows {
            // Include the possibly written but unacknowledged block.
            for i in 0..=next as usize {
                self.storage.delete(tenant, &key(prefix, i)).await?;
            }
            let mut tx = self.db.scoped(tenant).await?;
            sqlx::query("DELETE FROM ovf.drive_transfer WHERE tenant_id=$1 AND id=$2 AND prefix=$3 AND phase='deleting'")
                .bind(tenant).bind(id).bind(prefix).execute(&mut *tx).await?;
            tx.commit().await?;
        }
        Ok(())
    }
}
