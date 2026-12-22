//! What one screen reading does to the match state: clean up misreads, follow the stage, settle
//! wins and losses. No capture and no database here, so recorded matches can be replayed in tests.

use super::augment::try_migrate_pending_augment;
use super::ocr::{is_carousel_stage, is_pve_stage};
use super::sanitize::{
    apply_self_hp_tick, sanitize_self_gold, sanitize_self_level, track_shop_rolls, RetroactiveRoundPatch,
};
use super::{streak, ActiveTrackerState};
use crate::db::{LobbyHpSnapshot, RoundAugmentChoice};

/// One tick's raw values. `*_exact`: from the game's own API rather than OCR, so taken as is.
pub(super) struct Reading {
    pub(super) self_hp: Option<i64>,
    pub(super) self_hp_exact: bool,
    /// Your HP was read from this frame, not carried over.
    pub(super) self_hp_read: bool,
    pub(super) gold: Option<i64>,
    pub(super) gold_exact: bool,
    pub(super) level: Option<i64>,
    pub(super) level_exact: bool,
    pub(super) streak: Option<u8>,
    pub(super) shop_tokens: Vec<String>,
    pub(super) modal_covering_shop: bool,
    pub(super) opponent: String,
    pub(super) xp_text: String,
    pub(super) lobby_hp: Vec<LobbyHpSnapshot>,
    pub(super) lobby_read_names: Vec<String>,
}

pub(super) struct Outcome {
    pub(super) self_hp: Option<i64>,
    pub(super) gold: Option<i64>,
    pub(super) level: Option<i64>,
    pub(super) hp_delta: Option<i64>,
    pub(super) result: String,
    /// The previous round's outcome, when its damage landed after the stage changed.
    pub(super) retro_patch: Option<RetroactiveRoundPatch>,
    pub(super) migrated_augment: Option<(String, String, RoundAugmentChoice)>,
    pub(super) roll_count: i64,
    pub(super) leveled_up: bool,
    /// Something worth saving differs from the last tick.
    pub(super) changed: bool,
    pub(super) is_new_stage: bool,
    pub(super) lobby_hp: Vec<LobbyHpSnapshot>,
}

impl Outcome {
    /// No match state to compare with: pass the raw values through.
    pub(super) fn untracked(stage: &str, r: Reading) -> Self {
        let result = if is_pve_stage(stage) {
            "PVE"
        } else if is_carousel_stage(stage) {
            "CAROUSEL"
        } else {
            "UNKNOWN"
        };
        Self {
            self_hp: r.self_hp,
            gold: r.gold,
            level: r.level,
            hp_delta: None,
            result: result.to_string(),
            retro_patch: None,
            migrated_augment: None,
            roll_count: 0,
            leveled_up: false,
            changed: true,
            is_new_stage: false,
            lobby_hp: r.lobby_hp,
        }
    }
}

pub(super) fn apply(st: &mut ActiveTrackerState, stage: &str, now_ms: i64, r: Reading) -> Outcome {
    let mut lobby_hp = r.lobby_hp;
    let stage_changed = st.last_stage.as_deref() != Some(stage);

    // If an augment modal opened just before stage rollover (<= 5s ago, e.g. recorded on
    // 1-4/3-1/4-1 while 2-1/3-2/4-2 had just started), migrate the active offer cleanly to
    // the new stage. Older modals (e.g. Alt-Tabbed on 2-1 until 2-2) stay on their stage.
    let migrated_augment = if stage_changed {
        let prev = st.last_stage.clone();
        try_migrate_pending_augment(st, prev.as_deref(), stage, now_ms)
    } else {
        None
    };

    // Only sanitize OCR-sourced values (Live Client API is already exact).
    // sanitize_self_hp enforces >= 1300ms independent confirmation past Swift's 1.2s Strip 4 cache.
    let hp = apply_self_hp_tick(
        st, stage, stage_changed, now_ms, r.self_hp, r.self_hp_exact, r.self_hp_read, &mut lobby_hp,
    );
    streak::record_result(&mut st.round_results, stage, &hp.result);
    if let Some(retro) = &hp.retro {
        st.round_results.insert(retro.stage.clone(), retro.result.to_string());
    }
    if let Some(count) = r.streak {
        st.ocr_streak = Some((count, now_ms));
    }

    let gold = if r.gold_exact { r.gold } else { sanitize_self_gold(st, stage, now_ms, r.gold) };
    track_shop_rolls(
        st,
        stage,
        stage_changed,
        now_ms,
        r.gold,
        gold,
        &r.shop_tokens,
        r.modal_covering_shop,
        is_carousel_stage(stage),
    );

    let level = if r.level_exact { r.level } else { sanitize_self_level(st, now_ms, r.level) };
    if let Some(lv) = level {
        if let Some(prev_lv) = st.last_self_level {
            if lv > prev_lv {
                st.stage_leveled_up = true;
            } else if lv < prev_lv {
                // Sanitizer corrected an earlier misread level: that "level-up" never happened
                st.stage_leveled_up = false;
            }
        }
        st.last_self_level = Some(lv);
    }

    for entry in &lobby_hp {
        st.last_lobby_hp.insert(entry.name.clone(), entry.hp);
    }
    for name in r.lobby_read_names {
        st.lobby_last_read_ms.insert(name, now_ms);
    }

    // Compact change signature so unchanged ticks skip SQLite writes & frontend IPC events
    let lobby_sig: String = lobby_hp
        .iter()
        .map(|p| format!("{}:{}:{:?}", p.name, p.hp, p.hp_delta))
        .collect::<Vec<_>>()
        .join(",");
    let sig = format!(
        "{}|{}|{}|{:?}|{:?}|{:?}|{:?}|{}|{}|{}|{}",
        stage, hp.result, r.opponent, hp.self_hp, hp.hp_delta, gold, level, r.xp_text, st.stage_roll_count,
        st.stage_leveled_up, lobby_sig
    );
    let changed = st.last_persisted_sig != sig;
    if changed {
        st.last_persisted_sig = sig;
    }

    Outcome {
        self_hp: hp.self_hp,
        gold,
        level,
        hp_delta: hp.hp_delta,
        result: hp.result,
        retro_patch: hp.retro,
        migrated_augment,
        roll_count: st.stage_roll_count,
        leveled_up: st.stage_leveled_up,
        changed,
        is_new_stage: stage_changed,
        lobby_hp,
    }
}
