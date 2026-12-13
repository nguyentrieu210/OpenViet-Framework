mod project;
mod release;
use ovf_core::{AppManifest, AppRegistry, CUSTOM_APP_ID};
use ovf_engine::{
    CedarAuthorizer, DocumentService, MemoryDocumentStore, Principal, Role, UpsertSavedReportInput,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::json;
use std::{
    collections::{BTreeMap, BTreeSet},
    error::Error,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Arc,
};
use uuid::Uuid;

pub const USAGE: &str = "  ovf-cli app new <id> [--label <label>] [--dir <parent>] [--doctype <name>]
  ovf-cli app add-doctype <project> <name> [--label <label>] [--child]
  ovf-cli app lint|test <project> [--modules-dir <dependencies>]
  ovf-cli app plan <project> --from <previous-project> [--modules-dir <dependencies>]
  ovf-cli app build <project> --modules-dir <destination>
  ovf-cli app dev <project> [--modules-dir <dependencies>] [--port <port>]
  ovf-cli app package <project> --publisher <id> --license <license> --key <private.pem> --out <file.ovpkg.json> [--previous-digest <sha256>] [--modules-dir <dependencies>]
  ovf-cli app scaffold survey --id <app_id> --label <label> [--modules-dir <path>]";

const TEMPLATE_MANIFEST: &str = include_str!("../../../../../examples/survey-operations/app.json");
const REPORT_FILE: &str = "survey-progress.json";
const TEMPLATE_REPORT: &str =
    include_str!("../../../../../examples/survey-operations/reports/survey-progress.json");
const MAX_JSON_BYTES: u64 = 256 * 1024;
const MAX_REPORTS: usize = 32;

pub async fn run(args: &[String]) -> Result<(), Box<dyn Error>> {
    match args {
        [command, template, options @ ..] if command == "scaffold" && template == "survey" => {
            let options = scaffold_options(options)?;
            scaffold(options).await
        }
        [command] if command == "--help" || command == "help" => {
            println!("{USAGE}");
            Ok(())
        }
        _ => project::run(args).await,
    }
}

struct ScaffoldOptions<'a> {
    id: &'a str,
    label: &'a str,
    modules_dir: &'a Path,
}

fn scaffold_options(args: &[String]) -> Result<ScaffoldOptions<'_>, Box<dyn Error>> {
    let mut flags = BTreeMap::new();
    let (pairs, remainder) = args.as_chunks::<2>();
    if !remainder.is_empty() {
        return Err(USAGE.into());
    }
    for [name, value] in pairs {
        let name = name.as_str();
        if !matches!(name, "--id" | "--label" | "--modules-dir")
            || value.trim().is_empty()
            || flags.insert(name, value.as_str()).is_some()
        {
            return Err(USAGE.into());
        }
    }
    Ok(ScaffoldOptions {
        id: flags.get("--id").copied().ok_or(USAGE)?,
        label: flags.get("--label").copied().ok_or(USAGE)?,
        modules_dir: Path::new(flags.get("--modules-dir").copied().unwrap_or("modules")),
    })
}

async fn scaffold(options: ScaffoldOptions<'_>) -> Result<(), Box<dyn Error>> {
    let mut manifest: AppManifest = serde_json::from_str(TEMPLATE_MANIFEST)?;
    manifest.id = options.id.to_owned();
    manifest.label = options.label.trim().to_owned();
    let mut report: UpsertSavedReportInput = serde_json::from_str(TEMPLATE_REPORT)?;
    report.app.clone_from(&manifest.id);
    validate(&manifest, std::slice::from_ref(&report), vec![]).await?;
    publish(options.modules_dir, &manifest, &[(REPORT_FILE, &report)])
}

fn publish(
    modules: &Path,
    manifest: &AppManifest,
    files: &[(&str, &UpsertSavedReportInput)],
) -> Result<(), Box<dyn Error>> {
    fs::create_dir_all(modules)?;
    let directory = modules.join(&manifest.id);
    // Claim the module directory exclusively before opening any output files.
    fs::create_dir(&directory)
        .map_err(|e| io::Error::new(e.kind(), format!("{}: {e}", directory.display())))?;
    let reports = directory.join("reports");
    let mut report_paths = Vec::new();
    let pending = directory.join(format!(".app-{}.json", Uuid::new_v4()));
    let manifest_path = directory.join("app.json");
    let result: Result<(), Box<dyn Error>> = (|| {
        if !files.is_empty() {
            fs::create_dir(&reports)?;
            for (name, report) in files {
                let path = reports.join(name);
                write_json(&path, report)?;
                report_paths.push(path);
            }
        }
        write_json(&pending, &manifest)?;
        // Publish the complete manifest atomically and fail if the path is already taken.
        fs::hard_link(&pending, &manifest_path)?;
        Ok(())
    })();
    let _ = fs::remove_file(&pending);
    if let Err(error) = result {
        for path in report_paths {
            let _ = fs::remove_file(path);
        }
        let _ = fs::remove_dir(&reports);
        let _ = fs::remove_dir(&directory);
        return Err(error);
    }
    println!(
        "{}",
        json!({"app_id": manifest.id, "manifest": manifest_path, "reports": report_paths})
    );
    Ok(())
}

fn write_json(path: &Path, data: &impl Serialize) -> Result<(), Box<dyn Error>> {
    let mut bytes = serde_json::to_vec_pretty(data)?;
    bytes.push(b'\n');
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return Err(format!("{} exceeds {MAX_JSON_BYTES} bytes", path.display()).into());
    }
    write_new(path, &bytes)
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), Box<dyn Error>> {
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(error.into());
    }
    Ok(())
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, Box<dyn Error>> {
    if !path.symlink_metadata()?.is_file() {
        return Err(format!("{} must be a regular file", path.display()).into());
    }
    let file = File::open(path)?;
    let mut bytes = Vec::new();
    file.take(MAX_JSON_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return Err(format!("{} exceeds {MAX_JSON_BYTES} bytes", path.display()).into());
    }
    serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display()).into())
}

fn json_files(root: &Path, kind: &str, limit: usize) -> Result<Vec<PathBuf>, Box<dyn Error>> {
    let directory = root.join(kind);
    match directory.symlink_metadata() {
        Ok(meta) if meta.is_dir() => (),
        Ok(_) => {
            return Err(format!("{} must be a directory, not a link", directory.display()).into())
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    }
    let mut paths = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().is_some_and(|ext| ext == "json") {
            if !entry.file_type()?.is_file() {
                return Err(format!("{} must be a regular file", path.display()).into());
            }
            paths.push(path);
            if paths.len() > limit {
                return Err(format!("at most {limit} files supported in {kind}").into());
            }
        }
    }
    paths.sort();
    Ok(paths)
}

async fn validate(
    manifest: &AppManifest,
    reports: &[UpsertSavedReportInput],
    mut dependencies: Vec<AppManifest>,
) -> Result<Arc<AppRegistry>, Box<dyn Error>> {
    if manifest.id.eq_ignore_ascii_case(CUSTOM_APP_ID) || manifest.id.eq_ignore_ascii_case("demo") {
        return Err("application ID is reserved by the Framework runtime".into());
    }
    let mut registry = AppRegistry::default();
    dependencies.push(manifest.clone());
    registry
        .register_all(dependencies)
        .map_err(io::Error::other)?;
    let registry = Arc::new(registry);
    if reports.is_empty() {
        return Ok(registry);
    }
    let service = DocumentService::new(
        registry.clone(),
        Arc::new(CedarAuthorizer::new()?),
        Arc::new(MemoryDocumentStore::new()),
    );
    let actor = Principal::from_verified(Uuid::new_v4(), "sdk-lint".into(), [Role::Admin])?;
    let mut report_names = BTreeSet::new();
    for report in reports {
        if report.app != manifest.id || !report_names.insert(report.name.trim()) {
            return Err(format!(
                "duplicate report name or foreign app for report {}",
                report.name
            )
            .into());
        }
        // Exercise the same typed validator used when a tenant saves a report. The store is
        // transient and the synthetic actor is confined to this command.
        service
            .upsert_saved_report(&actor, report.clone())
            .await
            .map_err(|e| format!("report {}: {e}", report.name))?;
    }
    Ok(registry)
}
