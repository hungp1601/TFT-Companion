//! SQLite fix-ups a tick can trigger on rounds already recorded.

use tauri::{AppHandle, Emitter, Manager};

use super::ocr::{is_carousel_stage, is_pve_stage, stage_to_seq};
use super::sanitize::RetroactiveRoundPatch;
use super::ACTIVE_STATE;
use crate::db::{self, RoundAugmentChoice, UnitDamageEntry};
use crate::{hlog, AppState};

/// A 0-HP reading was undone (you were seen playing on): repair the rounds recorded as dead.
pub(super) fn repair_false_elimination(app: &AppHandle, session_id: &str, self_hp: Option<i64>) {
    let restored_since = ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|mut g| g.as_mut().and_then(|st| st.hp_restored_since.take()));
    if let Some(from) = restored_since {
        hlog!("RoundTracker: undid misread 0 HP from {} (now hp={:?})", from, self_hp);
        let from_seq = stage_to_seq(&from).unwrap_or(i32::MAX);
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let fixes: Vec<(String, &str)> = db::list_round_stages(&conn, session_id)
                .unwrap_or_default()
                .into_iter()
                .filter(|s| stage_to_seq(s).is_some_and(|q| q >= from_seq))
                .map(|s| {
                    let result = if is_pve_stage(&s) {
                        "PVE"
                    } else if is_carousel_stage(&s) {
                        "CAROUSEL"
                    } else {
                        "UNKNOWN"
                    };
                    (s, result)
                })
                .collect();
            let _ = db::clear_false_elimination(&conn, session_id, &fixes);
        };
        let _ = app.emit("round-tracker-updated", session_id);
    }
}

/// An augment offer that appeared right before the stage rolled over belongs to the new stage.
pub(super) fn move_augment_offer(
    app: &AppHandle,
    session_id: &str,
    (from_stage, to_stage, choice): (String, String, RoundAugmentChoice),
    now: i64,
) {
    hlog!(
        "RoundTracker: migrated active augment offer {} -> {} ({} seen)",
        from_stage,
        to_stage,
        choice.offered.len()
    );
    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        let _ = db::clear_round_augment_choice(&conn, session_id, &from_stage);
        let _ = db::upsert_round_augment_choice(&conn, session_id, &to_stage, &choice, now);
    };
    let _ = app.emit("round-tracker-updated", session_id);
}

/// Late combat damage landed right after the stage rollover: settle the previous PvP round.
pub(super) fn settle_previous_round(app: &AppHandle, session_id: &str, patch: RetroactiveRoundPatch) {
    hlog!(
        "RoundTracker: retroactive {} on {} (hp={}, delta={})",
        patch.result,
        patch.stage,
        patch.self_hp,
        patch.hp_delta
    );
    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        let _ = db::patch_round_outcome(
            &conn,
            session_id,
            &patch.stage,
            patch.result,
            Some(patch.self_hp),
            Some(patch.hp_delta),
            &patch.lobby_hp,
        );
    };
    let _ = app.emit("round-tracker-updated", session_id);
}

/// Store Damage Meter readings (already spaced out by `unit_damage::take_due_writes`).
pub(super) fn store_unit_damage(
    app: &AppHandle,
    session_id: &str,
    writes: &[(String, Vec<UnitDamageEntry>)],
    now: i64,
) {
    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        for (stage, entries) in writes {
            let _ = db::set_round_unit_damage(&conn, session_id, stage, entries, now);
        }
    };
    let _ = app.emit("round-tracker-updated", session_id);
}
