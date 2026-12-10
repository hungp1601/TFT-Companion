//! Self / lobby HP tracking tests, split by pipeline stage.

mod db;
mod elimination;
mod lobby_ocr;
mod round;
mod sanitize;

use crate::db::LobbyHpSnapshot;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::ActiveTrackerState;

pub(super) fn self_row(hp: i64) -> Vec<LobbyHpSnapshot> {
    vec![LobbyHpSnapshot {
        name: "bear1".into(),
        hp,
        hp_delta: None,
        is_self: true,
        eliminated: hp <= 0,
    }]
}

/// One live tracker tick from a raw OCR self-HP reading (sanitize -> resolve), advancing
/// `last_stage` the way the tracker does after roll detection.
pub(super) fn ocr_tick(st: &mut ActiveTrackerState, stage: &str, t: i64, raw_hp: i64) -> SelfHpTick {
    let stage_changed = st.last_stage.as_deref() != Some(stage);
    let mut lobby = self_row(raw_hp);
    let tick = apply_self_hp_tick(st, stage, stage_changed, t, Some(raw_hp), false, true, &mut lobby);
    st.last_stage = Some(stage.to_string());
    tick
}

pub(super) fn eliminated_state(last_self_hp: Option<i64>) -> ActiveTrackerState {
    let mut st = ActiveTrackerState::default();
    st.self_short_name = "bear1".to_string();
    st.last_stage = Some("5-2".to_string());
    st.stage_start_hp = Some(8);
    st.last_self_hp = last_self_hp;
    for (name, hp) in [("AIM Studio", 56), ("Phú Búa", 49), ("bear1", 38), ("Liesel", 0), ("TVC1", 0)] {
        st.last_lobby_hp.insert(name.to_string(), hp);
        st.stage_start_lobby_hp.insert(name.to_string(), hp);
    }
    st
}

/// Feed one HP reading through `sanitize_self_hp` the way the live tick does (it advances
/// `last_self_hp`) and return the accepted value.
pub(super) fn hp_read(st: &mut ActiveTrackerState, stage: &str, t: i64, raw: i64) -> Option<i64> {
    if st.last_stage.as_deref() != Some(stage) {
        st.last_stage = Some(stage.to_string());
        st.stage_entered_at_ms = t;
    }
    let out = sanitize_self_hp(st, stage, t, Some(raw));
    if out.is_some() {
        st.last_self_hp = out;
    }
    out
}

pub(super) fn alive_at(hp: i64, stage: &str, t: i64) -> ActiveTrackerState {
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(hp);
    st.last_self_level = Some(8);
    st.last_stage = Some(stage.to_string());
    st.stage_entered_at_ms = t;
    st
}
