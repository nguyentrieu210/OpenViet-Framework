use serde::Serialize;

#[derive(Serialize)]
struct DesktopInfo {
    platform: &'static str,
    version: &'static str,
    os: &'static str,
}

#[tauri::command]
fn ovf_desktop_info() -> DesktopInfo {
    DesktopInfo {
        platform: "OpenVietFramework",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ovf_desktop_info])
        .run(tauri::generate_context!())
        .expect("error while running OpenViet-Framework desktop application");
}
