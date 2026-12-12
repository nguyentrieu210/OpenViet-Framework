use super::project::{Flags, Result};
use super::{write_json, write_new, AppManifest, AppRegistry, Uuid, USAGE};
use base64::{engine::general_purpose::STANDARD, Engine};
use ovf_engine::marketplace::{verify_package, PackagePayload, SignedPackage, TrustedPublisher};
use rsa::{
    pkcs8::{DecodePrivateKey, EncodePublicKey, LineEnding},
    Pkcs1v15Sign, RsaPrivateKey,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{env, fs, path::Path, process::Command};

pub(super) fn package(app: AppManifest, opts: &Flags<'_>, reports: usize) -> Result<()> {
    let publisher = *opts.get("--publisher").ok_or(USAGE)?;
    let license = *opts.get("--license").ok_or(USAGE)?;
    let out = Path::new(opts.get("--out").ok_or(USAGE)?);
    let previous_digest = opts.get("--previous-digest").map(|s| s.to_string());
    if let Some(digest) = &previous_digest {
        if digest.len() != 64
            || !digest
                .bytes()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        {
            return Err("expected lowercase SHA-256 previous digest".into());
        }
    }
    if !out.to_string_lossy().ends_with(".ovpkg.json") {
        return Err("output must end in .ovpkg.json".into());
    }
    let payload = PackagePayload {
        format_version: 1,
        publisher_id: publisher.into(),
        app,
        license: license.into(),
        capabilities: vec!["metadata".into()],
        homepage: String::new(),
        plugins: vec![],
        requires_subscription: false,
        previous_digest,
    };
    let bytes = serde_json::to_vec(&payload)?;
    let key = RsaPrivateKey::read_pkcs8_pem_file(opts.get("--key").ok_or(USAGE)?)?;
    let signature = key.sign_with_rng(
        &mut rsa::rand_core::OsRng,
        Pkcs1v15Sign::new::<Sha256>(),
        &Sha256::digest(&bytes),
    )?;
    let envelope = SignedPackage {
        publisher_id: publisher.into(),
        payload_base64: STANDARD.encode(&bytes),
        signature_base64: STANDARD.encode(signature),
    };
    let output = serde_json::to_vec_pretty(&envelope)?;
    // Self-check the bytes using the same verifier as the server. Operator trust is separate.
    let result = verify_package(
        &output,
        &[TrustedPublisher {
            id: publisher.into(),
            public_key_pem: key.to_public_key().to_public_key_pem(LineEnding::LF)?,
            capabilities: payload.capabilities,
        }],
    )?;
    write_new(out, &output)?;
    println!(
        "{}",
        json!({"app_id":payload.app.id,"version":payload.app.version,"output":out,
        "payload_sha256":result.digest,"reports_excluded":reports})
    );
    Ok(())
}

pub(super) async fn dev(registry: &AppRegistry, opts: &Flags<'_>) -> Result<()> {
    let port = opts
        .get("--port")
        .copied()
        .unwrap_or("8080")
        .parse::<std::num::NonZeroU16>()?;
    let server =
        env::current_exe()?.with_file_name(format!("ovf-server{}", env::consts::EXE_SUFFIX));
    if !server.is_file() {
        return Err("install ovf-server beside ovf-cli to run app dev".into());
    }
    let root = env::temp_dir()
        .canonicalize()?
        .join(format!("ovf-sdk-{}", Uuid::new_v4()));
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let mut builder = builder;
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(&root)?;
    let result: Result<()> = async {
        for (i, manifest) in registry.applications().iter().enumerate() {
            let module = root.join(i.to_string());
            fs::create_dir(&module)?;
            write_json(&module.join("app.json"), manifest)?;
        }
        // Never inherit credentials, backing services or outbound workers from a deployment.
        let mut command = Command::new(server);
        command.env_clear().current_dir(&root);
        for key in ["SystemRoot", "TEMP", "TMP", "TMPDIR"] {
            if let Some(value) = env::var_os(key) {
                command.env(key, value);
            }
        }
        let secret =
            env::var("OVF_SDK_SECRET").unwrap_or_else(|_| Uuid::new_v4().simple().to_string());
        let mut child = command
            .env("OVF_ENV", "development")
            .env("OVF_BIND_ADDR", format!("127.0.0.1:{port}"))
            .env("OVF_DEV_MEMORY_STORE", "1")
            .env("OVF_AUTH_SECRET", secret)
            .env("OVF_MODULES_DIR", &root)
            .spawn()?;
        // Keep the CLI alive on Ctrl+C so the temporary manifests are removed.
        let interrupt = tokio::signal::ctrl_c();
        tokio::pin!(interrupt);
        let status = loop {
            if let Some(status) = child.try_wait()? {
                break status;
            }
            tokio::select! {
                _ = &mut interrupt => {
                    let _ = child.kill();
                    child.wait()?;
                    return Ok(());
                }
                _ = tokio::time::sleep(std::time::Duration::from_millis(150)) => {}
            }
        };
        if !status.success() {
            return Err(format!("development server exited: {status}").into());
        }
        Ok(())
    }
    .await;
    fs::remove_dir_all(root)?;
    result
}
