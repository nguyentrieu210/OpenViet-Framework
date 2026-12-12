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

pub const USAGE: &str = "  ovf-cli app scaffold survey --id <app_id> --label <label> [--modules-dir <path>]\n  ovf-cli app lint <module_dir>";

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
        [command, directory] if command == "lint" => lint(Path::new(directory)).await,
        _ => Err(USAGE.into()),
    }
}

struct ScaffoldOptions<'a> {
    id: &'a str,
    label: &'a str,
    modules_dir: &'a Path,
}

fn scaffold_options(args: &[String]) -> Result<ScaffoldOptions<'_>, Box<dyn Error>> {
    let mut flags = BTreeMap::new();
    let mut pairs = args.chunks_exact(2);
    for pair in &mut pairs {
        let name = pair[0].as_str();
        if !matches!(name, "--id" | "--label" | "--modules-dir")
            || pair[1].trim().is_empty()
            || flags.insert(name, pair[1].as_str()).is_some()
        {
            return Err(USAGE.into());
        }
    }
    if !pairs.remainder().is_empty() {
        return Err(USAGE.into());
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
    validate(&manifest, std::slice::from_ref(&report)).await?;

    fs::create_dir_all(options.modules_dir)?;
    let directory = options.modules_dir.join(&manifest.id);
    // Claim the module directory exclusively before opening any output files.
    fs::create_dir(&directory)
        .map_err(|e| io::Error::new(e.kind(), format!("{}: {e}", directory.display())))?;
    let reports = directory.join("reports");
    let report_path = reports.join(REPORT_FILE);
    let pending = directory.join(format!(".app-{}.json", Uuid::new_v4()));
    let manifest_path = directory.join("app.json");
    let result: Result<(), Box<dyn Error>> = (|| {
        fs::create_dir(&reports)?;
        write_json(&report_path, &report)?;
        write_json(&pending, &manifest)?;
        // Publish the complete manifest atomically and fail if the path is already taken.
        fs::hard_link(&pending, &manifest_path)?;
        Ok(())
    })();
    let _ = fs::remove_file(&pending);
    if let Err(error) = result {
        let _ = fs::remove_file(&report_path);
        let _ = fs::remove_dir(&reports);
        let _ = fs::remove_dir(&directory);
        return Err(error);
    }
    println!(
        "{}",
        json!({"app_id": manifest.id, "manifest": manifest_path, "reports": [report_path]})
    );
    Ok(())
}

fn write_json(path: &Path, data: &impl Serialize) -> Result<(), Box<dyn Error>> {
    let mut bytes = serde_json::to_vec_pretty(data)?;
    bytes.push(b'\n');
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    Ok(())
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, Box<dyn Error>> {
    let file = File::open(path)?;
    let mut bytes = Vec::new();
    file.take(MAX_JSON_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_JSON_BYTES {
        return Err(format!("{} exceeds {MAX_JSON_BYTES} bytes", path.display()).into());
    }
    serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display()).into())
}

fn report_paths(directory: &Path) -> Result<Vec<PathBuf>, Box<dyn Error>> {
    let directory = directory.join("reports");
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut paths = Vec::new();
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if path.extension().is_some_and(|ext| ext == "json") {
            if !entry.file_type()?.is_file() {
                return Err(format!("{} must be a regular file", path.display()).into());
            }
            paths.push(path);
            if paths.len() > MAX_REPORTS {
                return Err(format!("at most {MAX_REPORTS} report definitions are supported").into());
            }
        }
    }
    paths.sort();
    Ok(paths)
}

async fn lint(directory: &Path) -> Result<(), Box<dyn Error>> {
    let manifest: AppManifest = read_json(&directory.join("app.json"))?;
    let paths = report_paths(directory)?;
    let reports = paths
        .iter()
        .map(|path| read_json(path))
        .collect::<Result<Vec<UpsertSavedReportInput>, _>>()?;
    validate(&manifest, &reports).await?;
    println!(
        "{}",
        json!({
            "app_id": manifest.id, "version": manifest.version,
            "doctypes": manifest.doctypes.len(), "reports": paths.len(), "valid": true
        })
    );
    Ok(())
}

async fn validate(
    manifest: &AppManifest,
    reports: &[UpsertSavedReportInput],
) -> Result<(), Box<dyn Error>> {
    if manifest.id.eq_ignore_ascii_case(CUSTOM_APP_ID) || manifest.id.eq_ignore_ascii_case("demo") {
        return Err("application ID is reserved by the Framework runtime".into());
    }
    let mut registry = AppRegistry::default();
    registry
        .register_all(vec![manifest.clone()])
        .map_err(io::Error::other)?;
    let service = DocumentService::new(
        Arc::new(registry),
        Arc::new(CedarAuthorizer::new()?),
        Arc::new(MemoryDocumentStore::new()),
    );
    let actor = Principal::from_verified(Uuid::new_v4(), "sdk-lint".into(), [Role::Admin])?;
    let mut report_names = BTreeSet::new();
    for report in reports {
        if report.app != manifest.id || !report_names.insert(report.name.trim()) {
            return Err(format!("duplicate report name or foreign app for report {}", report.name).into());
        }
        // Exercise the same typed validator used when a tenant saves a report. The store is
        // transient and the synthetic actor is confined to this command.
        service
            .upsert_saved_report(&actor, report.clone())
            .await
            .map_err(|e| format!("report {}: {e}", report.name))?;
    }
    Ok(())
}
