//! Native drag ghost for HUD panels (macOS). The HUD's web view gets ~10 frames a second over
//! fullscreen TFT, so dragging moves a native snapshot window instead; see
//! `macos-helper/DragGhost.swift`. The page is told when the ghost shows and where the mouse
//! was released, then asks for the ghost to be removed once it has drawn the panel there.

use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Deserialize)]
pub struct GhostRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct GhostEvent {
    /// "shown", "released" or "cancelled"
    pub kind: &'static str,
    pub x: f64,
    pub y: f64,
}

#[cfg(target_os = "macos")]
static APP: OnceLock<AppHandle> = OnceLock::new();

#[cfg(target_os = "macos")]
type GhostCallback = extern "C" fn(i32, f64, f64);

#[cfg(target_os = "macos")]
extern "C" {
    #[allow(clippy::too_many_arguments)]
    fn hexforge_drag_ghost_begin(
        web_view: *mut std::ffi::c_void,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        grab_x: f64,
        grab_y: f64,
        min_x: f64,
        min_y: f64,
        max_x: f64,
        max_y: f64,
        radius: f64,
        callback: GhostCallback,
    ) -> bool;
    fn hexforge_drag_ghost_dismiss();
}

/// Called by Swift on the main thread.
#[cfg(target_os = "macos")]
extern "C" fn on_ghost_event(kind: i32, x: f64, y: f64) {
    let kind = match kind {
        0 => "shown",
        1 => "released",
        _ => "cancelled",
    };
    if let Some(app) = APP.get() {
        let _ = app.emit_to("overlay", "drag-ghost", GhostEvent { kind, x, y });
    }
}

/// Start a native ghost for the dragged HUD element. `rect` is the element's box and `grab`
/// the pointer offset inside it; `min`/`max` clamp the element's origin (all CSS px).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn drag_ghost_begin(
    window: tauri::WebviewWindow,
    rect: GhostRect,
    grab_x: f64,
    grab_y: f64,
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
    radius: f64,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if window.label() != "overlay" {
            return Err("Native drag is only for the HUD".to_string());
        }
        let _ = APP.set(window.app_handle().clone());
        window
            .with_webview(move |wv| {
                let started = unsafe {
                    hexforge_drag_ghost_begin(
                        wv.inner(),
                        rect.x,
                        rect.y,
                        rect.width,
                        rect.height,
                        grab_x,
                        grab_y,
                        min_x,
                        min_y,
                        max_x,
                        max_y,
                        radius,
                        on_ghost_event,
                    )
                };
                if !started {
                    on_ghost_event(2, 0.0, 0.0);
                }
            })
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, rect, grab_x, grab_y, min_x, min_y, max_x, max_y, radius);
        Err("Native drag is macOS only".to_string())
    }
}

/// Remove the ghost (or cancel one still waiting for its snapshot).
#[tauri::command]
pub fn drag_ghost_dismiss(window: tauri::WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let _ = window.run_on_main_thread(|| unsafe { hexforge_drag_ghost_dismiss() });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
    }
}
