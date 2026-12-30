mod capabilities;
mod config;
mod desktop_extensions;
mod pi_locator;
mod providers;
mod rpc;
mod session_index;
mod sessions;

use capabilities::{
    CliCommandResult, McpConfigSnapshot, McpDiagnosticsResult, PackageActionResult,
    PackagesSnapshot, PromptsSnapshot, SaveMcpServerPayload, SavePromptPayload, SaveSkillPayload,
    SkillsSnapshot,
};
use config::{
    CustomProviderConfig, ImageAttachmentPayload, KeybindingsLoadResult, ResolvedLocalPath,
    SaveCustomProviderPayload, SettingsBundle, ShareResult, TrustStatus, WorkspaceFileEntry,
};
use desktop_extensions::{
    DesktopExtensionsSnapshot, SdkFsDataUrlResult, SdkFsDirEntry, SdkFsReadFileResult,
    SdkFsStatResult,
};
use pi_locator::{
    DesktopUpdateStatus, PiInstallResult, PiInstallation, PiUpdateStatus, PiUpgradeResult,
};
use providers::ConfiguredProviderInfo;
use rpc::{RpcManager, RpcProcessInfo, RpcRawLogEntry};
use serde_json::Value;
use sessions::SessionSummary;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
#[cfg(target_os = "macos")]
use tauri::menu::{
    AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    rpc: Arc<RpcManager>,
    allow_exit: Arc<AtomicBool>,
    close_guard_ready: Arc<AtomicBool>,
}

fn request_app_close_confirmation(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    let _ = app.emit("pi://app-close-requested", ());
}

#[tauri::command]
fn set_close_guard_ready(ready: bool, state: State<'_, AppState>) {
    state.close_guard_ready.store(ready, Ordering::SeqCst);
}

#[tauri::command]
async fn confirm_app_exit(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.allow_exit.store(true, Ordering::SeqCst);
    // Stop Pi RPC & OAuth child processes cleanly on Tokio before exiting so Windows
    // never blocks the Win32 UI message loop inside RunEvent::ExitRequested.
    state.rpc.cancel_oauth_login().await;
    state.rpc.stop_all(&app).await;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String) {
    if let Some(win) = app.get_webview_window("main") {
        let target = if theme.eq_ignore_ascii_case("light") {
            tauri::Theme::Light
        } else {
            tauri::Theme::Dark
        };
        let _ = win.set_theme(Some(target));
    }
}

#[tauri::command]
async fn detect_pi() -> Result<PiInstallation, String> {
    tauri::async_runtime::spawn_blocking(pi_locator::detect_pi_installation)
        .await
        .map_err(|_| "detect_pi worker failed".to_owned())?
}

#[tauri::command]
async fn check_pi_update() -> Result<PiUpdateStatus, String> {
    pi_locator::check_pi_update().await
}

#[tauri::command]
async fn check_desktop_update() -> DesktopUpdateStatus {
    pi_locator::check_desktop_update().await
}

#[tauri::command]
async fn upgrade_pi_cli(
    app: AppHandle,
    target: Option<String>,
    cwd: Option<String>,
) -> Result<PiUpgradeResult, String> {
    pi_locator::upgrade_pi_cli(app, target, cwd).await
}

#[tauri::command]
async fn install_pi_cli(app: AppHandle) -> Result<PiInstallResult, String> {
    pi_locator::install_pi_cli(app).await
}

#[tauri::command]
async fn get_default_workspace() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(config::get_default_workspace)
        .await
        .map_err(|_| "get_default_workspace worker failed".to_owned())
}

#[tauri::command]
async fn rpc_start(
    app: AppHandle,
    state: State<'_, AppState>,
    cwd: String,
    session_path: Option<String>,
    continue_recent: Option<bool>,
    no_session: Option<bool>,
    keep_previous: Option<bool>,
) -> Result<RpcProcessInfo, String> {
    state
        .rpc
        .start(
            app,
            cwd,
            session_path,
            continue_recent.unwrap_or(false),
            no_session.unwrap_or(false),
            keep_previous.unwrap_or(false),
        )
        .await
}

#[tauri::command]
async fn rpc_focus(state: State<'_, AppState>, runtime_id: u64) -> Result<RpcProcessInfo, String> {
    state.rpc.focus_runtime(runtime_id).await
}

#[tauri::command]
async fn rpc_send(
    app: AppHandle,
    state: State<'_, AppState>,
    json_line: String,
    runtime_id: Option<u64>,
) -> Result<(), String> {
    state.rpc.send_json_line(&app, json_line, runtime_id).await
}

#[tauri::command]
async fn rpc_stop(
    app: AppHandle,
    state: State<'_, AppState>,
    runtime_id: Option<u64>,
) -> Result<(), String> {
    match runtime_id {
        Some(id) => state.rpc.stop_runtime(&app, id).await,
        None => state.rpc.stop_all(&app).await,
    }
    Ok(())
}

#[tauri::command]
async fn rpc_status(state: State<'_, AppState>) -> Result<RpcProcessInfo, String> {
    Ok(state.rpc.status().await)
}

#[tauri::command]
async fn rpc_get_raw_logs(state: State<'_, AppState>) -> Result<Vec<RpcRawLogEntry>, String> {
    Ok(state.rpc.get_raw_logs().await)
}

#[tauri::command]
async fn rpc_clear_raw_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.rpc.clear_raw_logs().await;
    Ok(())
}

#[tauri::command]
fn list_sessions(cwd_filter: Option<String>) -> Vec<SessionSummary> {
    sessions::list_sessions(cwd_filter.as_deref())
}

#[tauri::command]
fn list_known_workspaces() -> Vec<String> {
    sessions::list_known_workspaces()
}

#[tauri::command]
async fn startup_session_header(
    session_path: String,
) -> Result<Option<sessions::SessionSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        sessions::startup_session_header(&sessions::get_sessions_root(), &session_path)
    })
    .await
    .map_err(|_| "Session header unavailable".to_owned())
}

#[tauri::command]
async fn refresh_session_summary(
    app: AppHandle,
    session_path: String,
) -> Result<Option<SessionSummary>, String> {
    let cache = app.path().app_cache_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        session_index::refresh_one(cache.as_deref(), &session_path)
    })
    .await
    .map_err(|_| "Session refresh failed".to_owned())
}

#[tauri::command]
async fn list_session_snapshot(app: AppHandle) -> Result<sessions::SessionSnapshot, String> {
    let cache = app.path().app_cache_dir().ok();
    tauri::async_runtime::spawn_blocking(move || session_index::snapshot(cache.as_deref()))
        .await
        .map_err(|err| format!("Session scan failed: {err}"))
}

#[tauri::command]
fn delete_session(session_path: String) -> Result<(), String> {
    sessions::delete_session_file(&session_path)
}

#[tauri::command]
fn rename_session_on_disk(session_path: String, new_name: String) -> Result<(), String> {
    sessions::rename_session_file(&session_path, &new_name)
}

#[tauri::command]
fn import_session(source_path: String) -> Result<SessionSummary, String> {
    sessions::import_session_file(&source_path)
}

#[tauri::command]
fn export_session_jsonl(session_path: String, output_path: String) -> Result<String, String> {
    sessions::export_session_jsonl(&session_path, &output_path)
}

#[tauri::command]
async fn load_settings(cwd: Option<String>) -> Result<SettingsBundle, String> {
    tauri::async_runtime::spawn_blocking(move || config::load_settings(cwd.as_deref()))
        .await
        .map_err(|_| "load_settings worker failed".to_owned())
}

#[tauri::command]
fn save_settings(
    scope: String,
    cwd: Option<String>,
    patch: Value,
) -> Result<SettingsBundle, String> {
    config::save_settings(&scope, cwd.as_deref(), patch)
}

#[tauri::command]
async fn get_trust_status(cwd: String) -> Result<TrustStatus, String> {
    tauri::async_runtime::spawn_blocking(move || config::get_trust_status(&cwd))
        .await
        .map_err(|_| "get_trust_status worker failed".to_owned())
}

#[tauri::command]
fn set_project_trust(cwd: String, decision: Option<bool>) -> Result<TrustStatus, String> {
    config::set_project_trust(&cwd, decision)
}

#[tauri::command]
fn save_provider_api_key(
    provider: String,
    api_key: String,
    extra_env: Option<BTreeMap<String, String>>,
) -> Result<(), String> {
    config::save_provider_api_key(&provider, &api_key, extra_env)
}

#[tauri::command]
fn remove_provider_auth(provider: String) -> Result<bool, String> {
    config::remove_provider_auth(&provider)
}

#[tauri::command]
fn load_custom_providers() -> Vec<CustomProviderConfig> {
    config::load_custom_providers()
}

#[tauri::command]
fn save_custom_provider(
    payload: SaveCustomProviderPayload,
) -> Result<Vec<CustomProviderConfig>, String> {
    config::save_custom_provider(payload)
}

#[tauri::command]
fn delete_custom_provider(provider_id: String) -> Result<Vec<CustomProviderConfig>, String> {
    config::delete_custom_provider(&provider_id)
}

#[tauri::command]
async fn start_oauth_login(
    app: AppHandle,
    state: State<'_, AppState>,
    provider: String,
) -> Result<(), String> {
    state.rpc.start_oauth_login(app, provider).await
}

#[tauri::command]
async fn send_oauth_response(state: State<'_, AppState>, json_line: String) -> Result<(), String> {
    state.rpc.send_oauth_response(json_line).await
}

#[tauri::command]
async fn cancel_oauth_login(state: State<'_, AppState>) -> Result<(), String> {
    state.rpc.cancel_oauth_login().await;
    Ok(())
}

#[tauri::command]
async fn list_providers_with_quota(fetch_quota: Option<bool>) -> Vec<ConfiguredProviderInfo> {
    providers::list_configured_providers_with_quota(fetch_quota.unwrap_or(true)).await
}

#[tauri::command]
async fn load_keybindings() -> Result<KeybindingsLoadResult, String> {
    tauri::async_runtime::spawn_blocking(config::load_keybindings)
        .await
        .map_err(|_| "load_keybindings worker failed".to_owned())
}

#[tauri::command]
fn load_changelog() -> Result<String, String> {
    config::load_changelog()
}

#[tauri::command]
fn search_workspace_files(
    cwd: String,
    query: String,
    limit: Option<usize>,
) -> Vec<WorkspaceFileEntry> {
    config::search_workspace_files(&cwd, &query, limit.unwrap_or(30))
}

#[tauri::command]
fn resolve_local_path(raw_path: String, cwd: Option<String>) -> ResolvedLocalPath {
    config::resolve_local_path(&raw_path, cwd.as_deref())
}

#[tauri::command]
fn copy_file_to_clipboard(path: String) -> Result<(), String> {
    config::copy_file_to_clipboard(&path)
}

#[tauri::command]
fn read_image_file(file_path: String) -> Result<ImageAttachmentPayload, String> {
    config::read_image_as_base64(&file_path)
}

#[tauri::command]
fn share_session_html(
    html_path: String,
    session_name: Option<String>,
) -> Result<ShareResult, String> {
    config::share_html_via_gist(&html_path, session_name.as_deref())
}

#[tauri::command]
async fn export_bug_report(
    state: State<'_, AppState>,
    description: String,
    session_path: Option<String>,
    output_path: Option<String>,
) -> Result<String, String> {
    let stderr = state.rpc.get_stderr_logs().await;
    config::export_bug_report_zip(
        &description,
        session_path.as_deref(),
        &stderr,
        output_path.as_deref(),
    )
}

#[tauri::command]
fn write_debug_log(content: String) -> Result<String, String> {
    config::write_debug_log(&content)
}

#[tauri::command]
fn list_desktop_extensions() -> DesktopExtensionsSnapshot {
    desktop_extensions::list_desktop_extensions()
}

#[tauri::command]
fn set_desktop_extension_enabled(
    id: String,
    enabled: bool,
) -> Result<DesktopExtensionsSnapshot, String> {
    desktop_extensions::set_desktop_extension_enabled(&id, enabled)
}

#[tauri::command]
fn set_desktop_extensions_safe_mode(safe_mode: bool) -> Result<DesktopExtensionsSnapshot, String> {
    desktop_extensions::set_desktop_extensions_safe_mode(safe_mode)
}

#[tauri::command]
fn delete_desktop_extension(id: String) -> Result<DesktopExtensionsSnapshot, String> {
    desktop_extensions::delete_desktop_extension(&id)
}

#[tauri::command]
fn install_sample_desktop_extension() -> Result<DesktopExtensionsSnapshot, String> {
    desktop_extensions::install_sample_desktop_extension()
}

#[tauri::command]
async fn sdk_fs_read_dir(
    cwd: String,
    rel_path: Option<String>,
    include_hidden: Option<bool>,
) -> Result<Vec<SdkFsDirEntry>, String> {
    let inc = include_hidden.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        desktop_extensions::sdk_fs_read_dir(&cwd, rel_path.as_deref(), inc)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sdk_fs_read_file(
    cwd: String,
    rel_path: String,
    max_bytes: Option<usize>,
) -> Result<SdkFsReadFileResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        desktop_extensions::sdk_fs_read_file(&cwd, &rel_path, max_bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sdk_fs_read_data_url(
    cwd: String,
    rel_path: String,
    max_bytes: Option<usize>,
) -> Result<SdkFsDataUrlResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        desktop_extensions::sdk_fs_read_data_url(&cwd, &rel_path, max_bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sdk_fs_stat(cwd: String, rel_path: String) -> Result<SdkFsStatResult, String> {
    tauri::async_runtime::spawn_blocking(move || desktop_extensions::sdk_fs_stat(&cwd, &rel_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn sdk_fs_resolve_reveal_path(cwd: String, rel_path: Option<String>) -> Result<String, String> {
    desktop_extensions::sdk_fs_resolve_reveal_path(&cwd, rel_path.as_deref())
}

#[tauri::command]
async fn sdk_fs_quick_look(cwd: String, rel_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        desktop_extensions::sdk_fs_quick_look(&cwd, &rel_path)
    })
    .await
    .map_err(|e| e.to_string())?
}

// --- Pi CLI v1.10.0 Capabilities (MCP, Skills, Packages, Prompts) ---

#[tauri::command]
fn load_mcp_config(cwd: Option<String>) -> McpConfigSnapshot {
    capabilities::load_mcp_config(cwd.as_deref())
}

#[tauri::command]
fn save_mcp_server(
    scope: String,
    cwd: Option<String>,
    payload: SaveMcpServerPayload,
) -> Result<McpConfigSnapshot, String> {
    capabilities::save_mcp_server(&scope, cwd.as_deref(), payload)
}

#[tauri::command]
fn delete_mcp_server(
    scope: String,
    cwd: Option<String>,
    name: String,
) -> Result<McpConfigSnapshot, String> {
    capabilities::delete_mcp_server(&scope, cwd.as_deref(), &name)
}

#[tauri::command]
fn set_mcp_server_state(
    scope: String,
    cwd: Option<String>,
    name: String,
    enabled: Option<bool>,
    exposure: Option<String>,
) -> Result<McpConfigSnapshot, String> {
    capabilities::set_mcp_server_state(&scope, cwd.as_deref(), &name, enabled, exposure)
}

#[tauri::command]
async fn check_mcp_status(cwd: Option<String>) -> Result<McpDiagnosticsResult, String> {
    tauri::async_runtime::spawn_blocking(move || capabilities::check_mcp_status(cwd.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_mcp_auth_action(
    action: String,
    name: String,
    cwd: Option<String>,
) -> Result<CliCommandResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        capabilities::run_mcp_auth_action(&action, &name, cwd.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_pi_skills(cwd: Option<String>) -> SkillsSnapshot {
    capabilities::list_pi_skills(cwd.as_deref())
}

#[tauri::command]
fn save_pi_skill(
    scope: String,
    cwd: Option<String>,
    payload: SaveSkillPayload,
) -> Result<SkillsSnapshot, String> {
    capabilities::save_pi_skill(&scope, cwd.as_deref(), payload)
}

#[tauri::command]
fn delete_pi_skill(skill_dir_path: String, cwd: Option<String>) -> Result<SkillsSnapshot, String> {
    capabilities::delete_pi_skill(&skill_dir_path, cwd.as_deref())
}

#[tauri::command]
fn toggle_pi_skill(
    scope: String,
    cwd: Option<String>,
    settings_ref: String,
    enabled: bool,
) -> Result<SkillsSnapshot, String> {
    capabilities::toggle_pi_skill(&scope, cwd.as_deref(), &settings_ref, enabled)
}

#[tauri::command]
fn list_pi_packages(cwd: Option<String>) -> PackagesSnapshot {
    capabilities::list_pi_packages(cwd.as_deref())
}

#[tauri::command]
async fn install_pi_package(
    source: String,
    scope: String,
    cwd: Option<String>,
) -> Result<PackageActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        capabilities::install_pi_package(&source, &scope, cwd.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_pi_package(
    source: String,
    scope: String,
    cwd: Option<String>,
) -> Result<PackageActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        capabilities::remove_pi_package(&source, &scope, cwd.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_pi_packages(cwd: Option<String>) -> Result<PackageActionResult, String> {
    tauri::async_runtime::spawn_blocking(move || capabilities::update_pi_packages(cwd.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn toggle_pi_extension_resource(
    scope: String,
    cwd: Option<String>,
    settings_ref: String,
    enabled: bool,
) -> Result<PackagesSnapshot, String> {
    capabilities::toggle_pi_extension_resource(&scope, cwd.as_deref(), &settings_ref, enabled)
}

#[tauri::command]
fn list_pi_prompts(cwd: Option<String>) -> PromptsSnapshot {
    capabilities::list_pi_prompts(cwd.as_deref())
}

#[tauri::command]
fn save_pi_prompt(
    scope: String,
    cwd: Option<String>,
    payload: SavePromptPayload,
) -> Result<PromptsSnapshot, String> {
    capabilities::save_pi_prompt(&scope, cwd.as_deref(), payload)
}

#[tauri::command]
fn delete_pi_prompt(file_path: String, cwd: Option<String>) -> Result<PromptsSnapshot, String> {
    capabilities::delete_pi_prompt(&file_path, cwd.as_deref())
}

#[tauri::command]
fn toggle_pi_prompt(
    scope: String,
    cwd: Option<String>,
    settings_ref: String,
    enabled: bool,
) -> Result<PromptsSnapshot, String> {
    capabilities::toggle_pi_prompt(&scope, cwd.as_deref(), &settings_ref, enabled)
}

/// On macOS 15+ (Sequoia and newer), Local Network Privacy (Apple TN3179) blocks
/// LAN traffic (`192.168.x.x`, `10.x.x.x`, etc.) from nested CLI child processes
/// (`pi` -> `bash` -> `ssh`/`git`/`curl`) with `No route to host` if the parent GUI
/// `.app` has never initiated a local-network request itself. Sending one harmless
/// non-blocking mDNS query packet from the main app process on startup ensures
/// macOS registers the app in Privacy & Security -> Local Network and displays the
/// permission prompt on first launch.
#[cfg(target_os = "macos")]
fn trigger_macos_local_network_permission() {
    std::thread::spawn(|| {
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
            let _ = sock.set_nonblocking(true);
            // Minimal standard DNS PTR query for `_ssh._tcp.local.` to mDNS multicast 224.0.0.251:5353
            let mdns_query: [u8; 33] = [
                0x00, 0x00, // Transaction ID
                0x00, 0x00, // Flags: standard query
                0x00, 0x01, // Questions: 1
                0x00, 0x00, // Answer RRs
                0x00, 0x00, // Authority RRs
                0x00, 0x00, // Additional RRs
                0x04, b'_', b's', b's', b'h', 0x04, b'_', b't', b'c', b'p', 0x05, b'l', b'o', b'c',
                b'a', b'l', 0x00, // Root label
                0x00, 0x0c, // Type: PTR
                0x00, 0x01, // Class: IN
            ];
            let _ = sock.send_to(&mdns_query, "224.0.0.251:5353");
        }
    });
}

/// Builds the native macOS menu bar matching Tauri's default menu, except Edit -> Undo / Redo
/// route to the webview (`pi://edit-undo` / `pi://edit-redo`) instead of AppKit's native
/// `undo:` selector so React-controlled Composer Undo/Redo (including file & image blocks)
/// works reliably even when WKWebView's internal NSUndoManager is empty.
#[cfg(target_os = "macos")]
fn build_macos_menu(app_handle: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let pkg_info = app_handle.package_info();
    let config = app_handle.config();
    let about_metadata = AboutMetadata {
        name: Some(pkg_info.name.clone()),
        version: Some(pkg_info.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        ..Default::default()
    };

    let quit_item = MenuItem::with_id(
        app_handle,
        "app-quit",
        format!("Quit {}", pkg_info.name),
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    let undo_item = MenuItem::with_id(app_handle, "edit-undo", "Undo", true, Some("CmdOrCtrl+Z"))?;
    let redo_item = MenuItem::with_id(
        app_handle,
        "edit-redo",
        "Redo",
        true,
        Some("CmdOrCtrl+Shift+Z"),
    )?;

    let window_menu = Submenu::with_id_and_items(
        app_handle,
        WINDOW_SUBMENU_ID,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app_handle, None)?,
            &PredefinedMenuItem::maximize(app_handle, None)?,
            &PredefinedMenuItem::separator(app_handle)?,
            &PredefinedMenuItem::close_window(app_handle, None)?,
        ],
    )?;

    let help_menu = Submenu::with_id_and_items(app_handle, HELP_SUBMENU_ID, "Help", true, &[])?;

    Menu::with_items(
        app_handle,
        &[
            &Submenu::with_items(
                app_handle,
                pkg_info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app_handle, None, Some(about_metadata))?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::services(app_handle, None)?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::hide(app_handle, None)?,
                    &PredefinedMenuItem::hide_others(app_handle, None)?,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &quit_item,
                ],
            )?,
            &Submenu::with_items(
                app_handle,
                "File",
                true,
                &[&PredefinedMenuItem::close_window(app_handle, None)?],
            )?,
            &Submenu::with_items(
                app_handle,
                "Edit",
                true,
                &[
                    &undo_item,
                    &redo_item,
                    &PredefinedMenuItem::separator(app_handle)?,
                    &PredefinedMenuItem::cut(app_handle, None)?,
                    &PredefinedMenuItem::copy(app_handle, None)?,
                    &PredefinedMenuItem::paste(app_handle, None)?,
                    &PredefinedMenuItem::select_all(app_handle, None)?,
                ],
            )?,
            &Submenu::with_items(
                app_handle,
                "View",
                true,
                &[&PredefinedMenuItem::fullscreen(app_handle, None)?],
            )?,
            &window_menu,
            &help_menu,
        ],
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let rpc_manager = Arc::new(RpcManager::new());
    let rpc_for_exit = rpc_manager.clone();
    let allow_exit = Arc::new(AtomicBool::new(false));
    let close_guard_ready = Arc::new(AtomicBool::new(false));
    let allow_exit_for_window = allow_exit.clone();
    let close_guard_for_window = close_guard_ready.clone();
    let allow_exit_for_exit = allow_exit.clone();
    let close_guard_for_exit = close_guard_ready.clone();

    let app = tauri::Builder::default()
        .on_window_event({
            let last_fullscreen = Arc::new(AtomicBool::new(false));
            move |window, event| {
                if window.label() != "main" {
                    return;
                }
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if close_guard_for_window.load(Ordering::SeqCst)
                        && !allow_exit_for_window.load(Ordering::SeqCst)
                    {
                        api.prevent_close();
                        request_app_close_confirmation(window.app_handle());
                    }
                    return;
                }
                if matches!(
                    event,
                    tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::Focused(_)
                        | tauri::WindowEvent::ScaleFactorChanged { .. }
                ) {
                    if let Ok(fs) = window.is_fullscreen() {
                        if last_fullscreen.swap(fs, Ordering::Relaxed) != fs {
                            let _ = window.emit("pi://window-fullscreen", fs);
                        }
                    }
                }
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                if let Ok(menu) = build_macos_menu(app.handle()) {
                    let _ = app.set_menu(menu);
                }
                trigger_macos_local_network_permission();
            }
            #[cfg(target_os = "windows")]
            {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_theme(Some(tauri::Theme::Dark));
                }
            }
            desktop_extensions::spawn_extensions_watcher(app.handle().clone());
            Ok(())
        })
        .on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            match event.id().as_ref() {
                "app-quit" => {
                    let state = app.state::<AppState>();
                    if state.close_guard_ready.load(Ordering::SeqCst)
                        && !state.allow_exit.load(Ordering::SeqCst)
                    {
                        request_app_close_confirmation(app);
                    } else {
                        state.allow_exit.store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                }
                "edit-undo" => {
                    let _ = app.emit("pi://edit-undo", ());
                }
                "edit-redo" => {
                    let _ = app.emit("pi://edit-redo", ());
                }
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState {
            rpc: rpc_manager,
            allow_exit,
            close_guard_ready,
        })
        .invoke_handler(tauri::generate_handler![
            set_close_guard_ready,
            confirm_app_exit,
            set_window_theme,
            detect_pi,
            check_pi_update,
            check_desktop_update,
            upgrade_pi_cli,
            install_pi_cli,
            get_default_workspace,
            rpc_start,
            rpc_focus,
            rpc_send,
            rpc_stop,
            rpc_status,
            rpc_get_raw_logs,
            rpc_clear_raw_logs,
            list_sessions,
            list_known_workspaces,
            list_session_snapshot,
            startup_session_header,
            refresh_session_summary,
            delete_session,
            rename_session_on_disk,
            import_session,
            export_session_jsonl,
            load_settings,
            save_settings,
            get_trust_status,
            set_project_trust,
            save_provider_api_key,
            remove_provider_auth,
            load_custom_providers,
            save_custom_provider,
            delete_custom_provider,
            start_oauth_login,
            send_oauth_response,
            cancel_oauth_login,
            list_providers_with_quota,
            load_keybindings,
            load_changelog,
            search_workspace_files,
            resolve_local_path,
            copy_file_to_clipboard,
            read_image_file,
            share_session_html,
            export_bug_report,
            write_debug_log,
            list_desktop_extensions,
            set_desktop_extension_enabled,
            set_desktop_extensions_safe_mode,
            delete_desktop_extension,
            install_sample_desktop_extension,
            sdk_fs_read_dir,
            sdk_fs_read_file,
            sdk_fs_read_data_url,
            sdk_fs_stat,
            sdk_fs_resolve_reveal_path,
            sdk_fs_quick_look,
            load_mcp_config,
            save_mcp_server,
            delete_mcp_server,
            set_mcp_server_state,
            check_mcp_status,
            run_mcp_auth_action,
            list_pi_skills,
            save_pi_skill,
            delete_pi_skill,
            toggle_pi_skill,
            list_pi_packages,
            install_pi_package,
            remove_pi_package,
            update_pi_packages,
            toggle_pi_extension_resource,
            list_pi_prompts,
            save_pi_prompt,
            delete_pi_prompt,
            toggle_pi_prompt,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Pi Desktop");

    app.run(move |app_handle, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            if code.is_none()
                && close_guard_for_exit.load(Ordering::SeqCst)
                && !allow_exit_for_exit.load(Ordering::SeqCst)
            {
                api.prevent_exit();
                request_app_close_confirmation(app_handle);
                return;
            }
            let rpc = rpc_for_exit.clone();
            let handle = app_handle.clone();
            tauri::async_runtime::block_on(async move {
                rpc.cancel_oauth_login().await;
                rpc.stop_all(&handle).await;
            });
        }
        tauri::RunEvent::Exit => {
            let rpc = rpc_for_exit.clone();
            let handle = app_handle.clone();
            tauri::async_runtime::block_on(async move {
                rpc.cancel_oauth_login().await;
                rpc.stop_all(&handle).await;
            });
        }
        _ => {}
    });
}
