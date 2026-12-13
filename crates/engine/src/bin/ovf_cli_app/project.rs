use super::*;
use ovf_core::DocType;
use serde::Deserialize;
use serde_json::Value;

pub(super) type Result<T> = std::result::Result<T, Box<dyn Error>>;
pub(super) type Flags<'a> = BTreeMap<&'a str, &'a str>;

fn flags<'a>(args: &'a [String], allowed: &[&str]) -> Result<Flags<'a>> {
    let mut result = Flags::new();
    let mut args = args.iter().map(String::as_str);
    while let Some(key) = args.next() {
        let value = if key == "--child" {
            "true"
        } else {
            args.next().ok_or(USAGE)?
        };
        if !allowed.contains(&key)
            || value.trim().is_empty()
            || value.starts_with("--")
            || result.insert(key, value).is_some()
        {
            return Err(USAGE.into());
        }
    }
    Ok(result)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Project {
    id: String,
    label: String,
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(default)]
    dependencies: Vec<String>,
}

fn load(dir: &Path) -> Result<AppManifest> {
    let source = dir.join("ovf.json");
    let built = dir.join("app.json");
    if !source.try_exists()? {
        if !built.try_exists()? {
            return Err(format!("expected ovf.json or app.json in {}", dir.display()).into());
        }
        return read_json(&built);
    }
    if built.try_exists()? {
        return Err("keep ovf.json sources separate from built app.json".into());
    }
    let p: Project = read_json(&source)?;
    let mut doctypes = vec![];
    for path in json_files(dir, "doctypes", 256)? {
        let doc: DocType = read_json(&path)?;
        if path.file_stem().and_then(|s| s.to_str()) != Some(&doc.name) {
            return Err(format!("{} must be named {}.json", path.display(), doc.name).into());
        }
        doctypes.push(doc);
    }
    if doctypes.is_empty() {
        return Err("add at least one DocType to the project".into());
    }
    Ok(AppManifest {
        id: p.id,
        label: p.label,
        version: p.version,
        description: p.description,
        dependencies: p.dependencies,
        doctypes,
    })
}

fn starter(name: &str, label: &str, child: bool) -> Value {
    json!({
        "name":name, "label":label, "version":1, "is_child":child, "title_field":"title",
        "fields":[{"name":"title","label":"Tiêu đề","field_type":"text","required":true,"in_list_view":true}]
    })
}

// Use the runtime's own identity checks before using either name as a path component.
fn check_names(id: &str, label: &str, doc: &Value) -> Result<()> {
    if ["demo", CUSTOM_APP_ID]
        .iter()
        .any(|s| id.eq_ignore_ascii_case(s))
    {
        return Err("application ID is reserved by the Framework runtime".into());
    }
    let app = serde_json::from_value(json!({
        "id":id,"label":label,"version":1,"doctypes":[doc]
    }))?;
    AppRegistry::default()
        .register(app)
        .map_err(io::Error::other)?;
    Ok(())
}

fn new_project(id: &str, options: Flags<'_>) -> Result<()> {
    let label = options.get("--label").copied().unwrap_or(id);
    let name = options.get("--doctype").copied().unwrap_or("Item");
    let doc = starter(name, name, false);
    check_names(id, label, &doc)?;
    let parent = Path::new(options.get("--dir").copied().unwrap_or("."));
    fs::create_dir_all(parent)?;
    let dir = parent.join(id);
    fs::create_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let project = Project {
        id: id.into(),
        label: label.into(),
        version: 1,
        description: None,
        dependencies: vec![],
    };
    let tests = json!([
        {"doctype":name,"data":{"title":"Ví dụ"}},
        {"doctype":name,"data":{},"error":{"field":"title","code":"required"}}
    ]);
    let result: Result<()> = (|| {
        fs::create_dir(dir.join("doctypes"))?;
        fs::create_dir(dir.join("tests"))?;
        write_json(&dir.join("doctypes").join(format!("{name}.json")), &doc)?;
        write_json(&dir.join("tests").join("basic.json"), &tests)?;
        write_new(&dir.join("README.md"), include_bytes!("starter.md"))?;
        write_new(&dir.join(".gitignore"), b"/dist/\n.env*\n*.pem\n*.key\n")?;
        write_new(
            &dir.join("client.mjs"),
            include_str!("client.mjs")
                .replace("__APP_ID__", id)
                .as_bytes(),
        )?;
        write_json(&dir.join("ovf.json"), &project)
    })();
    if let Err(e) = result {
        // Only a directory exclusively created by this invocation can reach this point.
        let _ = fs::remove_dir_all(&dir);
        return Err(e);
    }
    println!("{}", json!({"app_id":id,"project":dir,"doctype":name}));
    Ok(())
}

fn add(dir: &Path, name: &str, options: Flags<'_>) -> Result<()> {
    let project: Project = read_json(&dir.join("ovf.json"))?;
    let doc = starter(
        name,
        options.get("--label").copied().unwrap_or(name),
        options.contains_key("--child"),
    );
    check_names(&project.id, &project.label, &doc)?;
    let files = json_files(dir, "doctypes", 256)?;
    if files.len() == 256 {
        return Err("project already contains 256 DocTypes".into());
    }
    let folder = dir.join("doctypes");
    fs::create_dir_all(&folder)?;
    let path = folder.join(format!("{name}.json"));
    write_json(&path, &doc)?;
    println!(
        "{}",
        json!({"app_id":project.id,"doctype":name,"file":path})
    );
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    doctype: String,
    data: Value,
    error: Option<Expected>,
    computed: Option<BTreeMap<String, String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expected {
    field: Option<String>,
    code: String,
}

fn test(dir: &Path, app: &str, registry: &AppRegistry) -> Result<usize> {
    let mut count = 0;
    for path in json_files(dir, "tests", 128)? {
        let cases: Vec<Case> = read_json(&path)?;
        for (i, case) in cases.iter().enumerate() {
            let location = format!("{} case {} ({})", path.display(), i + 1, case.doctype);
            let Some(doc) = registry.doctype_ref(app, &case.doctype) else {
                return Err(format!("{location}: unknown DocType").into());
            };
            let data = if let Some(expected) = &case.computed {
                if expected.is_empty() || case.error.is_some() {
                    return Err(format!(
                        "{location}: computed requires nonempty expectations and no error"
                    )
                    .into());
                }
                let result = ovf_engine::service::prepare_fixture(doc, case.data.clone())
                    .map_err(|e| format!("{location}: {e}"))?;
                for (name, value) in expected {
                    if !doc.formulas.iter().any(|formula| formula.target == *name)
                        || result.get(name).and_then(Value::as_str) != Some(value.as_str())
                    {
                        return Err(format!("{location}: computed mismatch for {name}").into());
                    }
                }
                result
            } else {
                case.data.clone()
            };
            let actual = registry.validate_document(app, &case.doctype, &data);
            match (&case.error, actual) {
                (None, Ok(())) => (),
                (Some(want), Err(errors))
                    if errors
                        .iter()
                        .any(|e| e.code == want.code && e.field == want.field) => {}
                (Some(want), Ok(())) => {
                    return Err(
                        format!("{location}: expected {}, got valid data", want.code).into(),
                    )
                }
                (_, Err(errors)) => {
                    return Err(format!(
                        "{location}: unexpected validation errors: {}",
                        json!(errors)
                    )
                    .into())
                }
            }
            count += 1;
        }
    }
    if count == 0 {
        return Err("no test cases found in tests/*.json".into());
    }
    Ok(count)
}

pub(super) async fn run(args: &[String]) -> Result<()> {
    let [command, target, rest @ ..] = args else {
        return Err(USAGE.into());
    };
    let dir = Path::new(target);
    let allowed: &[&str] = match command.as_str() {
        "new" => return new_project(target, flags(rest, &["--label", "--dir", "--doctype"])?),
        "add-doctype" => {
            let [name, opts @ ..] = rest else {
                return Err(USAGE.into());
            };
            return add(dir, name, flags(opts, &["--label", "--child"])?);
        }
        "lint" | "test" | "build" => &["--modules-dir"],
        "plan" => &["--modules-dir", "--from"],
        "dev" => &["--modules-dir", "--port"],
        "package" => &[
            "--modules-dir",
            "--publisher",
            "--license",
            "--key",
            "--out",
            "--previous-digest",
        ],
        _ => return Err(USAGE.into()),
    };
    let opts = flags(rest, allowed)?;
    let app = load(dir)?;
    let paths = json_files(dir, "reports", MAX_REPORTS)?;
    let reports = paths
        .iter()
        .map(|p| read_json(p))
        .collect::<Result<Vec<UpsertSavedReportInput>>>()?;
    let modules = opts.get("--modules-dir").map(Path::new);
    let deps = match modules {
        Some(path) => {
            if command != "build" && !path.is_dir() {
                return Err(format!("missing modules directory {}", path.display()).into());
            }
            AppRegistry::load_manifests_from_dir(path).map_err(io::Error::other)?
        }
        None => vec![],
    };
    if command == "plan" {
        let old = load(Path::new(opts.get("--from").ok_or(USAGE)?))?;
        validate(&old, &[], deps.clone()).await?;
        validate(&app, &reports, deps).await?;
        let report = upgrade_plan(&old, &app)?;
        println!("{report}");
        return if report["compatible"] == true {
            Ok(())
        } else {
            Err("manual migration review required".into())
        };
    }
    let registry = validate(&app, &reports, deps).await?;
    let mut summary = json!({"app_id":app.id,"version":app.version,"doctypes":app.doctypes.len(),"reports":reports.len(),"valid":true});
    match command.as_str() {
        "build" => {
            let files = paths
                .iter()
                .zip(&reports)
                .map(|(path, report)| {
                    let name = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .ok_or("invalid report filename")?;
                    Ok((name, report))
                })
                .collect::<Result<Vec<_>>>()?;
            return publish(modules.ok_or(USAGE)?, &app, &files);
        }
        "test" => summary["tests"] = json!(test(dir, &app.id, &registry)?),
        "dev" => return release::dev(&registry, &opts).await,
        "package" => return release::package(app, &opts, reports.len()),
        _ => (),
    }
    println!("{summary}");
    Ok(())
}

// Deliberately conservative. A new nullable scalar needs no backfill. Existing
// contracts, predicates and field order must survive unchanged on both writers.
fn upgrade_plan(old: &AppManifest, next: &AppManifest) -> Result<Value> {
    if old.id != next.id || old.version >= next.version {
        return Err("plan requires a newer version of the same application".into());
    }
    let mut blockers = Vec::new();
    let mut changes = Vec::new();
    let mut floors = BTreeMap::new();
    if old.dependencies != next.dependencies {
        blockers.push("dependency change".to_string());
    }
    for source in &old.doctypes {
        let name = &source.name;
        let Some(target) = next.doctypes.iter().find(|d| d.name == *name) else {
            blockers.push(format!("{name}: removed DocType"));
            continue;
        };
        if source == target {
            continue;
        }
        if target.version <= source.version {
            blockers.push(format!("{name}: must advance DocType version"));
        }
        if source.is_child {
            blockers.push(format!(
                "{name}: embedded rows require parent migration review"
            ));
        }
        let mut baseline = source.clone();
        baseline.version = target.version;
        baseline.label.clone_from(&target.label);
        baseline.description.clone_from(&target.description);
        if !target.fields.starts_with(&source.fields) {
            blockers.push(format!(
                "{name}: existing fields changed, removed or reordered"
            ));
            continue;
        }
        let added = &target.fields[source.fields.len()..];
        for field in added {
            if field.required
                || field.unique
                || field.default.is_some()
                || field.read_only
                || field.mask_preview.is_some()
                || !field.required_when.is_empty()
                || !field.visible_when.is_empty()
                || !field.read_only_when.is_empty()
                || matches!(
                    field.field_type,
                    ovf_core::FieldType::Table
                        | ovf_core::FieldType::Link
                        | ovf_core::FieldType::Attach
                        | ovf_core::FieldType::Image
                )
            {
                blockers.push(format!(
                    "{name}.{}: review backfill, permissions or references",
                    field.name
                ));
            }
        }
        baseline.fields.clone_from(&target.fields);
        if &baseline != target {
            blockers.push(format!("{name}: document contract changed"));
        }
        changes.push(
            json!({"doctype":name,"from":source.version,"to":target.version,
            "added":added.iter().map(|f| &f.name).collect::<Vec<_>>() }),
        );
        if !target.is_child {
            floors.insert(name, target.version);
        }
    }
    let created: Vec<_> = next
        .doctypes
        .iter()
        .filter(|d| !old.doctypes.iter().any(|o| o.name == d.name))
        .map(|d| &d.name)
        .collect();
    Ok(json!({"app_id":old.id,"from":old.version,"to":next.version,
        "compatible":blockers.is_empty(),"blockers":blockers,"created":created,
        "changes":changes,"write_floor_delta":blockers.is_empty().then_some(floors)}))
}

#[cfg(test)]
mod plan_tests {
    use super::*;

    #[test]
    fn upgrade_plan_rejects_implicit_data_or_authority_changes() {
        let old: AppManifest = serde_json::from_value(json!({
            "id":"stock","label":"Stock","version":1,"doctypes":[starter("Order","Order",false)]
        }))
        .unwrap();
        let mut next = old.clone();
        assert!(upgrade_plan(&old, &next).is_err());
        next.version = 2;
        next.doctypes[0].fields.push(
            serde_json::from_value(json!({
                "name":"note","label":"Note","field_type":"text"
            }))
            .unwrap(),
        );
        assert_eq!(upgrade_plan(&old, &next).unwrap()["compatible"], false);
        next.doctypes[0].version = 2;
        let ok = upgrade_plan(&old, &next).unwrap();
        assert_eq!(ok["write_floor_delta"]["Order"], 2);
        assert_eq!(ok["changes"][0]["added"], json!(["note"]));
        next.doctypes[0].fields[1].required = true;
        let review = upgrade_plan(&old, &next).unwrap();
        assert_eq!(review["compatible"], false);
        assert!(review["write_floor_delta"].is_null());
        next.doctypes[0].fields.pop();
        next.doctypes[0].is_submittable = true;
        assert_eq!(upgrade_plan(&old, &next).unwrap()["compatible"], false);
        next.doctypes.clear();
        assert_eq!(upgrade_plan(&old, &next).unwrap()["compatible"], false);
    }
}
