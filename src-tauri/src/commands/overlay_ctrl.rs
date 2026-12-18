use std::sync::Mutex;
use tauri::{Manager, State};

use crate::{hlog, AppState};

static LAST_PANEL_STATE: Mutex<Option<(Vec<(i32, i32, u32, u32)>, bool)>> = Mutex::new(None);

pub fn reset_panel_state_cache() {
    if let Ok(mut guard) = LAST_PANEL_STATE.lock() {
        *guard = None;
    }
}

/// Snapshot for dashboard WebViews that loaded after the initial watcher event.
#[tauri::command]
pub fn is_tft_attached() -> bool {
    crate::process_watcher::is_attached()
}

/// Show dashboard, hide overlay — called from overlay "Back to Dashboard" button
#[tauri::command]
pub fn show_dashboard(app_handle: tauri::AppHandle) {
    hlog!("Command: show_dashboard");
    crate::show_dashboard(&app_handle);
}

/// Dynamically resize the overlay window to fit content (like LoLProxChat).
/// `height` is in physical pixels. Also updates hit-test rect.
#[tauri::command]
pub fn resize_overlay(app: tauri::AppHandle, height: u32) {
    let Some(window) = app.get_webview_window("overlay") else { return };
    let clamped = height.clamp(100, 4000);
    let current_width = window.outer_size().ok().map(|s| s.width).unwrap_or(320);
    let _ = window.set_size(tauri::PhysicalSize::new(current_width, clamped));
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let logical_w = ((current_width as f64) / scale).round().max(1.0) as u32;
    let logical_h = ((clamped as f64) / scale).round().max(1.0) as u32;
    apply_panel_hit_rects(&app, vec![(0, 0, logical_w, logical_h)], false);
    hlog!("Command: resize_overlay(width={}, height={})", current_width, clamped);
}

#[derive(Debug, Clone, serde::Deserialize)]
pub struct HitRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

fn apply_panel_hit_rects(
    app_handle: &tauri::AppHandle,
    rects: Vec<(i32, i32, u32, u32)>,
    want_key: bool,
) {
    let (changed, key_changed) = {
        let mut guard = LAST_PANEL_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let same = guard
            .as_ref()
            .map(|(prev_rects, prev_key)| *prev_rects == rects && *prev_key == want_key)
            .unwrap_or(false);
        if same {
            (false, false)
        } else {
            let kc = guard
                .as_ref()
                .map(|(_, prev_key)| *prev_key != want_key)
                .unwrap_or(true);
            *guard = Some((rects.clone(), want_key));
            (true, kc)
        }
    };
    if !changed {
        return;
    }
    crate::overlay::set_panel_rects(rects);
    if key_changed {
        if let Some(overlay) = app_handle.get_webview_window("overlay") {
            // Only grant keyboard key-window focus when a drawer is explicitly open
            // (not when simply dragging the quick pill bar).
            crate::overlay::set_overlay_key_focus(&overlay, want_key);
        }
    }
}

/// Update the hit-test rect from frontend (single rect compatibility).
#[tauri::command]
pub fn set_panel_size(
    app_handle: tauri::AppHandle,
    width: u32,
    height: u32,
    x: Option<i32>,
    y: Option<i32>,
    interactive: Option<bool>,
) {
    let rx = x.unwrap_or(0);
    let ry = y.unwrap_or(0);
    let want_key = interactive.unwrap_or(width >= 1000);
    apply_panel_hit_rects(&app_handle, vec![(rx, ry, width, height)], want_key);
}

/// Update multiple interactive hit-test rects (pill bar + open drawers) so
/// transparent areas outside the panels remain click-through to the game/desktop.
#[tauri::command]
pub fn set_panel_rects(
    app_handle: tauri::AppHandle,
    rects: Vec<HitRect>,
    interactive: Option<bool>,
) {
    let tuples: Vec<(i32, i32, u32, u32)> = rects
        .into_iter()
        .map(|r| (r.x, r.y, r.width, r.height))
        .collect();
    let want_key = interactive.unwrap_or(false);
    apply_panel_hit_rects(&app_handle, tuples, want_key);
}

/// Re-acquire macOS NSPanel key-window focus when clicking a search input inside an overlay drawer.
#[tauri::command]
pub fn focus_overlay_input(app_handle: tauri::AppHandle) {
    if let Some(overlay) = app_handle.get_webview_window("overlay") {
        crate::overlay::set_overlay_key_focus(&overlay, true);
    }
}

/// ── FOLLOWED PROFILE (single persistent profile) ─────────



/// Get the current API mode string for display in the dashboard header
#[tauri::command]
pub fn get_api_mode(state: State<'_, AppState>) -> Result<String, String> {
    Ok(match &state.api_mode {
        crate::api::ApiMode::Mock => "Mock".to_string(),
        crate::api::ApiMode::Direct { region, platform, .. } =>
            format!("Direct ({} / {})", region, platform),
        crate::api::ApiMode::Proxy { .. } => "Proxy".to_string(),
    })
}

/// Get the database path string for display in the dashboard header
#[tauri::command]
pub fn get_db_path(_state: State<'_, AppState>) -> Result<String, String> {
    Ok(crate::get_db_path_string())
}

/// ── GDPR ─────────────────────────────────────────────────


/// The shop marks as the overlay draws them, logged beside the shop watcher's reads so a missing
/// mark can be traced to the read, the name match or the card position.
#[tauri::command]
pub fn log_shop_marks(marks: String) {
    hlog!("ShopMarks: {}", marks);
}

/// Log an error from the frontend to the app log file.
/// Called by tauriInvoke wrapper on IPC failure.
#[tauri::command]
pub fn log_error(cmd: String, err: String) {
    hlog!("FRONTEND IPC ERROR in '{}': {}", cmd, err);
}

