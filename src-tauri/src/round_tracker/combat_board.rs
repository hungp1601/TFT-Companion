//! Last PvP combat's Damage Meter portraits, for Team Builder's 1-click "Nạp & Ghép".

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

/// Team Builder re-reads the board (`get_last_combat_board`) on this event.
const EVENT: &str = "combat-board-captured";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastCombatBoardSnapshot {
    pub stage: String,
    pub opponent: String,
    pub level: Option<i64>,
    pub portrait_patches: Vec<String>,
    pub captured_at: i64,
}

static LAST_COMBAT_BOARD: Mutex<Option<LastCombatBoardSnapshot>> = Mutex::new(None);

pub fn get_last_combat_board() -> Option<LastCombatBoardSnapshot> {
    LAST_COMBAT_BOARD.lock().ok().and_then(|g| g.clone())
}

/// Keep the latest combat frame; notify on a new round or when more portraits became visible.
pub(super) fn record(app: &AppHandle, snap: LastCombatBoardSnapshot) {
    let Ok(mut guard) = LAST_COMBAT_BOARD.lock() else {
        return;
    };
    let notify = guard
        .as_ref()
        .is_none_or(|prev| prev.stage != snap.stage || prev.portrait_patches.len() < snap.portrait_patches.len());
    let stage = snap.stage.clone();
    *guard = Some(snap);
    drop(guard);
    if notify {
        let _ = app.emit(EVENT, &stage);
    }
}

/// Match over: drop its board so Team Builder stops offering it.
pub(super) fn clear(app: &AppHandle) {
    if LAST_COMBAT_BOARD.lock().is_ok_and(|mut g| g.take().is_some()) {
        let _ = app.emit(EVENT, "");
    }
}
