//! SPEC 022: run the real ovf-cli against temporary module and project folders.
use serde_json::{json, Value};
use std::{
    fs,
    path::Path,
    process::{Command, Output},
};

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn app(id: &str, version: u32, dependencies: &[&str], fields: &Value) -> String {
    json!({"id":id,"label":id,"version":version,"dependencies":dependencies,
        "doctypes":[{"name":"Ticket","label":"Ticket","version":version,"fields":fields}]})
    .to_string()
}

fn plan(root: &Path, project: &str, modules: &str) -> Output {
    Command::new(env!("CARGO_BIN_EXE_ovf-cli"))
        .args(["app", "plan"])
        .arg(root.join(project))
        .arg("--from")
        .arg(root.join("v1"))
        .arg("--modules-dir")
        .arg(root.join(modules))
        .output()
        .unwrap()
}

#[test]
fn app_plan_loads_modules_reports_broken_manifests_and_exit_status() {
    let root = std::env::temp_dir().join(format!("ovf-app-plan-{}", uuid::Uuid::new_v4()));
    let title = json!([{"name":"title","label":"Title","field_type":"text"}]);
    let with = |field: Value| {
        let mut fields = title.clone();
        fields.as_array_mut().unwrap().push(field);
        fields
    };
    // FR-001: every module folder with an app.json is loaded; other entries are skipped.
    write(&root.join("modules/b_base/app.json"), &app("base_b", 1, &[], &title));
    write(&root.join("modules/a_base/app.json"), &app("base_a", 1, &[], &title));
    fs::create_dir_all(root.join("modules/assets")).unwrap();
    write(&root.join("modules/notes.txt"), "not a module");
    let deps = ["base_a", "base_b"];
    write(&root.join("v1/app.json"), &app("tickets", 1, &deps, &title));
    let note = json!({"name":"note","label":"Note","field_type":"text"});
    write(&root.join("v2/app.json"), &app("tickets", 2, &deps, &with(note)));
    let required = json!({"name":"owner","label":"Owner","field_type":"text","required":true});
    write(&root.join("v2_required/app.json"), &app("tickets", 2, &deps, &with(required)));
    // Folders are read in sorted order, so the first broken manifest is the one reported.
    write(&root.join("broken/a_bad/app.json"), "{");
    write(&root.join("broken/b_bad/app.json"), "{");

    let compatible = plan(&root, "v2", "modules");
    assert!(compatible.status.success(), "{compatible:?}");
    let report: Value = serde_json::from_slice(&compatible.stdout).unwrap();
    assert_eq!(report["compatible"], true);
    assert_eq!(report["write_floor_delta"]["Ticket"], 2);
    assert_eq!(report["changes"][0]["added"], json!(["note"]));

    // FR-003: a blocked plan exits nonzero and proposes no writer floor.
    let blocked = plan(&root, "v2_required", "modules");
    assert!(!blocked.status.success());
    let report: Value = serde_json::from_slice(&blocked.stdout).unwrap();
    assert_eq!(report["compatible"], false);
    assert!(report["write_floor_delta"].is_null());

    // Without the module folder's applications the declared dependencies cannot resolve.
    fs::create_dir_all(root.join("empty")).unwrap();
    assert!(!plan(&root, "v2", "empty").status.success());

    let broken = plan(&root, "v2", "broken");
    assert!(!broken.status.success());
    let message = String::from_utf8_lossy(&broken.stderr);
    let first = root.join("broken/a_bad/app.json");
    assert!(message.contains(first.to_str().unwrap()), "{message}");
    assert!(!message.contains("b_bad"), "{message}");

    fs::remove_dir_all(root).unwrap();
}
