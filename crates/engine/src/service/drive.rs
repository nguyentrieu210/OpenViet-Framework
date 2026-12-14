use super::DocumentService;
use crate::{
    auth::Principal,
    drive::*,
    error::{EngineError, Result},
};
use uuid::Uuid;

fn check(actor: &Principal) -> Result<()> {
    if actor.can_access_workbench() {
        Ok(())
    } else {
        Err(EngineError::Denied)
    }
}
impl DocumentService {
    pub async fn personal_files(&self, actor: &Principal) -> Result<Vec<View>> {
        check(actor)?;
        self.store.drive_list(actor).await
    }
    pub async fn personal_file(&self, actor: &Principal, id: Uuid) -> Result<(Item, Vec<u8>)> {
        check(actor)?;
        self.store.drive_read(actor, id).await
    }
    pub async fn change_drive(
        &self,
        actor: &Principal,
        c: &Change,
        bytes: Option<Vec<u8>>,
    ) -> Result<()> {
        check(actor)?;
        match (&c.change, bytes.as_deref()) {
            (Action::Upload { size, hash, .. }, Some(data))
                if *size == data.len() as u64
                    && data.len() <= crate::blob::MAX_ATTACHMENT_BYTES
                    && *hash == crate::blob::sha256_hex(data) =>
            {
                ()
            }
            (Action::Upload { .. }, _) | (_, Some(_)) => {
                return Err(EngineError::BadRequest("invalid upload".into()))
            }
            (Action::Share { readers, .. }, _) => {
                if readers.len() > 32 {
                    return Err(EngineError::BadRequest("too many readers".into()));
                }
                for reader in readers {
                    if !self
                        .store
                        .organization_membership_for_user(actor.tenant_id(), reader)
                        .await?
                        .is_some_and(|member| member.status == "active")
                    {
                        return Err(EngineError::BadRequest("invalid member".into()));
                    }
                }
            }
            _ => (),
        }
        self.store.drive_write(actor, c, bytes).await
    }
}
