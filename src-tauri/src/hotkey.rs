//! Global Option+A shortcut: scan the augment / armory choices on screen right now.
//!
//! Held only while a TFT game is attached, so the keys keep working in other apps otherwise.

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::{augment_scanner, hlog, round_tracker, AppState};

static REGISTERED: Mutex<bool> = Mutex::new(false);

/// Register the shortcut while a game is attached, release it otherwise. The scanner is
/// macOS-only, so other systems never take the keys.
pub fn set_game_attached(app: &AppHandle, attached: bool) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let Ok(mut registered) = REGISTERED.lock() else { return };
    if *registered == attached {
        return;
    }
    let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyA);
    let result = if attached {
        app.global_shortcut().on_shortcut(shortcut, |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                let app = app.clone();
                std::thread::spawn(move || scan(&app));
            }
        })
    } else {
        app.global_shortcut().unregister(shortcut)
    };
    match result {
        Ok(()) => {
            *registered = attached;
            hlog!("Option+A augment scan {}", if attached { "registered" } else { "released" });
        }
        Err(e) => hlog!("Option+A shortcut change failed (attached={}): {}", attached, e),
    }
}

fn scan(app: &AppHandle) {
    let state = app.state::<AppState>();
    let payload = augment_scanner::run_augment_scan(&state.db, None, None);
    if payload.ok && payload.slots.iter().any(|s| s.matched_api_name.is_some()) {
        augment_scanner::mark_overlay_cards_shown(true);
        if payload.kind == "augment" {
            round_tracker::record_augment_offer(app, &payload);
        }
        let _ = app.emit("augments-detected", &payload);
    } else {
        augment_scanner::mark_overlay_cards_shown(false);
        let _ = app.emit("augments-cleared", ());
    }
}
