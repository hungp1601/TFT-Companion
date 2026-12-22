//! Per-tick round HP baseline, result (WIN / LOSS / ...) and late-damage retro patches.

use crate::db::LobbyHpSnapshot;

use crate::round_tracker::ocr::{is_carousel_stage, is_pve_stage, parse_stage_parts, stage_to_seq};
use crate::round_tracker::ActiveTrackerState;
use super::hp::{sanitize_self_hp, LATE_DAMAGE_WINDOW_MS, UNSEEN_HP_WINDOW_MS};

pub(in crate::round_tracker) struct RetroactiveRoundPatch {
    pub(in crate::round_tracker) stage: String,
    /// Result to stamp on `stage` ("LOSS" for PvP / death rounds, "PVE" keeps a PvE round's result).
    pub(in crate::round_tracker) result: &'static str,
    pub(in crate::round_tracker) self_hp: i64,
    pub(in crate::round_tracker) hp_delta: i64,
    pub(in crate::round_tracker) lobby_hp: Vec<LobbyHpSnapshot>,
}

/// Result of applying one tick's self-HP reading to the tracker state.
pub(in crate::round_tracker) struct SelfHpTick {
    /// Accepted (sanitized) self HP for this tick.
    pub(in crate::round_tracker) self_hp: Option<i64>,
    pub(in crate::round_tracker) hp_delta: Option<i64>,
    pub(in crate::round_tracker) result: String,
    pub(in crate::round_tracker) retro: Option<RetroactiveRoundPatch>,
}

/// One tick of self-HP handling, exactly as the live tracker runs it: sanitize the raw OCR value
/// (Live API values are exact and skip it), remember the last round HP was really read
/// (`hp_read_this_frame`: not a stale value carried over from the previous frame), write the
/// accepted value into the self lobby row, resolve the round result, then advance `last_self_hp`.
/// The caller still owns `st.last_stage` (updated after roll detection).
#[allow(clippy::too_many_arguments)]
pub(in crate::round_tracker) fn apply_self_hp_tick(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    raw_hp: Option<i64>,
    hp_exact: bool,
    hp_read_this_frame: bool,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> SelfHpTick {
    let self_hp = if hp_exact {
        raw_hp
    } else {
        sanitize_self_hp(st, stage, now_ms_val, raw_hp)
    };
    if let (true, Some(raw), Some(eff)) = (hp_read_this_frame, raw_hp, self_hp) {
        if eff > 0 && (raw - eff).abs() <= 2 {
            st.last_alive_stage = Some(stage.to_string());
        }
    }
    if let Some(hp) = self_hp {
        if let Some(self_entry) = lobby_hp.iter_mut().find(|x| x.is_self) {
            self_entry.hp = hp;
            self_entry.eliminated = hp <= 0;
        }
    }
    let (hp_delta, result, retro) =
        resolve_round_hp_and_result(st, stage, stage_changed, now_ms_val, self_hp, lobby_hp);
    // A reading still waiting for confirmation (raw != accepted) does not count as seen.
    if hp_read_this_frame && raw_hp.is_some() && raw_hp == self_hp {
        st.stage_hp_seen = true;
    }
    if let Some(hp) = self_hp {
        st.last_self_hp = Some(hp);
    }
    SelfHpTick {
        self_hp,
        hp_delta,
        result,
        retro,
    }
}

/// Update per-stage HP baselines on `st`, compute the round's true `hp_delta` and `result`
/// relative to `stage_start_hp` (not tick-to-tick `last_self_hp`), and detect late-arriving
/// damage from `prev_stage` within the first 8s of a new stage.
///
/// `self_hp` must already be confirmed: `sanitize_self_hp` only lets an HP change through after
/// an independent >= 1300ms re-read, and the Live Client API value is exact.
pub(in crate::round_tracker) fn resolve_round_hp_and_result(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    self_hp: Option<i64>,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> (Option<i64>, String, Option<RetroactiveRoundPatch>) {
    if stage_changed {
        let is_adjacent_transition = match (
            st.last_stage.as_deref().and_then(stage_to_seq),
            stage_to_seq(stage),
        ) {
            (Some(a), Some(b)) => b == a + 1,
            _ => false,
        };
        let jumped_from_gap = st.last_stage.is_some() && !is_adjacent_transition;
        st.prev_stage = st.last_stage.clone();
        st.prev_stage_start_hp = st.stage_start_hp;
        st.prev_stage_start_lobby_hp = st.stage_start_lobby_hp.clone();
        st.stage_entered_at_ms = now_ms_val;
        st.stage_jumped_from_gap = jumped_from_gap;
        st.stage_hp_seen = false;
        st.stage_start_hp = if jumped_from_gap {
            self_hp.or(st.last_self_hp)
        } else {
            st.last_self_hp.or(self_hp)
        };
        st.stage_start_lobby_hp = if jumped_from_gap && !lobby_hp.is_empty() {
            lobby_hp.iter().map(|e| (e.name.clone(), e.hp)).collect()
        } else if !st.last_lobby_hp.is_empty() {
            st.last_lobby_hp.clone()
        } else {
            lobby_hp.iter().map(|e| (e.name.clone(), e.hp)).collect()
        };
    }

    if st.stage_start_hp.is_none() {
        if let Some(hp) = self_hp {
            st.stage_start_hp = Some(hp);
        }
    }
    for entry in lobby_hp.iter() {
        st.stage_start_lobby_hp.entry(entry.name.clone()).or_insert(entry.hp);
    }

    let elapsed_in_stage_ms = now_ms_val.saturating_sub(st.stage_entered_at_ms);
    let mut retro_patch: Option<RetroactiveRoundPatch> = None;

    // Damage from the previous round (combat projectiles, a lost PvE round, or the 1.2s HP OCR
    // cache plus the 1.3s sanitize confirmation) can land a few seconds AFTER the stage badge
    // flips to the next round. Settle it on the round it belongs to.
    let late_window_ms = if st.stage_hp_seen { LATE_DAMAGE_WINDOW_MS } else { UNSEEN_HP_WINDOW_MS };
    if elapsed_in_stage_ms <= late_window_ms {
        // After an Alt-Tab / non-adjacent stage jump (e.g. 2-2 -> 2-5), or a garbled mid-game
        // first-frame HP read (e.g. 10 -> 85), rebase this stage's starting HP on the first confirmed reading.
        if st.stage_jumped_from_gap {
            if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                if cur != start {
                    st.stage_start_hp = Some(cur);
                    for entry in lobby_hp.iter() {
                        st.stage_start_lobby_hp.insert(entry.name.clone(), entry.hp);
                    }
                    st.stage_jumped_from_gap = false;
                }
            }
        } else if st.prev_stage.is_none() && elapsed_in_stage_ms <= 6_000 {
            if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                if cur > start + 35 {
                    st.stage_start_hp = Some(cur);
                }
            }
        }
        if let Some(prev_stage) = st.prev_stage.clone() {
            let is_adjacent = match (stage_to_seq(&prev_stage), stage_to_seq(stage)) {
                (Some(a), Some(b)) => b == a + 1,
                _ => false,
            };
            // Carousel never deals damage; a lost PvP *or PvE* round does.
            if is_adjacent && !is_carousel_stage(&prev_stage) {
                if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                    if cur < start {
                        let prev_delta = st
                            .prev_stage_start_hp
                            .map(|ps_start| cur - ps_start)
                            .unwrap_or(cur - start);
                        let prev_lobby_hp: Vec<LobbyHpSnapshot> = lobby_hp
                            .iter()
                            .map(|e| {
                                let d = st.prev_stage_start_lobby_hp.get(&e.name).map(|s| e.hp - *s);
                                LobbyHpSnapshot {
                                    name: e.name.clone(),
                                    hp: e.hp,
                                    hp_delta: d,
                                    is_self: e.is_self,
                                    eliminated: e.eliminated,
                                }
                            })
                            .collect();
                        retro_patch = Some(RetroactiveRoundPatch {
                            stage: prev_stage.clone(),
                            result: if is_pve_stage(&prev_stage) { "PVE" } else { "LOSS" },
                            self_hp: cur,
                            hp_delta: prev_delta,
                            lobby_hp: prev_lobby_hp,
                        });
                        st.stage_start_hp = Some(cur);
                        for entry in lobby_hp.iter() {
                            if let Some(s_hp) = st.stage_start_lobby_hp.get_mut(&entry.name) {
                                if entry.hp < *s_hp {
                                    *s_hp = entry.hp;
                                }
                            }
                        }
                    }
                }
            }
        }
    } else {
        st.stage_jumped_from_gap = false;
    }

    let is_pve = is_pve_stage(stage);
    let is_carousel = is_carousel_stage(stage);
    // Augment stages (2-1, 3-2, 4-2) have ~40s planning; standard PvP rounds have ~30s planning.
    // Wait an extra 10s into combat before stamping WIN so late-combat losses are less likely to
    // stick as WIN if the player alt-tabs mid-fight.
    let planning_window_ms: i64 = if matches!(stage, "2-1" | "3-2" | "4-2") {
        42_000
    } else {
        32_000
    };
    let win_window_ms = planning_window_ms + 10_000;

    // Pre-combat healing augments (e.g. Tiny Titans +30, Metabolic Accelerator +2) during planning
    // raise the baseline.
    if !is_pve && !is_carousel && elapsed_in_stage_ms <= planning_window_ms {
        if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
            if cur > start && cur <= start + 35 {
                st.stage_start_hp = Some(cur);
            }
        }
    }

    for entry in lobby_hp.iter_mut() {
        entry.hp_delta = st.stage_start_lobby_hp.get(&entry.name).map(|start| entry.hp - *start);
    }

    // Entered this round already at 0 HP (Stage 2+): the player is out and only spectating.
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let spectating_dead = !is_stage1 && st.stage_start_hp == Some(0) && self_hp.unwrap_or(0) == 0;

    let hp_delta = if spectating_dead {
        Some(0)
    } else {
        match (self_hp, st.stage_start_hp) {
            (Some(cur), Some(start)) => Some(cur - start),
            _ => None,
        }
    };

    let result = if spectating_dead {
        "ELIMINATED".to_string()
    } else if is_pve {
        "PVE".to_string()
    } else if is_carousel {
        "CAROUSEL".to_string()
    } else if let Some(delta) = hp_delta {
        if delta < 0 {
            "LOSS".to_string()
        } else if elapsed_in_stage_ms >= win_window_ms {
            "WIN".to_string()
        } else {
            // Still in planning or early combat: don't prematurely mark a PvP round WIN
            "UNKNOWN".to_string()
        }
    } else {
        "UNKNOWN".to_string()
    };

    (hp_delta, result, retro_patch)
}
