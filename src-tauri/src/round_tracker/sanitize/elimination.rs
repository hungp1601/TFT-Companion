//! Opponent liveness, spectating detection, final placement and death-round patch.

use crate::db::LobbyHpSnapshot;

use crate::round_tracker::ocr::{norm_name, parse_stage_parts, stage_to_seq};
use crate::round_tracker::ActiveTrackerState;
use super::round::RetroactiveRoundPatch;

/// An opponent's row counts as dead once it has gone this long without its HP being read while
/// other rows still were. A player who died last round stops being read a whole planning phase
/// (~30s) before the session ends; a living player is read every few seconds.
pub(in crate::round_tracker) const OPPONENT_STALE_READ_MS: i64 = 15_000;

/// Was this opponent still standing at `at_ms`? A dead player's sidebar row loses its HP digits,
/// so its last value never reaches 0: judge by when the row was last read instead. A row still
/// read after `at_ms` was alive then; one last read within `OPPONENT_STALE_READ_MS` before it is
/// presumed alive if its HP was > 0. Rows with no read history fall back to HP > 0.
pub(in crate::round_tracker) fn opponent_alive_at(st: &ActiveTrackerState, name: &str, hp: i64, at_ms: Option<i64>) -> bool {
    match (at_ms, st.lobby_last_read_ms.get(name)) {
        (Some(at), Some(&read_ms)) => read_ms > at || (hp > 0 && at - read_ms <= OPPONENT_STALE_READ_MS),
        _ => hp > 0,
    }
}

/// Latest sidebar read of any row (yours included): screens without the sidebar (placement
/// popup, victory screen) must not make everyone look dead.
fn latest_sidebar_read_ms(st: &ActiveTrackerState) -> Option<i64> {
    st.lobby_last_read_ms.values().copied().max()
}

/// When your own HP was last really read from the sidebar.
fn self_last_read_ms(st: &ActiveTrackerState) -> Option<i64> {
    let self_norm = norm_name(&st.self_short_name);
    if self_norm.is_empty() {
        return None;
    }
    st.lobby_last_read_ms
        .iter()
        .filter(|(n, _)| norm_name(n) == self_norm)
        .map(|(_, &ms)| ms)
        .max()
}

/// Opponent still standing at the end of the session (see `opponent_alive_at`).
pub(in crate::round_tracker) fn opponent_presumed_alive(st: &ActiveTrackerState, name: &str, hp: i64) -> bool {
    opponent_alive_at(st, name, hp, latest_sidebar_read_ms(st))
}

/// Opponents standing at `at_ms`, or `None` when no opponent HP was ever recorded.
fn opponents_alive_at(st: &ActiveTrackerState, at_ms: Option<i64>) -> Option<i64> {
    let self_norm = norm_name(&st.self_short_name);
    let is_self = |name: &str| !self_norm.is_empty() && norm_name(name) == self_norm;
    let mut any = false;
    let mut alive = 0;
    for (name, &hp) in &st.last_lobby_hp {
        if is_self(name) {
            continue;
        }
        any = true;
        if opponent_alive_at(st, name, hp, at_ms) {
            alive += 1;
        }
    }
    any.then_some(alive)
}

/// The rest of the sidebar was still read this long after your own row stopped being read:
/// the OCR works, only your row is gone (eliminated / surrendered), whatever HP it last showed.
pub(in crate::round_tracker) const SELF_ROW_GONE_MS: i64 = 60_000;

/// Spectated to the end of the match (no "left game" in TFT.log): your own HP was not read for
/// at least 3 rounds while the stage kept advancing, and either the last real HP was already low
/// or the other rows kept being read long after yours vanished (a surrender at high HP). Never
/// when every opponent is already out: then you won and your row was simply not read.
pub(in crate::round_tracker) fn looks_eliminated_while_spectating(st: &ActiveTrackerState) -> bool {
    let (Some(alive), Some(last)) = (
        st.last_alive_stage.as_deref().and_then(stage_to_seq),
        st.last_stage.as_deref().and_then(stage_to_seq),
    ) else {
        return false;
    };
    if last - alive < 3 || opponents_alive_at(st, latest_sidebar_read_ms(st)) == Some(0) {
        return false;
    }
    let low_hp = st.last_self_hp.map(|hp| hp <= 40).unwrap_or(false);
    let self_norm = norm_name(&st.self_short_name);
    let others_latest = st
        .lobby_last_read_ms
        .iter()
        .filter(|(n, _)| self_norm.is_empty() || norm_name(n) != self_norm)
        .map(|(_, &ms)| ms)
        .max();
    let self_row_gone = matches!(
        (self_last_read_ms(st), others_latest),
        (Some(me), Some(others)) if others - me >= SELF_ROW_GONE_MS
    );
    low_hp || self_row_gone
}

/// Final placement + death-round patch for a session whose local player was eliminated
/// (left the match early per TFT.log, or last confirmed HP was 0).
///
/// TFT shows the "you placed #N" screen the instant HP hits 0 and most players leave within
/// ~1-2s, before the HP OCR (>= 1.3s confirmation) can ever read 0 — so the round you died on
/// stays recorded with stale HP / WIN. Patch it to LOSS at 0 HP. When 0 HP was already confirmed
/// (player kept spectating) the death round is already recorded and is left untouched.
pub(in crate::round_tracker) fn resolve_elimination(st: &ActiveTrackerState) -> (Option<i64>, Option<RetroactiveRoundPatch>) {
    let self_norm = norm_name(&st.self_short_name);
    let is_self = |name: &str| !self_norm.is_empty() && norm_name(name) == self_norm;

    // Eliminated with N opponents still standing when you went out => placed N + 1 (never 1st).
    // Judged at your last own-HP read, not at session end: a spectator who stayed on would
    // otherwise only count the players still alive at the very end.
    let died_at = self_last_read_ms(st).or_else(|| latest_sidebar_read_ms(st));
    let placement = opponents_alive_at(st, died_at).map(|alive| (alive + 1).clamp(2, 8));

    let already_recorded = st.last_self_hp == Some(0);
    // You die at the end of the last round in which your own HP was still read; any later
    // rounds were spectated. Fall back to the last tracked round.
    let death_stage = st.last_alive_stage.as_ref().or(st.last_stage.as_ref());
    let is_last_stage = death_stage == st.last_stage.as_ref();
    let patch = match (death_stage, already_recorded) {
        (Some(stage), false) if parse_stage_parts(stage).map(|(s, _)| s >= 2).unwrap_or(false) => {
            // HP held on entry to the death round (sanitize keeps the last real value)
            let start_hp = if is_last_stage {
                st.stage_start_hp.or(st.last_self_hp)
            } else {
                st.last_self_hp
            }
            .unwrap_or(0)
            .max(0);
            let lobby_hp: Vec<LobbyHpSnapshot> = st
                .last_lobby_hp
                .iter()
                .map(|(name, hp)| {
                    let self_row = is_self(name);
                    let hp = if self_row { 0 } else { *hp };
                    LobbyHpSnapshot {
                        name: name.clone(),
                        hp,
                        hp_delta: st.stage_start_lobby_hp.get(name).map(|s| hp - *s),
                        is_self: self_row,
                        eliminated: hp <= 0,
                    }
                })
                .collect();
            // End-of-session lobby HP describes the last round, not an earlier death round:
            // leave that round's own lobby snapshot untouched (empty = keep).
            let mut lobby_hp = if is_last_stage { lobby_hp } else { Vec::new() };
            lobby_hp.sort_by(|a, b| b.hp.cmp(&a.hp).then_with(|| a.name.cmp(&b.name)));
            Some(RetroactiveRoundPatch {
                stage: stage.clone(),
                result: "LOSS",
                self_hp: 0,
                hp_delta: -start_hp,
                lobby_hp,
            })
        }
        _ => None,
    };
    (placement, patch)
}
