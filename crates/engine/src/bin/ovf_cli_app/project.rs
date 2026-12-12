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
            if registry.doctype_ref(app, &case.doctype).is_none() {
                return Err(format!("{location}: unknown DocType").into());
            }
            let actual = registry.validate_document(app, &case.doctype, &case.data);
            match (&case.error, actual) {
                (None, Ok(())) => (),
                (Some(want), Err(errors))
                    if errors
                        .iter()
                        .any(|e| e.code == want.code && e.field == want.field) =>
                {
                    ()
                }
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
        "dev" => return release::dev(&registry, &opts),
        "package" => return release::package(app, &opts, reports.len()),
        _ => (),
    }
    println!("{summary}");
    Ok(())
}
