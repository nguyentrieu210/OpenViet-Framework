//! Personal files are independent of document permissions and business snapshot restores.
use crate::{
    auth::Principal,
    blob::{sanitize_content_type, sanitize_filename, sha256_hex, MAX_ATTACHMENT_BYTES},
    error::{EngineError, Result},
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const QUOTA: u64 = 250 * 1024 * 1024;
pub const TENANT_QUOTA: u64 = 2 * 1024 * 1024 * 1024;
pub const OBJECT_QUOTA: u64 = 2 * 1024 * 1024 * 1024;
pub const OBJECT_TENANT_QUOTA: u64 = 8 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: Uuid,
    pub name: String,
    pub folder: bool,
    pub parent: Option<Uuid>,
    pub content_type: String,
    pub size: u64,
    pub revision: u32,
    pub modified: DateTime<Utc>,
    pub trashed: bool,
    pub organization: bool,
    pub readers: Vec<String>,
}
impl Item {
    pub(crate) fn readable(&self, owned: bool, user: &str) -> bool {
        !self.trashed
            && (owned
                || (!self.folder && (self.organization || self.readers.iter().any(|r| r == user))))
    }
    pub(crate) fn view(mut self, owned: bool, user: &str) -> Option<View> {
        if !owned {
            if !self.readable(false, user) {
                return None;
            }
            self.readers.clear();
            self.parent = None;
        }
        Some(View { item: self, owned })
    }
}

#[derive(Serialize)]
pub struct View {
    #[serde(flatten)]
    pub item: Item,
    pub owned: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    #[serde(skip_deserializing)]
    Upload {
        name: String,
        parent: Option<Uuid>,
        content_type: String,
        hash: String,
        size: u64,
    },
    Folder {
        name: String,
        parent: Option<Uuid>,
    },
    Rename {
        name: String,
    },
    Move {
        parent: Option<Uuid>,
    },
    Share {
        organization: bool,
        readers: Vec<String>,
    },
    Trash,
    Restore,
    Purge,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub id: Uuid,
    pub revision: u32,
    pub operation: Uuid,
    pub change: Action,
}

impl Change {
    pub fn upload(
        operation: Uuid,
        name: String,
        content_type: Option<&str>,
        parent: Option<Uuid>,
        data: &[u8],
    ) -> Result<Self> {
        if data.len() > MAX_ATTACHMENT_BYTES {
            return Err(EngineError::BadRequest("file too large".into()));
        }
        Ok(Self {
            id: operation,
            operation,
            revision: 0,
            change: Action::Upload {
                name: sanitize_filename(&name)?,
                parent,
                content_type: sanitize_content_type(content_type),
                hash: sha256_hex(data),
                size: data.len() as u64,
            },
        })
    }
    pub(crate) fn fingerprint(&self) -> Result<String> {
        serde_json::to_vec(self)
            .map(|bytes| sha256_hex(&bytes))
            .map_err(|_| EngineError::BadRequest("invalid change".into()))
    }
    pub(crate) fn replay(&self, previous: &str) -> Result<()> {
        if self.fingerprint()? == previous {
            Ok(())
        } else {
            Err(EngineError::Conflict("operation already used".into()))
        }
    }
    pub(crate) fn plan(
        &self,
        items: &[Item],
        tenant_bytes: u64,
        tenant_count: usize,
        owner: &str,
    ) -> Result<Option<Item>> {
        self.plan_with_limits(
            items,
            tenant_bytes,
            tenant_count,
            owner,
            (QUOTA, TENANT_QUOTA),
        )
    }

    pub(crate) fn plan_with_limits(
        &self,
        items: &[Item],
        tenant_bytes: u64,
        tenant_count: usize,
        owner: &str,
        limits: (u64, u64),
    ) -> Result<Option<Item>> {
        let conflict = |msg: &str| EngineError::Conflict(msg.into());
        let bad = |msg: &str| EngineError::BadRequest(msg.into());
        let current = items.iter().find(|i| i.id == self.id);
        let mut result = match &self.change {
            Action::Folder { name, parent } | Action::Upload { name, parent, .. } => {
                if current.is_some() || self.revision != 0 || self.id != self.operation {
                    return Err(conflict("invalid new item"));
                }
                let (folder, content_type, size) = match &self.change {
                    Action::Upload {
                        content_type, size, ..
                    } => (false, content_type.clone(), *size),
                    _ => (true, String::new(), 0),
                };
                if items.len() >= 500
                    || tenant_count >= 5000
                    || (!folder
                        && (tenant_bytes + size > limits.1
                            || items.iter().map(|i| i.size).sum::<u64>() + size > limits.0))
                {
                    return Err(conflict("drive quota exceeded"));
                }
                Item {
                    id: self.id,
                    name: sanitize_filename(name)?,
                    parent: *parent,
                    folder,
                    content_type,
                    size,
                    revision: 1,
                    modified: Utc::now(),
                    trashed: false,
                    organization: false,
                    readers: vec![],
                }
            }
            action => {
                let mut row = current.ok_or(EngineError::NotFound)?.clone();
                if row.revision != self.revision {
                    return Err(conflict("stale revision"));
                }
                match action {
                    Action::Restore if row.trashed => {
                        row.trashed = false;
                        row.parent = None;
                    }
                    Action::Purge if row.trashed => return Ok(None),
                    _ if row.trashed => return Err(conflict("trashed")),
                    Action::Rename { name } => row.name = sanitize_filename(name)?,
                    Action::Move { parent } => row.parent = *parent,
                    Action::Share {
                        organization,
                        readers,
                    } if !row.folder => {
                        if readers.len() > 32
                            || readers
                                .iter()
                                .any(|s| s.trim().is_empty() || s == owner || s.len() > 800)
                        {
                            return Err(bad("invalid readers"));
                        }
                        row.organization = *organization;
                        row.readers = readers.clone();
                        row.readers.sort();
                        row.readers.dedup();
                    }
                    Action::Trash => {
                        if row.folder && items.iter().any(|i| i.parent == Some(row.id)) {
                            return Err(conflict("folder not empty"));
                        }
                        row.trashed = true;
                        row.parent = None;
                        row.organization = false;
                        row.readers.clear();
                    }
                    _ => return Err(bad("invalid action")),
                }
                row.revision += 1;
                row
            }
        };
        result.modified = Utc::now();
        let mut parent = result.parent;
        for _ in 0..items.len() + 1 {
            let Some(id) = parent else {
                return Ok(Some(result));
            };
            if id == result.id {
                return Err(bad("cyclic folder"));
            }
            parent = items
                .iter()
                .find(|i| i.id == id && i.folder && !i.trashed)
                .ok_or(EngineError::NotFound)?
                .parent;
        }
        Err(bad("invalid parent"))
    }
}

#[async_trait]
pub trait DriveStore: Send + Sync {
    async fn drive_list(&self, actor: &Principal) -> Result<Vec<View>>;
    async fn drive_read(&self, actor: &Principal, id: Uuid) -> Result<(Item, Vec<u8>)>;
    async fn drive_write(
        &self,
        actor: &Principal,
        command: &Change,
        bytes: Option<Vec<u8>>,
    ) -> Result<()>;
}
