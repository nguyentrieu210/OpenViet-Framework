use super::MemoryDocumentStore;
use crate::{
    auth::Principal,
    drive::*,
    error::{EngineError, Result},
};
use async_trait::async_trait;
use std::collections::BTreeMap;
use uuid::Uuid;

type Entry = (String, Item, Option<Vec<u8>>);
#[derive(Default)]
pub(super) struct Drive {
    entries: BTreeMap<Uuid, Entry>,
    receipts: BTreeMap<(String, Uuid), String>,
}
#[async_trait]
impl DriveStore for MemoryDocumentStore {
    async fn drive_list(&self, actor: &Principal) -> Result<Vec<View>> {
        let state = self.drive.read().await;
        Ok(state
            .get(&actor.tenant_id())
            .into_iter()
            .flat_map(|d| d.entries.values())
            .filter_map(|(owner, item, _)| {
                item.clone().view(owner == actor.user_id(), actor.user_id())
            })
            .collect())
    }
    async fn drive_read(&self, actor: &Principal, id: Uuid) -> Result<(Item, Vec<u8>)> {
        let state = self.drive.read().await;
        let (owner, item, data) = state
            .get(&actor.tenant_id())
            .and_then(|d| d.entries.get(&id))
            .ok_or(EngineError::NotFound)?;
        if !item.readable(owner == actor.user_id(), actor.user_id()) {
            return Err(EngineError::NotFound);
        }
        let mut item = item.clone();
        item.readers.clear();
        Ok((item, data.clone().ok_or(EngineError::NotFound)?))
    }
    async fn drive_write(
        &self,
        actor: &Principal,
        c: &Change,
        bytes: Option<Vec<u8>>,
    ) -> Result<()> {
        let mut state = self.drive.write().await;
        let drive = state.entry(actor.tenant_id()).or_default();
        let user = actor.user_id();
        let key = (user.to_owned(), c.operation);
        if let Some(old) = drive.receipts.get(&key) {
            return c.replay(old);
        }
        let items: Vec<_> = drive
            .entries
            .values()
            .filter(|(o, _, _)| o == user)
            .map(|(_, i, _)| i.clone())
            .collect();
        let total = drive.entries.values().map(|(_, i, _)| i.size).sum();
        let fingerprint = c.fingerprint()?;
        match c.plan(&items, total, drive.entries.len(), user)? {
            Some(item) if c.revision == 0 => {
                if drive.entries.contains_key(&c.id) {
                    return Err(EngineError::Conflict("item already exists".into()));
                }
                drive.entries.insert(c.id, (user.to_owned(), item, bytes));
            }
            Some(item) => drive.entries.get_mut(&c.id).ok_or(EngineError::NotFound)?.1 = item,
            None => {
                drive.entries.remove(&c.id);
            }
        }
        drive.receipts.insert(key, fingerprint);
        Ok(())
    }
}
