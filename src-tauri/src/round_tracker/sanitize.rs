use crate::db::LobbyHpSnapshot;

use super::ocr::{
    count_truly_new_tokens, is_carousel_stage, is_pve_stage, parse_stage_parts, stage_to_seq,
};
use super::ActiveTrackerState;

/// Suppress counting the automatic free round-start shop refresh as a roll when the stage badge
/// flips slightly before the new round's shop renders (only when gold did not drop by >= 2g).
pub(super) fn is_stage_start_free_refresh(
    elapsed_in_stage_ms: i64,
    cur_gold: Option<i64>,
    prev_gold: Option<i64>,
) -> bool {
    let gold_dropped = match (cur_gold, prev_gold) {
        (Some(c), Some(p)) => p - c >= 2,
        _ => false,
    };
    elapsed_in_stage_ms < 2_500 && !gold_dropped
}

/// Determine whether `shop_tokens` represents a real shop reroll vs `.fast` OCR flicker.
pub(super) fn detect_real_roll(
    shop_tokens: &[String],
    last_shop_tokens: &[String],
    prev_shop_tokens: &[String],
    cur_gold: Option<i64>,
    prev_gold: Option<i64>,
    now_ms_val: i64,
    last_roll_at_ms: i64,
    is_carousel: bool,
) -> bool {
    let gold_dropped = match (cur_gold, prev_gold) {
        (Some(c), Some(p)) => p - c >= 2,
        _ => false,
    };
    let min_tokens = if gold_dropped { 2 } else { 3 };
    if is_carousel || shop_tokens.len() < min_tokens || last_shop_tokens.is_empty() {
        return false;
    }
    // Reject A -> B -> A oscillation caused by OCR jitter flickering between two readings
    // (only when gold did NOT drop — a paid >= 2g drop already confirms a real reroll even with duplicate shop units).
    if !gold_dropped
        && !prev_shop_tokens.is_empty()
        && count_truly_new_tokens(shop_tokens, prev_shop_tokens) <= 1
    {
        return false;
    }
    let truly_new = count_truly_new_tokens(shop_tokens, last_shop_tokens);
    let since_last_ms = now_ms_val.saturating_sub(last_roll_at_ms);

    if gold_dropped {
        // Paid reroll confirmed by gold drop >= 2g: 2+ genuinely new shop champions is enough
        truly_new >= 2 && since_last_ms >= 220
    } else {
        // Free reroll or throttled gold OCR: require >= 3 completely new champions + 550ms cooldown
        truly_new >= 3 && since_last_ms >= 550
    }
}

/// Guard against 1-frame gold OCR spikes (e.g. coin icon glued onto "2" -> "92" or stray bench numbers).
/// Any sudden upward jump > 20g (Stage 1) or > 35g (Stage 2+) requires a 2nd reading >= 600ms later.
pub(super) fn sanitize_self_gold(
    st: &mut ActiveTrackerState,
    stage: &str,
    now_ms_val: i64,
    raw_gold: Option<i64>,
) -> Option<i64> {
    let raw = match raw_gold {
        Some(v) => v,
        None => {
            st.pending_gold_spike = None;
            return None;
        }
    };
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let max_instant_gain = if is_stage1 { 20 } else { 35 };

    if let Some(prev) = st.last_self_gold {
        // Guard both sudden upward spikes (coin glued onto digit: 2 -> 92) AND sudden downward
        // 1-frame truncations (52 -> 5) unless sustained >= 600ms.
        let is_up_spike = raw - prev > max_instant_gain;
        let is_down_glitch = prev - raw > 25;
        if is_up_spike || is_down_glitch {
            match st.pending_gold_spike {
                Some((pending_val, first_ms))
                    if (is_down_glitch && pending_val < prev && raw <= pending_val + 3)
                        || (is_up_spike && pending_val > prev && raw >= pending_val - 3) =>
                {
                    if now_ms_val.saturating_sub(first_ms) >= 600 {
                        st.pending_gold_spike = None;
                        return Some(raw);
                    }
                    // Keep original first_ms so continuous roll-downs (50->22->16->10) confirm without livelock
                    st.pending_gold_spike = Some((raw, first_ms));
                    return Some(prev);
                }
                _ => {
                    st.pending_gold_spike = Some((raw, now_ms_val));
                    return Some(prev);
                }
            }
        }
    } else if is_stage1 && raw > 55 {
        // First gold reading on Stage 1 cannot plausibly be > 55g on a single unconfirmed tick
        match st.pending_gold_spike {
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 3
                    && now_ms_val.saturating_sub(first_ms) >= 600 =>
            {
                st.pending_gold_spike = None;
                return Some(raw);
            }
            Some((pending_val, _)) if (raw - pending_val).abs() <= 3 => {
                return None;
            }
            _ => {
                st.pending_gold_spike = Some((raw, now_ms_val));
                return None;
            }
        }
    }

    st.pending_gold_spike = None;
    Some(raw)
}

/// Guard against 1-frame HP OCR glitches (e.g. "100" truncated to "10", stray "7" on Stage 1,
/// or "39" truncated to "9" on Stage 5) before updating `st.last_self_hp`, `st.last_lobby_hp`, or SQLite.
pub(super) fn sanitize_self_hp(
    st: &mut ActiveTrackerState,
    stage: &str,
    now_ms_val: i64,
    raw_hp: Option<i64>,
) -> Option<i64> {
    let raw = match raw_hp {
        Some(v) => v,
        None => {
            if let Some((_, first_ms)) = st.pending_hp_jump {
                if now_ms_val.saturating_sub(first_ms) > 3_000 {
                    st.pending_hp_jump = None;
                }
            }
            return None;
        }
    };
    let is_stage1 = parse_stage_parts(stage).map(|(s, _)| s == 1).unwrap_or(false);
    let Some(prev) = st.last_self_hp else {
        // First reading on Stage 1: ignore obvious tiny noise (< 50) unless confirmed
        if is_stage1 && raw < 50 {
            return None;
        }
        return Some(raw);
    };

    // Once eliminated (0 HP) on Stage 2+, a player spectating the lobby can never heal back above 0.
    if !is_stage1 && prev == 0 && raw > 0 {
        st.pending_hp_jump = None;
        return Some(0);
    }

    // Physically impossible in Stage 1 PvE to drop from >= 75 HP down to < 55 HP
    if is_stage1 && prev >= 75 && raw < 55 {
        st.pending_hp_jump = None;
        return Some(prev);
    }

    // Require independent confirmation >= 1300ms apart (strictly past Swift's 1.2s Strip 4 cache)
    // for ANY HP change (drop or heal) so a 1-frame OCR glitch of any size can NEVER poison state or SQLite.
    if raw != prev {
        const HP_JUMP_CONFIRM_MS: i64 = 1_300;
        const HP_JUMP_STALE_MS: i64 = 5_000;
        match st.pending_hp_jump {
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 2
                    && now_ms_val.saturating_sub(first_ms) >= HP_JUMP_CONFIRM_MS
                    && now_ms_val.saturating_sub(first_ms) <= HP_JUMP_STALE_MS =>
            {
                st.pending_hp_jump = None;
                return Some(raw);
            }
            Some((pending_val, first_ms))
                if (raw - pending_val).abs() <= 2
                    && now_ms_val.saturating_sub(first_ms) < HP_JUMP_CONFIRM_MS =>
            {
                return Some(prev);
            }
            _ => {
                st.pending_hp_jump = Some((raw, now_ms_val));
                return Some(prev);
            }
        }
    }

    st.pending_hp_jump = None;
    Some(raw)
}

/// Guard against 1-frame level OCR drops (e.g. tooltip/modal occlusion reading Lv 6 -> Lv 1 -> Lv 6
/// which would falsely set `leveled_up = true`) and 1-frame upward spikes (Lv 3 -> Lv 8).
pub(super) fn sanitize_self_level(st: &mut ActiveTrackerState, raw_level: Option<i64>) -> Option<i64> {
    let raw = match raw_level {
        Some(v) if (1..=10).contains(&v) => v,
        _ => return None,
    };
    let Some(prev) = st.last_self_level else {
        st.pending_level_jump = None;
        return Some(raw);
    };
    if raw < prev {
        // Tactician level in TFT is strictly monotonic and can never decrease within a match.
        st.pending_level_jump = None;
        return Some(prev);
    }
    if raw == prev || raw == prev + 1 {
        st.pending_level_jump = None;
        return Some(raw);
    }
    // Multi-level jump (+2 or more, e.g. Alt-Tab or OCR glitch): require 2 consecutive matching ticks.
    match st.pending_level_jump {
        Some((val, hits)) if val == raw && hits >= 1 => {
            st.pending_level_jump = None;
            Some(raw)
        }
        _ => {
            st.pending_level_jump = Some((raw, 1));
            Some(prev)
        }
    }
}

pub(super) struct RetroactiveRoundPatch {
    pub(super) stage: String,
    pub(super) self_hp: i64,
    pub(super) hp_delta: i64,
    pub(super) lobby_hp: Vec<LobbyHpSnapshot>,
}

/// Update per-stage HP baselines on `st`, compute the round's true `hp_delta` and `result`
/// relative to `stage_start_hp` (not tick-to-tick `last_self_hp`), and detect late-arriving
/// combat damage from `prev_stage` within the first 6s of a new stage.
#[cfg(test)]
pub(super) fn resolve_round_hp_and_result(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    self_hp: Option<i64>,
    lobby_hp: &mut [LobbyHpSnapshot],
) -> (Option<i64>, String, Option<RetroactiveRoundPatch>) {
    resolve_round_hp_and_result_inner(st, stage, stage_changed, now_ms_val, self_hp, lobby_hp, false)
}

pub(super) fn resolve_round_hp_and_result_inner(
    st: &mut ActiveTrackerState,
    stage: &str,
    stage_changed: bool,
    now_ms_val: i64,
    self_hp: Option<i64>,
    lobby_hp: &mut [LobbyHpSnapshot],
    hp_preconfirmed: bool,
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
        st.stage_start_hp = if jumped_from_gap {
            self_hp.or(st.last_self_hp)
        } else {
            st.last_self_hp.or(self_hp)
        };
        st.pending_hp_drop = None;
        st.pending_hp_heal = None;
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
    let mut hold_unconfirmed_early_drop = false;

    // Combat projectiles or the 1.2s HP OCR cache can land 0.5-5s AFTER the stage badge flips
    // to the next round (or Carousel / PvE). Require confirmation >= 1300ms after first seeing
    // the drop (strictly past Swift's 1.2s Strip 4 cache) so a 1-frame OCR glitch returned twice
    // from cache can NEVER falsely patch `prev_stage` to LOSS.
    const HP_CONFIRM_MIN_MS: i64 = 1_300;
    if elapsed_in_stage_ms <= 8_000 {
        // After an Alt-Tab / non-adjacent stage jump (e.g. 2-2 -> 2-5), or a garbled mid-game
        // first-frame HP read (e.g. 10 -> 85), rebase this stage's starting HP on the first confirmed reading.
        if st.stage_jumped_from_gap {
            if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                if cur != start && hp_preconfirmed {
                    st.stage_start_hp = Some(cur);
                    for entry in lobby_hp.iter() {
                        st.stage_start_lobby_hp.insert(entry.name.clone(), entry.hp);
                    }
                    st.stage_jumped_from_gap = false;
                }
            }
        } else if st.prev_stage.is_none() && hp_preconfirmed && elapsed_in_stage_ms <= 6_000 {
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
            if is_adjacent && !is_pve_stage(&prev_stage) && !is_carousel_stage(&prev_stage) {
                if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
                    if cur < start {
                        let confirmed_drop = hp_preconfirmed
                            || matches!(
                                st.pending_hp_drop,
                                Some((pending_hp, first_ms))
                                    if pending_hp == cur
                                        && now_ms_val.saturating_sub(first_ms) >= HP_CONFIRM_MIN_MS
                            );
                        if confirmed_drop {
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
                                stage: prev_stage,
                                self_hp: cur,
                                hp_delta: prev_delta,
                                lobby_hp: prev_lobby_hp,
                            });
                            st.stage_start_hp = Some(cur);
                            st.pending_hp_drop = None;
                            for entry in lobby_hp.iter() {
                                if let Some(s_hp) = st.stage_start_lobby_hp.get_mut(&entry.name) {
                                    if entry.hp < *s_hp {
                                        *s_hp = entry.hp;
                                    }
                                }
                            }
                        } else if matches!(st.pending_hp_drop, Some((pending_hp, _)) if pending_hp == cur) {
                            // Still within 1.2s Swift cache window: hold off until an independent OCR confirms
                            hold_unconfirmed_early_drop = true;
                        } else {
                            st.pending_hp_drop = Some((cur, now_ms_val));
                            hold_unconfirmed_early_drop = true;
                        }
                    } else {
                        st.pending_hp_drop = None;
                    }
                }
            }
        }
    } else {
        st.pending_hp_drop = None;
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
    // raise the baseline only after >= 1300ms confirmation (or immediately if already pre-confirmed).
    if !is_pve && !is_carousel && elapsed_in_stage_ms <= planning_window_ms {
        if let (Some(cur), Some(start)) = (self_hp, st.stage_start_hp) {
            if cur > start && cur <= start + 35 {
                let confirmed_heal = hp_preconfirmed
                    || matches!(
                        st.pending_hp_heal,
                        Some((pending_hp, first_ms))
                            if pending_hp == cur
                                && now_ms_val.saturating_sub(first_ms) >= HP_CONFIRM_MIN_MS
                    );
                if confirmed_heal {
                    st.stage_start_hp = Some(cur);
                    st.pending_hp_heal = None;
                } else if !matches!(st.pending_hp_heal, Some((pending_hp, _)) if pending_hp == cur) {
                    st.pending_hp_heal = Some((cur, now_ms_val));
                }
            } else {
                st.pending_hp_heal = None;
            }
        }
    } else {
        st.pending_hp_heal = None;
    }

    for entry in lobby_hp.iter_mut() {
        entry.hp_delta = st.stage_start_lobby_hp.get(&entry.name).map(|start| entry.hp - *start);
    }

    let hp_delta = if hold_unconfirmed_early_drop {
        Some(0)
    } else {
        match (self_hp, st.stage_start_hp) {
            (Some(cur), Some(start)) => Some(cur - start),
            _ => None,
        }
    };

    let result = if is_pve {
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
