use serde::Serialize;

#[derive(Serialize)]
struct DesktopInfo {
    platform: &'static str,
    version: &'static str,
    os: &'static str,
    default_api_url: String,
}

#[tauri::command]
fn ovf_desktop_info() -> DesktopInfo {
    let default_api_url = std::env::var("OVF_API_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .unwrap_or_else(|| "http://127.0.0.1:8080".into());
    DesktopInfo {
        platform: "OpenVietFramework",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        default_api_url,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ovf_desktop_info])
        .run(tauri::generate_context!())
        .expect("error while running OpenViet-Framework desktop application");
}
