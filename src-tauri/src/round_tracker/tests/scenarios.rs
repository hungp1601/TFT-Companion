//! End-to-end tick sequences for player actions: Alt-Tab, surrender, spectating after death.

use super::line_h;
use crate::db::LobbyHpSnapshot;
use crate::round_tracker::ocr::*;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::*;
use std::collections::HashMap;

fn self_row(hp: i64) -> Vec<LobbyHpSnapshot> {
    vec![LobbyHpSnapshot {
        name: "bear1".into(),
        hp,
        hp_delta: None,
        is_self: true,
        eliminated: hp <= 0,
    }]
}

fn shop(names: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = names.iter().map(|s| s.to_string()).collect();
    v.sort();
    v
}

/// One OCR tick in the same order the live tracker runs it. `None` while the stage is unconfirmed.
fn tick(st: &mut ActiveTrackerState, stage: &str, t: i64, raw_hp: i64, gold: i64, shop: &[String]) -> Option<SelfHpTick> {
    if !confirm_stage_candidate(st, stage, t) {
        return None;
    }
    let stage_changed = st.last_stage.as_deref() != Some(stage);
    let mut lobby = self_row(raw_hp);
    let hp = apply_self_hp_tick(st, stage, stage_changed, t, Some(raw_hp), false, true, &mut lobby);
    let eff_gold = sanitize_self_gold(st, stage, t, Some(gold));
    track_shop_rolls(st, stage, stage_changed, t, Some(gold), eff_gold, shop, false, is_carousel_stage(stage));
    Some(hp)
}

fn in_round(stage: &str, entered_ms: i64, hp: i64, gold: i64, shop_now: &[String]) -> ActiveTrackerState {
    let mut st = ActiveTrackerState::default();
    st.self_short_name = "bear1".into();
    st.last_stage = Some(stage.into());
    st.stage_entered_at_ms = entered_ms;
    st.stage_start_hp = Some(hp);
    st.last_self_hp = Some(hp);
    st.last_self_gold = Some(gold);
    st.last_shop_tokens = shop_now.to_vec();
    st.stage_free_refresh_absorbed = true;
    st
}

#[test]
fn alt_tab_through_a_lost_round_settles_the_loss_on_that_round() {
    let a = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    let b = shop(&["braum", "jinx", "lux", "nami", "zed"]);
    // 3-2 at 60 HP; you Alt-Tab during combat and come back 70s later in 3-3 planning at 50 HP
    let mut st = in_round("3-2", 0, 60, 30, &a);
    let first = tick(&mut st, "3-3", 70_000, 50, 50, &b).expect("adjacent round after 70s is immediate");
    assert_eq!(first.self_hp, Some(60), "HP change waits for an independent re-read");
    assert!(tick(&mut st, "3-3", 71_000, 50, 50, &b).unwrap().retro.is_none());
    let settled = tick(&mut st, "3-3", 72_000, 50, 50, &b).unwrap();
    let retro = settled.retro.expect("loss belongs to 3-2");
    assert_eq!((retro.stage.as_str(), retro.result, retro.hp_delta), ("3-2", "LOSS", -10));
    assert_eq!(settled.hp_delta, Some(0), "3-3 itself has not lost anything");
    // The new round's shop and the +20g income are not rolls
    assert_eq!(st.stage_roll_count, 0);
    assert_eq!(st.last_self_gold, Some(50));
}

#[test]
fn alt_tab_skipping_rounds_rebases_without_blaming_one_round() {
    let a = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    let mut st = in_round("3-2", 0, 60, 30, &a);
    // Back after several rounds: 3-6 at 30 HP. A 4-round jump needs a confirmed re-read first.
    assert!(tick(&mut st, "3-6", 200_000, 30, 60, &a).is_none());
    assert!(tick(&mut st, "3-6", 200_250, 30, 60, &a).is_none());
    let t = tick(&mut st, "3-6", 201_600, 30, 60, &a).expect("confirmed after 1.5s");
    assert!(t.retro.is_none());
    tick(&mut st, "3-6", 202_600, 30, 60, &a);
    let t = tick(&mut st, "3-6", 203_000, 30, 60, &a).unwrap();
    assert_eq!(t.self_hp, Some(30));
    assert_eq!(t.hp_delta, Some(0), "HP lost while away is not put on 3-6");
    assert!(t.retro.is_none());
    assert_eq!(st.last_self_level, None);
}

#[test]
fn surrender_at_full_hp_never_adopts_an_unnamed_opponents_hp() {
    // You surrendered at 100 HP on 3-3: your row lost its digits. PlayerC's name failed OCR.
    let lobby = vec![
        "PlayerA#VN2".to_string(),
        "PlayerB#VN2".to_string(),
        "PlayerC#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    let mut prev = HashMap::new();
    for (n, hp) in [("PlayerA", 90), ("PlayerB", 80), ("PlayerC", 88), ("bear1", 100)] {
        prev.insert(n.to_string(), hp);
    }
    let lines = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("90", 0.95, 0.20, 0.014),
        line_h("PlayerB", 0.89, 0.30, 0.014),
        line_h("80", 0.95, 0.30, 0.014),
        line_h("88", 0.95, 0.40, 0.014),
    ];
    let (snaps, self_read, read) = extract_lobby_hp_reading(&lines, &lobby, "bear1", &prev, Some("3-3"));
    assert!(!self_read, "PlayerC's 88 is not your HP");
    assert_eq!(snaps.iter().find(|s| s.is_self).unwrap().hp, 100);
    assert!(!read.iter().any(|n| n == "bear1"));

    // Alive at 70 losing to 62 while PlayerC (88) is unnamed: your 62 is still yours
    prev.insert("bear1".to_string(), 70);
    let lines_alive = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("90", 0.95, 0.20, 0.014),
        line_h("PlayerB", 0.89, 0.30, 0.014),
        line_h("80", 0.95, 0.30, 0.014),
        line_h("88", 0.95, 0.40, 0.014),
        line_h("62", 0.95, 0.50, 0.014),
    ];
    let (snaps, self_read, _) = extract_lobby_hp_reading(&lines_alive, &lobby, "bear1", &prev, Some("3-3"));
    assert!(self_read);
    assert_eq!(snaps.iter().find(|s| s.is_self).unwrap().hp, 62);
}

fn lobby_state(self_hp: i64, reads: &[(&str, i64, i64)]) -> ActiveTrackerState {
    let mut st = ActiveTrackerState::default();
    st.self_short_name = "bear1".into();
    st.last_self_hp = Some(self_hp);
    st.stage_start_hp = Some(self_hp);
    for &(name, hp, ms) in reads {
        st.last_lobby_hp.insert(name.into(), hp);
        st.lobby_last_read_ms.insert(name.into(), ms);
    }
    st
}

#[test]
fn surrender_then_spectating_to_the_end_is_an_elimination_placed_at_surrender_time() {
    // Surrendered at 100 HP on 3-3 (last own read at 100s); the others kept being read until 400s
    let mut st = lobby_state(
        100,
        &[("bear1", 100, 100_000), ("PlayerA", 40, 400_000), ("PlayerB", 20, 380_000), ("PlayerC", 30, 390_000)],
    );
    st.last_alive_stage = Some("3-3".into());
    st.last_stage = Some("4-2".into());
    assert!(looks_eliminated_while_spectating(&st), "healthy last HP, but your row vanished");
    let (placement, _) = resolve_elimination(&st);
    // All three opponents were still alive when you surrendered
    assert_eq!(placement, Some(4));
}

#[test]
fn placement_counts_players_alive_when_you_died_not_at_the_end() {
    // You died at 50s and kept watching; B died after you (read until 120s), C before (30s)
    let mut st = lobby_state(
        8,
        &[("bear1", 8, 50_000), ("PlayerA", 60, 200_000), ("PlayerB", 10, 120_000), ("PlayerC", 5, 30_000)],
    );
    st.last_alive_stage = Some("4-1".into());
    st.last_stage = Some("4-5".into());
    let (placement, _) = resolve_elimination(&st);
    assert_eq!(placement, Some(3));
}

#[test]
fn carried_zero_hp_while_spectating_is_not_a_read() {
    let lobby = vec!["PlayerA#VN2".to_string(), "PlayerB#VN2".to_string(), "bear1#6969".to_string()];
    let mut prev = HashMap::new();
    prev.insert("bear1".to_string(), 0);
    prev.insert("PlayerA".to_string(), 50);
    let lines = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("50", 0.95, 0.20, 0.014),
        line_h("40", 0.95, 0.30, 0.014),
    ];
    let (snaps, _, read) = extract_lobby_hp_reading(&lines, &lobby, "bear1", &prev, Some("5-2"));
    assert_eq!(snaps.iter().find(|s| s.is_self).unwrap().hp, 0);
    assert!(read.iter().any(|n| n == "PlayerA"));
    assert!(!read.iter().any(|n| n == "bear1"), "your 0 HP was carried, not read");
}

#[test]
fn loss_hidden_by_an_info_panel_at_round_start_belongs_to_the_previous_round() {
    let a = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    let unread = |st: &mut ActiveTrackerState, stage: &str, t: i64| {
        let changed = st.last_stage.as_deref() != Some(stage);
        let r = apply_self_hp_tick(st, stage, changed, t, None, false, false, &mut []);
        st.last_stage = Some(stage.into());
        r
    };
    // 5-2 lost 43 -> 29, but a unit's panel covers the sidebar until 12s into 5-3
    let mut st = in_round("5-2", 0, 43, 5, &a);
    assert!(unread(&mut st, "5-3", 40_000).retro.is_none());
    assert!(tick(&mut st, "5-3", 52_000, 29, 5, &a).unwrap().retro.is_none(), "waits for a re-read");
    let retro = tick(&mut st, "5-3", 54_000, 29, 5, &a).unwrap().retro.expect("loss belongs to 5-2");
    assert_eq!((retro.stage.as_str(), retro.result, retro.hp_delta), ("5-2", "LOSS", -14));

    // HP already read this round: a drop 12s in is not blamed on the previous one
    let mut st = in_round("5-2", 0, 43, 5, &a);
    tick(&mut st, "5-3", 40_000, 43, 5, &a);
    st.last_stage = Some("5-3".into());
    tick(&mut st, "5-3", 52_000, 29, 5, &a);
    assert!(tick(&mut st, "5-3", 54_000, 29, 5, &a).unwrap().retro.is_none());
}
