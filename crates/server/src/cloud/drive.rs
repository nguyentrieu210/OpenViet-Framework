//! OAuth remotes owned by the operator. No shell, caller-provided paths or credentials.
use async_trait::async_trait;
use ovf_engine::{BlobStore, EngineError, Result, MAX_ATTACHMENT_BYTES};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::Semaphore,
};
use uuid::Uuid;

static TRANSFERS: Semaphore = Semaphore::const_new(4);
pub(super) struct Drive {
    config: PathBuf,
    root: String,
    prefix: String,
}

fn unavailable() -> EngineError {
    EngineError::Internal("Cloud transfer failed; check remote authorization and quota".into())
}

impl Drive {
    pub(super) fn connect(
        config: PathBuf,
        remote: String,
        backend: &str,
        id: &str,
    ) -> Result<Self> {
        let invalid = || EngineError::BadRequest("invalid dedicated rclone profile".into());
        if !config.is_absolute()
            || !config.is_file()
            || remote.len() < 2
            || remote.len() > 64
            || !remote.starts_with(|c: char| c.is_ascii_alphabetic())
            || !remote
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            return Err(invalid());
        }
        let contents =
            zeroize::Zeroizing::new(std::fs::read_to_string(&config).map_err(|_| invalid())?);
        let mut sections = contents
            .lines()
            .map(str::trim)
            .filter(|line| line.starts_with('['));
        let mut types = contents
            .lines()
            .filter_map(|line| line.split_once('='))
            .filter(|(k, _)| k.trim().eq_ignore_ascii_case("type"))
            .map(|(_, v)| v.trim());
        if sections.next() != Some(format!("[{remote}]").as_str())
            || sections.next().is_some()
            || types.next() != Some(backend)
            || types.next().is_some()
        {
            return Err(invalid());
        }
        Ok(Self {
            config,
            root: format!("{remote}:OpenViet/{id}"),
            prefix: format!("p-{id}_"),
        })
    }

    fn valid(&self, key: &str) -> bool {
        key.starts_with(&self.prefix)
            && key.len() > self.prefix.len()
            && key.len() <= 200
            && !key.contains("..")
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    }

    async fn run(
        &self,
        op: &str,
        tenant: Uuid,
        key: Option<&str>,
        input: Option<Vec<u8>>,
    ) -> Result<Vec<u8>> {
        let mut path = format!("{}/{tenant}", self.root);
        if let Some(key) = key {
            if !self.valid(key) {
                return Err(EngineError::BadRequest("invalid Cloud key".into()));
            }
            path.push('/');
            path.push_str(key);
        }
        let limit = if op == "lsf" {
            16 * 1024 * 1024
        } else {
            MAX_ATTACHMENT_BYTES
        };
        tokio::time::timeout(Duration::from_secs(90), async {
            let _slot = TRANSFERS.acquire().await.map_err(|_| unavailable())?;
            let mut cmd = Command::new("rclone");
            cmd.env_clear();
            for var in ["PATH", "SystemRoot", "TEMP", "TMP", "TMPDIR"] {
                if let Some(v) = std::env::var_os(var) {
                    cmd.env(var, v);
                }
            }
            cmd.args(["--config"])
                .arg(&self.config)
                .args([
                    "--ask-password=false",
                    "--retries=1",
                    "--low-level-retries=2",
                    "--timeout=30s",
                    op,
                ])
                .arg(path);
            if op == "lsf" {
                cmd.args(["--files-only", "--max-depth=1"]);
            }
            let mut child = cmd
                .stdin(if input.is_some() {
                    Stdio::piped()
                } else {
                    Stdio::null()
                })
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .map_err(|_| unavailable())?;
            if let Some(data) = input {
                child
                    .stdin
                    .take()
                    .ok_or_else(unavailable)?
                    .write_all(&data)
                    .await
                    .map_err(|_| unavailable())?;
            }
            let mut bytes = vec![];
            child
                .stdout
                .take()
                .ok_or_else(unavailable)?
                .take(limit as u64 + 1)
                .read_to_end(&mut bytes)
                .await
                .map_err(|_| unavailable())?;
            if bytes.len() > limit {
                return Err(unavailable());
            }
            let status = child.wait().await.map_err(|_| unavailable())?;
            match (status.code(), op) {
                (Some(0), _) => Ok(bytes),
                (Some(3), "lsf") | (Some(3 | 4), "deletefile") => Ok(vec![]),
                (Some(3 | 4), "cat") => Err(EngineError::NotFound),
                _ => Err(unavailable()),
            }
        })
        .await
        .map_err(|_| unavailable())?
    }
}

#[async_trait]
impl BlobStore for Drive {
    async fn put(&self, t: Uuid, k: &str, b: Vec<u8>) -> Result<()> {
        if b.len() > MAX_ATTACHMENT_BYTES {
            return Err(EngineError::BadRequest("attachment too large".into()));
        }
        self.run("rcat", t, Some(k), Some(b)).await.map(|_| ())
    }
    async fn get(&self, t: Uuid, k: &str) -> Result<Vec<u8>> {
        self.run("cat", t, Some(k), None).await
    }
    async fn delete(&self, t: Uuid, k: &str) -> Result<()> {
        self.run("deletefile", t, Some(k), None).await.map(|_| ())
    }
    async fn list_keys(&self, t: Uuid) -> Result<Vec<String>> {
        let bytes = self.run("lsf", t, None, None).await?;
        Ok(std::str::from_utf8(&bytes)
            .map_err(|_| unavailable())?
            .lines()
            .filter(|k| self.valid(k))
            .map(str::to_owned)
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profile_and_path_boundaries() {
        let cfg = std::env::temp_dir().join(Uuid::new_v4().to_string());
        for backend in ["drive", "onedrive"] {
            std::fs::write(&cfg, format!("[files]\ntype = {backend}\n")).unwrap();
            let drive = Drive::connect(cfg.clone(), "files".into(), backend, "docs").unwrap();
            assert!(drive.valid("p-docs_123.pdf"));
            for key in ["p-docs_../x", "p-else_file", "p-docs_a:b", "p-docs_"] {
                assert!(!drive.valid(key));
            }
            assert!(Drive::connect(cfg.clone(), "files".into(), "alias", "docs").is_err());
        }
        std::fs::remove_file(cfg).unwrap();
    }

    #[tokio::test]
    #[ignore = "requires rclone on PATH"]
    async fn local_round_trip() {
        let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let config = dir.join("rclone.conf");
        std::fs::write(&config, "[test]\ntype = local\n").unwrap();
        let d = Drive {
            config,
            root: format!("test:{}", dir.to_string_lossy().replace('\\', "/")),
            prefix: "p-docs_".into(),
        };
        let t = Uuid::new_v4();
        let key = "p-docs_test";
        d.put(t, key, vec![0, 42, 255]).await.unwrap();
        assert_eq!(d.list_keys(t).await.unwrap(), [key]);
        assert_eq!(d.get(t, key).await.unwrap(), [0, 42, 255]);
        assert!(d.get(Uuid::new_v4(), key).await.is_err());
        d.delete(t, key).await.unwrap();
        assert!(d.list_keys(t).await.unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
