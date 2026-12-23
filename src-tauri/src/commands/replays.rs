use std::sync::Mutex;

use tauri::{Emitter, Manager, State};

use crate::db::{self, ReplayRound};
use crate::{match_recorder, replay_rounds, AppState};

/// One video at a time: a second request for the same one then finds the first one's result.
static SCAN_TURN: Mutex<()> = Mutex::new(());

fn file_name(path: &str) -> Result<String, String> {
    let path = match_recorder::ensure_inside_replays_dir(path)?;
    Ok(path.file_name().ok_or("Invalid replay path")?.to_string_lossy().into_owned())
}

/// The rounds saved for a replay, or null when it was never scanned.
#[tauri::command]
pub fn get_replay_rounds(state: State<'_, AppState>, path: String) -> Result<Option<Vec<ReplayRound>>, String> {
    let name = file_name(&path)?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::get_replay_rounds(&conn, &name).map_err(|e| e.to_string())
}

/// Save the rounds after the user moved, added or removed one.
#[tauri::command]
pub fn save_replay_rounds(state: State<'_, AppState>, path: String, rounds: Vec<ReplayRound>) -> Result<(), String> {
    let name = file_name(&path)?;
    if let Some(bad) = rounds.iter().find(|r| r.at_ms < 0 || crate::round_tracker::stage_to_seq(&r.stage).is_none()) {
        return Err(format!("Invalid round: {} at {} ms", bad.stage, bad.at_ms));
    }
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::set_replay_rounds(&conn, &name, &rounds).map_err(|e| e.to_string())
}

/// Find the rounds in a replay by reading its frames, and save them. Emits
/// `replay-scan-progress` (path, 0..1). Without `again`, a replay already scanned is not reread.
#[tauri::command]
pub async fn scan_replay_rounds(app: tauri::AppHandle, path: String, again: bool) -> Result<Vec<ReplayRound>, String> {
    tokio::task::spawn_blocking(move || {
        let name = file_name(&path)?;
        let _turn = SCAN_TURN.lock().map_err(|e| e.to_string())?;
        let state = app.state::<AppState>();
        let saved = || -> Result<Option<Vec<ReplayRound>>, String> {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            db::get_replay_rounds(&conn, &name).map_err(|e| e.to_string())
        };
        if let (false, Some(rounds)) = (again, saved()?) {
            return Ok(rounds);
        }
        let found = replay_rounds::scan_video(path.as_ref(), |done| {
            let _ = app.emit("replay-scan-progress", (&path, done));
        })?;
        // The user may have placed a round while the video was being read.
        let rounds = replay_rounds::merge_manual(found, saved()?.unwrap_or_default());
        crate::hlog!("Replay {}: {} rounds found", name, rounds.len());
        if std::path::Path::new(&path).exists() {
            let conn = state.db.lock().map_err(|e| e.to_string())?;
            db::set_replay_rounds(&conn, &name, &rounds).map_err(|e| e.to_string())?;
        }
        Ok(rounds)
    })
    .await
    .map_err(|e| format!("Replay scan failed: {}", e))?
}

/// Delete a recorded replay and the rounds saved for it.
#[tauri::command]
pub fn delete_replay(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let name = file_name(&path)?;
    match_recorder::delete_replay(&path)?;
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    db::delete_replay_rounds(&conn, &name).map_err(|e| e.to_string())
}
