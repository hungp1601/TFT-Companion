use serde::Serialize;
use tauri::{Emitter, Manager, State};

use crate::{hlog, AppState};
use super::shared_http_client;

#[cfg(target_os = "macos")]
extern "C" {
    fn hexforge_read_clipboard() -> *mut std::ffi::c_char;
    fn hexforge_copy_clipboard(text: *const std::ffi::c_char) -> bool;
    fn hexforge_free_string(ptr: *mut std::ffi::c_char);
}


/// Sync MetaTFT comps_data (?queue=1100) + CommunityDragon VI/EN augment dictionary.
#[tauri::command]
pub async fn sync_meta_data(
    state: State<'_, AppState>,
) -> Result<crate::meta_data::SyncMetaResult, String> {
    hlog!("Command: sync_meta_data");
    Ok(crate::meta_data::sync_all_meta_data(&state.db, true).await)
}

/// Rank floor + day window the cached meta stats are drawn from.
#[tauri::command]
pub fn get_meta_sample_filter(
    state: State<'_, AppState>,
) -> Result<crate::meta_data::MetaSampleFilter, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(crate::meta_data::MetaSampleFilter::load(&conn))
}

/// Save a new rank/day sample and resync comps + items with it. Every window listening for
/// `meta-data-synced` (Rankings tabs, overlay drawers) reloads from the fresh cache.
#[tauri::command]
pub async fn set_meta_sample_filter(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    rank: String,
    days: u32,
) -> Result<crate::meta_data::SyncMetaResult, String> {
    use tauri::Emitter;
    let filter = crate::meta_data::MetaSampleFilter::sanitized(&rank, days);
    hlog!("Command: set_meta_sample_filter {}", filter.encode());
    {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        filter.save(&conn).map_err(|e| e.to_string())?;
    }
    let res = crate::meta_data::sync_all_meta_data(&state.db, false).await;
    let _ = app.emit("meta-data-synced", &res);
    Ok(res)
}

/// Tier sources available, and the one rankings and team building follow.
#[tauri::command]
pub fn get_meta_sources(state: State<'_, AppState>) -> Result<crate::meta_data::SourceState, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(crate::meta_data::source_state(&conn))
}

/// Pick the tier source. All sources are cached already, so this only re-ranks: every window
/// listening for `meta-source-changed` reloads from the cache.
#[tauri::command]
pub fn set_meta_source(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    source: String,
) -> Result<crate::meta_data::SourceState, String> {
    let source = crate::meta_data::sanitize_source(&source);
    hlog!("Command: set_meta_source {}", source);
    let next = {
        let conn = state.db.lock().map_err(|e| e.to_string())?;
        crate::db::set_setting(&conn, crate::meta_data::META_SOURCE_KEY, source).map_err(|e| e.to_string())?;
        crate::meta_data::source_state(&conn)
    };
    crate::meta_data::invalidate_meta_cache();
    let _ = app.emit("meta-source-changed", &next);
    Ok(next)
}

/// In-game TFT patch of the cached meta stats (e.g. "19.1c"); `None` before the first sync.
#[tauri::command]
pub fn get_meta_game_patch(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    Ok(crate::db::get_setting(&conn, crate::meta_data::META_GAME_PATCH_KEY))
}

/// Load cached MetaTFT comps from SQLite sorted by avg placement.
#[tauri::command]
pub fn get_meta_comps(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<crate::meta_data::MetaComp>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_comps(&conn, limit.unwrap_or(20)).map_err(|e| e.to_string())
}

/// Load cached MetaTFT items tier list from SQLite sorted by avg placement.
#[tauri::command]
pub fn get_meta_items(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<crate::meta_data::MetaItem>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_items(&conn, limit.unwrap_or(150)).map_err(|e| e.to_string())
}

/// Load Set 19 augments joined with curated qualitative tiers (S/A/B/C/D).
#[tauri::command]
pub fn get_meta_augments(
    state: State<'_, AppState>,
) -> Result<Vec<crate::meta_data::MetaAugmentRow>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::meta_data::load_meta_augments(&conn).map_err(|e| e.to_string())
}

/// Tell the screen readers which language the app is shown in.
#[tauri::command]
pub fn set_ui_locale(locale: String) {
    crate::augment_scanner::set_ui_locale(&locale);
}

/// Trigger an immediate Vision OCR scan of the TFT augment selection screen (or a test image).
#[tauri::command]
pub async fn scan_augments_now(
    app_handle: tauri::AppHandle,
    image_path: Option<String>,
    lang: Option<String>,
) -> Result<crate::augment_scanner::AugmentScanPayload, String> {
    hlog!("Command: scan_augments_now(image_path={:?}, lang={:?})", image_path, lang);
    // A scan of a saved screenshot is a test, not a live augment offer: never record it.
    let from_test_image = image_path.is_some();
    let h = app_handle.clone();
    let payload = tokio::task::spawn_blocking(move || {
        let state = h.state::<AppState>();
        crate::augment_scanner::run_augment_scan(
            &state.db,
            image_path.as_deref(),
            lang.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Augment scan task failed: {}", e))?;
    let matched_count = payload
        .slots
        .iter()
        .filter(|s| s.matched_api_name.is_some())
        .count();
    if payload.ok && matched_count >= 1 {
        crate::augment_scanner::mark_overlay_cards_shown(true);
        if payload.kind == "augment" && !from_test_image {
            crate::round_tracker::record_augment_offer(&app_handle, &payload);
        }
        let _ = app_handle.emit("augments-detected", &payload);
    } else {
        crate::augment_scanner::mark_overlay_cards_shown(false);
        let _ = app_handle.emit("augments-cleared", ());
    }
    Ok(payload)
}

/// Check macOS Screen Recording permission & helper binary availability.
#[tauri::command]
pub fn check_macos_permissions() -> crate::augment_scanner::MacOsPermissionStatus {
    crate::augment_scanner::check_macos_permissions()
}

/// Request macOS Screen Recording permission (opens macOS prompt / Settings).
#[tauri::command]
pub fn request_macos_screen_permission() -> bool {
    crate::augment_scanner::request_macos_screen_permission()
}

/// Toggle background 1.5s auto-scanner for augment selection.
#[tauri::command]
pub fn set_auto_scan(enabled: bool) -> bool {
    crate::augment_scanner::set_auto_scan_enabled(enabled);
    crate::augment_scanner::is_auto_scan_enabled()
}

/// Adjust normalized vertical Y-offset (-0.15..0.15) for OCR crop boxes.
#[tauri::command]
pub fn set_scan_calibration(y_offset: f64) -> f64 {
    crate::augment_scanner::set_scan_y_offset(y_offset);
    crate::augment_scanner::get_scan_y_offset()
}

/// Import curated augment tier list (JSON array of AugmentTierEntry).
#[tauri::command]
pub fn import_augment_tiers(
    state: State<'_, AppState>,
    json_payload: String,
) -> Result<usize, String> {
    let entries: Vec<crate::meta_data::AugmentTierEntry> =
        serde_json::from_str(&json_payload).map_err(|e| format!("Invalid tier JSON: {}", e))?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let saved = crate::meta_data::save_augment_tiers(&conn, &entries).map_err(|e| e.to_string())?;
    crate::meta_data::invalidate_meta_cache();
    Ok(saved)
}

/// Get auto match screen-recording status and replays directory.
#[tauri::command]
pub fn get_recording_status() -> crate::match_recorder::RecordingStatus {
    crate::match_recorder::get_status()
}

/// Enable or disable automatic match screen recording.
#[tauri::command]
pub async fn set_auto_record(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<crate::match_recorder::RecordingStatus, String> {
    tokio::task::spawn_blocking(move || crate::match_recorder::set_auto_record(&app, enabled))
        .await
        .map_err(|e| format!("Recorder toggle task failed: {}", e))
}

/// Set match screen recording quality preset ("lite" | "balanced" | "high").
#[tauri::command]
pub fn set_record_quality(
    app: tauri::AppHandle,
    quality: String,
) -> crate::match_recorder::RecordingStatus {
    crate::match_recorder::set_quality(&app, &quality)
}

/// Start or stop recording the current match from the overlay button.
#[tauri::command]
pub async fn toggle_match_recording(
    app: tauri::AppHandle,
) -> Result<crate::match_recorder::RecordingStatus, String> {
    tokio::task::spawn_blocking(move || crate::match_recorder::toggle_recording(&app))
        .await
        .map_err(|e| format!("Recorder toggle task failed: {}", e))?
}

/// List recorded match replay MP4 files sorted newest first.
#[tauri::command]
pub fn list_replays() -> Vec<crate::match_recorder::ReplayFile> {
    crate::match_recorder::list_replays()
}

/// Open a recorded replay in the OS default player, or open the replays folder if path is omitted.
#[tauri::command]
pub fn open_replay(path: Option<String>) -> Result<(), String> {
    crate::match_recorder::open_replay(path.as_deref())
}

/// Write text directly to the OS clipboard without requiring WebView focus.
/// Uses native NSPasteboard on macOS (zero subprocess spawn).
#[tauri::command]
pub async fn copy_to_clipboard(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let c_text = std::ffi::CString::new(text)
            .map_err(|e| format!("Invalid clipboard string: {}", e))?;
        let ok = unsafe { hexforge_copy_clipboard(c_text.as_ptr()) };
        if ok {
            return Ok(());
        }
        return Err("Failed to write to macOS NSPasteboard".into());
    }

    #[cfg(not(target_os = "macos"))]
    {
        tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::process::{Command, Stdio};

            #[cfg(target_os = "windows")]
            let mut child = Command::new("clip")
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to spawn clip: {}", e))?;

            #[cfg(not(target_os = "windows"))]
            let mut child = Command::new("xclip")
                .args(["-selection", "clipboard"])
                .stdin(Stdio::piped())
                .spawn()
                .map_err(|e| format!("Failed to spawn xclip: {}", e))?;

            if let Some(mut stdin) = child.stdin.take() {
                stdin
                    .write_all(text.as_bytes())
                    .map_err(|e| format!("Failed to write to clipboard stdin: {}", e))?;
            }
            let status = child
                .wait()
                .map_err(|e| format!("Failed waiting for clipboard command: {}", e))?;
            if !status.success() {
                return Err(format!("Clipboard command exited with {}", status));
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Clipboard task failed: {}", e))?
    }
}

/// Read text directly from the OS clipboard without requiring WebView focus.
/// Uses native NSPasteboard with changeCount caching on macOS (zero subprocess spawn).
#[tauri::command]
pub async fn read_from_clipboard() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let ptr = unsafe { hexforge_read_clipboard() };
        if ptr.is_null() {
            return Ok(String::new());
        }
        let s = unsafe {
            let out = std::ffi::CStr::from_ptr(ptr).to_string_lossy().trim().to_string();
            hexforge_free_string(ptr);
            out
        };
        return Ok(s);
    }

    #[cfg(not(target_os = "macos"))]
    {
        tokio::task::spawn_blocking(move || {
            use std::process::Command;

            #[cfg(target_os = "windows")]
            let output = Command::new("powershell")
                .args(["-NoProfile", "-Command", "Get-Clipboard"])
                .output()
                .map_err(|e| format!("Failed to run Get-Clipboard: {}", e))?;

            #[cfg(not(target_os = "windows"))]
            let output = Command::new("xclip")
                .args(["-o", "-selection", "clipboard"])
                .output()
                .map_err(|e| format!("Failed to run xclip: {}", e))?;

            if !output.status.success() {
                return Err(format!("Clipboard read exited with {}", output.status));
            }
            Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
        })
        .await
        .map_err(|e| format!("Clipboard task failed: {}", e))?
    }
}

/// Capture the active TFT window and run OCR to detect champions, traits, and level
/// for quick Team Builder import in Overlay / Dashboard.
#[tauri::command]
pub async fn capture_tft_board_ocr(
    image_path: Option<String>,
    lang: Option<String>,
) -> Result<crate::augment_scanner::BoardOcrPayload, String> {
    hlog!("Command: capture_tft_board_ocr(image_path={:?}, lang={:?})", image_path, lang);
    let res = tokio::task::spawn_blocking(move || {
        crate::augment_scanner::capture_tft_board_ocr_sync(image_path.as_deref(), lang.as_deref())
    })
    .await
    .map_err(|e| format!("Board capture task failed: {}", e))?;
    Ok(res)
}

/// List recorded local round-by-round match telemetry sessions (for Profile Match History).
#[tauri::command]
pub fn get_round_sessions(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> Result<Vec<crate::db::MatchRoundSession>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::list_round_sessions(&conn, limit.unwrap_or(20)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_stage_context() -> Option<crate::round_tracker::StageContext> {
    crate::round_tracker::stage_context()
}

/// The overlay is marking pinned-comp champions on the shop: read it at the roll-down cadence.
#[tauri::command]
pub fn set_shop_watch(enabled: bool) {
    crate::round_tracker::set_shop_watch(enabled);
}

/// Return the currently recording live TFT round session, if any.
#[tauri::command]
pub fn get_active_round_session(
    state: State<'_, AppState>,
) -> Result<Option<crate::db::MatchRoundSession>, String> {
    let Some(sid) = crate::round_tracker::get_active_session_id() else {
        return Ok(None);
    };
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::get_round_session_by_id(&conn, &sid).map_err(|e| e.to_string())
}

/// Trigger an immediate on-demand round telemetry capture (Stage, Opponent, HP, Gold, Lobby HP).
#[tauri::command]
pub async fn capture_round_now(
    app: tauri::AppHandle,
) -> Result<Option<crate::db::MatchRoundSession>, String> {
    crate::round_tracker::capture_round_tick(&app).await
}

/// Return the latest combat-phase board snapshot (Damage Meter portrait patches + OCR)
/// captured automatically during PvP combat for 1-click Team Builder import.
#[tauri::command]
pub fn get_last_combat_board() -> Option<crate::round_tracker::LastCombatBoardSnapshot> {
    crate::round_tracker::get_last_combat_board()
}

/// Delete a local round-tracking session.
#[tauri::command]
pub fn delete_round_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    crate::db::delete_round_session(&conn, &session_id).map_err(|e| e.to_string())
}

/// Set or clear the picked augment for a specific stage in a round-tracking session.
#[tauri::command]
pub fn set_round_picked_augment(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    stage: String,
    picked_api_name: Option<String>,
    picked_name_vi: Option<String>,
    picked_name_en: Option<String>,
    picked_source: Option<String>,
) -> Result<bool, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let updated = crate::db::set_round_picked_augment(
        &conn,
        &session_id,
        &stage,
        picked_api_name.as_deref(),
        picked_name_vi.as_deref(),
        picked_name_en.as_deref(),
        picked_source.as_deref(),
    )
    .map_err(|e| e.to_string())?;
    if updated {
        let _ = app.emit("round-tracker-updated", &session_id);
    }
    Ok(updated)
}

/// ── APP UPDATES (GitHub Releases) ────────────────────────

#[derive(Debug, Clone, Serialize)]
pub struct AppUpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub release_notes: String,
    pub published_at: String,
}

fn parse_semver_tuple(raw: &str) -> (u64, u64, u64) {
    let cleaned = raw
        .trim()
        .trim_start_matches(|c: char| !c.is_ascii_digit());
    let core = cleaned.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let major = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
    (major, minor, patch)
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    parse_semver_tuple(latest) > parse_semver_tuple(current)
}

/// Return the running app's compiled semver string.
#[tauri::command]
pub fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Check GitHub Releases for a newer version of HexForge Companion.
/// Works even when signed Tauri updater artifacts (`latest.json`) are not published.
#[tauri::command]
pub async fn check_app_update() -> Result<AppUpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let url = "https://api.github.com/repos/hungp1601/TFT-Companion/releases/latest";

    let client = shared_http_client();

    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Network error while checking updates: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned HTTP {}", resp.status()));
    }

    let root: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub release payload: {}", e))?;

    let raw_tag = root
        .get("tag_name")
        .and_then(|v| v.as_str())
        .ok_or("Latest release is missing tag_name")?;
    let latest_version = raw_tag
        .trim()
        .trim_start_matches("hexforge-v")
        .trim_start_matches('v')
        .to_string();

    let release_url = root
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/hungp1601/TFT-Companion/releases/latest")
        .to_string();

    let release_notes = root
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let published_at = root
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let download_url = root
        .get("assets")
        .and_then(|v| v.as_array())
        .and_then(|assets| {
            #[cfg(target_os = "macos")]
            let preferred_exts: &[&str] = &[".dmg"];
            #[cfg(target_os = "windows")]
            let preferred_exts: &[&str] = &[".exe", ".msi"];
            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            let preferred_exts: &[&str] = &[".AppImage", ".deb"];

            for ext in preferred_exts {
                if let Some(found) = assets.iter().find_map(|a| {
                    let name = a.get("name")?.as_str()?;
                    if name.ends_with(ext) {
                        a.get("browser_download_url")?.as_str().map(String::from)
                    } else {
                        None
                    }
                }) {
                    return Some(found);
                }
            }
            None
        });

    let has_update = is_newer_version(&latest_version, &current_version);
    hlog!(
        "Update check: current={} latest={} has_update={}",
        current_version,
        latest_version,
        has_update
    );

    Ok(AppUpdateCheckResult {
        current_version,
        latest_version,
        has_update,
        release_url,
        download_url,
        release_notes,
        published_at,
    })
}

/// Open an HTTPS URL in the user's default browser via tauri-plugin-opener (no shell interpolation).
#[tauri::command]
pub fn open_external_url(app_handle: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !url.starts_with("https://") {
        return Err("Only https:// URLs are allowed".into());
    }
    app_handle
        .opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| format!("Failed to open URL: {}", e))
}