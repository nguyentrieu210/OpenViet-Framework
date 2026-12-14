//! Workbench messaging. Never publish chat bodies on the tenant-wide event bus.
use super::PgDocumentStore;
use crate::{error::Result, EngineError, Principal};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Postgres, Transaction};
use std::sync::Arc;
use uuid::Uuid;

pub struct TeamChat(pub Arc<PgDocumentStore>);
type Tx<'a> = Transaction<'a, Postgres>;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum ChatAction {
    Create {
        id: Uuid,
        name: String,
        members: Vec<String>,
    },
    Send {
        room: Uuid,
        operation: Uuid,
        text: String,
    },
    Seen {
        room: Uuid,
        seq: i64,
    },
}
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct ChatQuery {
    pub room: Option<Uuid>,
    pub before: Option<i64>,
    pub directory: Option<bool>,
}
fn invalid() -> EngineError {
    EngineError::BadRequest("invalid chat input".into())
}
fn valid_text(s: &str, n: usize) -> bool {
    !s.is_empty()
        && s.chars().count() <= n
        && !s.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
}

const DIRECTORY:&str="SELECT u.user_id,coalesce(n.display_name,u.display_name) AS name
 FROM ovf.tenant_user u LEFT JOIN ovf.identity_membership m USING(tenant_id,user_id)
 LEFT JOIN ovf.account_name n USING(identity_key)
 WHERE u.tenant_id=$1 AND u.status='active' AND u.user_type='system' AND (m.status IS NULL OR m.status='active')";
impl TeamChat {
    async fn begin(&self, a: &Principal) -> Result<Tx<'_>> {
        if !a.can_access_workbench() {
            return Err(EngineError::Denied);
        }
        let mut tx = self.0.scoped(a.tenant_id()).await?;
        if !sqlx::query_scalar::<_, bool>(&format!("SELECT EXISTS({DIRECTORY} AND u.user_id=$2)"))
            .bind(a.tenant_id())
            .bind(a.user_id())
            .fetch_one(&mut *tx)
            .await?
        {
            return Err(EngineError::Denied);
        }
        Ok(tx)
    }
    async fn check(tx: &mut Tx<'_>, a: &Principal, id: Uuid) -> Result<()> {
        if !id.is_nil() && !sqlx::query_scalar::<_,bool>("SELECT EXISTS(SELECT FROM ovf.chat_room WHERE tenant_id=$1 AND id=$2 AND $3=ANY(members))")
     .bind(a.tenant_id()).bind(id).bind(a.user_id()).fetch_one(&mut **tx).await? {return Err(EngineError::NotFound)}
        Ok(())
    }
    pub async fn read(&self, a: &Principal, q: ChatQuery) -> Result<Value> {
        let mut tx = self.begin(a).await?;
        let tenant = a.tenant_id();
        let user = a.user_id();
        let rooms: Vec<Value> = sqlx::query_scalar(
            "WITH r AS (SELECT $3::uuid id,'Kênh chung' AS name, NULL::text[] AS members
     UNION ALL SELECT id,name,members FROM ovf.chat_room WHERE tenant_id=$1 AND $2=ANY(members))
     SELECT jsonb_build_object('id',r.id,'name',r.name,'members',r.members,'unread',
       (SELECT count(*) FROM (SELECT 1 FROM ovf.chat_message m WHERE m.tenant_id=$1 AND m.room=r.id
          AND m.seq>coalesce(s.seq,0) AND m.sender<>$2 LIMIT 100) n))
     FROM r LEFT JOIN ovf.chat_seen s ON s.tenant_id=$1 AND s.reader=$2 AND s.room=r.id
     ORDER BY (r.id=$3) DESC, r.name,r.id",
        )
        .bind(tenant)
        .bind(user)
        .bind(Uuid::nil())
        .fetch_all(&mut *tx)
        .await?;
        let mut messages = vec![];
        if let Some(room) = q.room {
            Self::check(&mut tx, a, room).await?;
            messages=sqlx::query_scalar::<_,Value>(&format!(
       "SELECT jsonb_build_object('seq',v.seq,'text',v.body,'sent',v.sent_at,'sender',v.sender,'name',d.name,'operation',v.operation)
        FROM (SELECT * FROM ovf.chat_message WHERE tenant_id=$1 AND room=$2 AND seq<$3 ORDER BY seq DESC LIMIT 60) v
        LEFT JOIN ({DIRECTORY}) d ON d.user_id=v.sender ORDER BY v.seq"))
        .bind(tenant).bind(room).bind(q.before.unwrap_or(i64::MAX)).fetch_all(&mut *tx).await?;
        }
        let mut people = vec![];
        if q.directory.unwrap_or(false) {
            people = sqlx::query_scalar::<_, Value>(&format!(
                "SELECT to_jsonb(d) FROM ({DIRECTORY}) d ORDER BY name,user_id LIMIT 1000"
            ))
            .bind(tenant)
            .fetch_all(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(json!({"rooms":rooms,"messages":messages,"people":people}))
    }
    pub async fn write(&self, a: &Principal, action: ChatAction) -> Result<()> {
        let mut tx = self.begin(a).await?;
        let tenant = a.tenant_id();
        let user = a.user_id();
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,35))")
            .bind(tenant.to_string())
            .execute(&mut *tx)
            .await?;
        match action {
            ChatAction::Create {
                id,
                name,
                mut members,
            } => {
                let name = name.trim();
                if id.is_nil()
                    || !valid_text(name, 64)
                    || name.chars().any(char::is_control)
                    || members.len() > 100
                {
                    return Err(invalid());
                }
                members.push(user.to_string());
                members.sort();
                members.dedup();
                if !(2..=100).contains(&members.len()) {
                    return Err(invalid());
                }
                let valid: i64 = sqlx::query_scalar(&format!(
                    "SELECT count(*) FROM ({DIRECTORY}) d WHERE user_id=ANY($2)"
                ))
                .bind(tenant)
                .bind(&members)
                .fetch_one(&mut *tx)
                .await?;
                if valid != members.len() as i64 {
                    return Err(invalid());
                }
                let prior:Option<bool>=sqlx::query_scalar("SELECT creator=$3 AND name=$4 AND members=$5 FROM ovf.chat_room WHERE tenant_id=$1 AND id=$2")
         .bind(tenant).bind(id).bind(user).bind(name).bind(&members).fetch_optional(&mut *tx).await?;
                if prior == Some(false) {
                    return Err(EngineError::Conflict("room already used".into()));
                }
                if prior.is_none() {
                    let count: i64 =
                        sqlx::query_scalar("SELECT count(*) FROM ovf.chat_room WHERE tenant_id=$1")
                            .bind(tenant)
                            .fetch_one(&mut *tx)
                            .await?;
                    if count >= 200 {
                        return Err(EngineError::Conflict("room limit".into()));
                    }
                    sqlx::query("INSERT INTO ovf.chat_room(tenant_id,id,name,creator,members) VALUES($1,$2,$3,$4,$5)")
          .bind(tenant).bind(id).bind(name).bind(user).bind(members).execute(&mut *tx).await?;
                }
            }
            ChatAction::Send {
                room,
                operation,
                text,
            } => {
                Self::check(&mut tx, a, room).await?;
                let text = text.trim();
                if !valid_text(text, 2000) {
                    return Err(invalid());
                }
                let prior:Option<bool>=sqlx::query_scalar("SELECT room=$4 AND body=$5 FROM ovf.chat_message WHERE tenant_id=$1 AND sender=$2 AND operation=$3")
         .bind(tenant).bind(user).bind(operation).bind(room).bind(text).fetch_optional(&mut *tx).await?;
                if prior == Some(false) {
                    return Err(EngineError::Conflict("message already used".into()));
                }
                if prior.is_none() {
                    let count:i64=sqlx::query_scalar("SELECT count(*) FROM ovf.chat_message WHERE tenant_id=$1 AND sender=$2 AND sent_at>now()-interval '1 minute'")
          .bind(tenant).bind(user).fetch_one(&mut *tx).await?;
                    if count >= 45 {
                        return Err(EngineError::Conflict("chat rate".into()));
                    }
                    sqlx::query("INSERT INTO ovf.chat_message(tenant_id,room,sender,operation,body) VALUES($1,$2,$3,$4,$5)")
           .bind(tenant).bind(room).bind(user).bind(operation).bind(text).execute(&mut *tx).await?;
                }
            }
            ChatAction::Seen { room, seq } => {
                Self::check(&mut tx, a, room).await?;
                sqlx::query("INSERT INTO ovf.chat_seen(tenant_id,room,reader,seq)
        SELECT tenant_id,room,$3,seq FROM ovf.chat_message WHERE tenant_id=$1 AND room=$2 AND seq=$4
        ON CONFLICT(tenant_id,room,reader) DO UPDATE SET seq=greatest(ovf.chat_seen.seq,excluded.seq)")
        .bind(tenant).bind(room).bind(user).bind(seq).execute(&mut *tx).await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }
}
