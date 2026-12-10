use super::{line, line_h};
use crate::db::{LobbyHpSnapshot};
use crate::round_tracker::ocr::*;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::*;
use std::collections::HashMap;

#[test]
fn extract_lobby_hp_emits_self_when_lobby_empty() {
    let lines = vec![line("88", 0.92, 0.35)];
    let prev = HashMap::new();
    let snaps = extract_lobby_hp(&lines, &[], "bear1", &prev);
    assert_eq!(snaps.len(), 1);
    assert_eq!(snaps[0].name, "bear1");
    assert_eq!(snaps[0].hp, 88);
    assert!(snaps[0].is_self);
}

#[test]
fn extract_lobby_hp_does_not_spike_self_to_unmatched_top_player() {
    let lobby = vec!["PlayDuo#2003".to_string(), "Xannie#1210".to_string(), "bear1#6969".to_string()];
    // PlayDuo's name failed OCR so 94 is unmatched at top; bear1's real HP is 23 below.
    let lines = vec![
        line("94", 0.92, 0.20),
        line("Xannie", 0.82, 0.35),
        line("55", 0.92, 0.35),
        line("23", 0.92, 0.50),
    ];
    let mut prev = HashMap::new();
    prev.insert("PlayDuo".to_string(), 94);
    prev.insert("Xannie".to_string(), 55);
    prev.insert("bear1".to_string(), 33);

    let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &prev);
    let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
    assert_eq!(self_snap.hp, 23);
}

#[test]
fn extract_lobby_hp_uses_enlarged_self_font_and_ignores_damage_meter_and_level_badges() {
    let lobby = vec![
        "PlayerA#VN2".to_string(),
        "PlayerB#VN2".to_string(),
        "PlayerC#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    // PlayerA's name failed OCR so their 85 HP is unmatched and equals bear1's prev HP (85).
    // Meanwhile bear1 actually lost and dropped to 72 with TFT's enlarged bold font (h=0.028 vs 0.014).
    // Also include noise: Vietnam 18+ badge at y=0.08, Damage Meter "84" at x=0.80, and level badge "5" at x=0.985.
    let lines = vec![
        line_h("18", 0.89, 0.08, 0.025),
        line_h("84", 0.80, 0.35, 0.015),
        line_h("85", 0.95, 0.20, 0.014),
        line_h("5", 0.985, 0.21, 0.010),
        line_h("PlayerB", 0.89, 0.30, 0.014),
        line_h("80", 0.95, 0.30, 0.014),
        line_h("PlayerC", 0.89, 0.40, 0.014),
        line_h("76", 0.95, 0.40, 0.014),
        line_h("72", 0.935, 0.50, 0.028), // enlarged self HP
    ];
    let mut prev = HashMap::new();
    prev.insert("PlayerA".to_string(), 85);
    prev.insert("PlayerB".to_string(), 80);
    prev.insert("PlayerC".to_string(), 76);
    prev.insert("bear1".to_string(), 85);

    let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &prev);
    let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
    assert_eq!(self_snap.hp, 72);
}

#[test]
fn loss_persists_across_subsequent_ticks_in_same_stage() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("1-4".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);

    let snap = |hp: i64| {
        vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp,
            hp_delta: None,
            is_self: true,
            eliminated: hp <= 0,
        }]
    };

    // Tick 1: enter 2-1 planning at 100 HP (UNKNOWN until combat window, not prematurely WIN)
    let mut l1 = snap(100);
    let (d1, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
    st.last_stage = Some("2-1".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);
    assert_eq!(d1, Some(0));
    assert_eq!(r1, "UNKNOWN");
    assert!(retro1.is_none());

    // Tick 2: combat ends on 2-1, HP drops 100 -> 92
    let mut l2 = snap(92);
    let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 50_000, Some(92), &mut l2);
    st.last_self_hp = Some(92);
    st.last_lobby_hp.insert("bear1".into(), 92);
    assert_eq!(d2, Some(-8));
    assert_eq!(r2, "LOSS");
    assert_eq!(l2[0].hp_delta, Some(-8));

    // Tick 3: 1s later, still on 2-1 at 92 HP — MUST stay LOSS with delta -8 (NOT overwritten to WIN!)
    let mut l3 = snap(92);
    let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 51_000, Some(92), &mut l3);
    assert_eq!(d3, Some(-8));
    assert_eq!(r3, "LOSS");
    assert_eq!(l3[0].hp_delta, Some(-8));

    // Tick 4: transition to 2-2 at 92 HP — new baseline is 92, planning starts UNKNOWN
    let mut l4 = snap(92);
    let (d4, r4, retro4) = resolve_round_hp_and_result(&mut st, "2-2", true, 55_000, Some(92), &mut l4);
    st.last_stage = Some("2-2".into());
    assert_eq!(d4, Some(0));
    assert_eq!(r4, "UNKNOWN");
    assert!(retro4.is_none());

    // Tick 5: after planning + early combat (>= 42s into 2-2) with 0 HP lost -> WIN
    let mut l5 = snap(92);
    let (d5, r5, _) = resolve_round_hp_and_result(&mut st, "2-2", false, 98_000, Some(92), &mut l5);
    assert_eq!(d5, Some(0));
    assert_eq!(r5, "WIN");
}

fn self_row(hp: i64) -> Vec<LobbyHpSnapshot> {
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
fn ocr_tick(st: &mut ActiveTrackerState, stage: &str, t: i64, raw_hp: i64) -> SelfHpTick {
    let stage_changed = st.last_stage.as_deref() != Some(stage);
    let mut lobby = self_row(raw_hp);
    let tick = apply_self_hp_tick(st, stage, stage_changed, t, Some(raw_hp), false, true, &mut lobby);
    st.last_stage = Some(stage.to_string());
    tick
}

#[test]
fn late_damage_after_stage_rollover_retroactively_patches_prev_pvp_round() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-3".into());
    st.stage_start_hp = Some(92);
    st.last_self_hp = Some(92);
    st.stage_start_lobby_hp.insert("bear1".into(), 92);
    st.last_lobby_hp.insert("bear1".into(), 92);

    // Stage flips to 2-4 Carousel before HP OCR refreshes
    let t1 = ocr_tick(&mut st, "2-4", 100_000, 92);
    assert_eq!(t1.result, "CAROUSEL");
    assert!(t1.retro.is_none());

    // 1.5s into 2-4, HP OCR first sees 84 -> held to guard against 1-frame OCR glitches
    let t2 = ocr_tick(&mut st, "2-4", 101_500, 84);
    assert_eq!(t2.result, "CAROUSEL");
    assert_eq!(t2.self_hp, Some(92));
    assert_eq!(t2.hp_delta, Some(0));
    assert!(t2.retro.is_none());

    // 2.5s into 2-4 (only 1000ms later, still inside Swift's 1.2s cache) -> MUST STILL HOLD!
    let t2b = ocr_tick(&mut st, "2-4", 102_500, 84);
    assert_eq!(t2b.hp_delta, Some(0));
    assert!(t2b.retro.is_none(), "must not confirm within 1.2s Swift OCR cache window");

    // 3.0s into 2-4 (1500ms after first seeing 84, strictly past 1.2s cache) -> retroactively patches 2-3 to LOSS (-8)!
    let t3 = ocr_tick(&mut st, "2-4", 103_000, 84);
    assert_eq!(t3.result, "CAROUSEL");
    assert_eq!(t3.hp_delta, Some(0)); // 2-4 baseline advanced cleanly to 84
    let patch = t3.retro.expect("2-3 must be retroactively patched to LOSS after independent OCR confirmation");
    assert_eq!(patch.stage, "2-3");
    assert_eq!(patch.result, "LOSS");
    assert_eq!(patch.self_hp, 84);
    assert_eq!(patch.hp_delta, -8);
}

#[test]
fn single_frame_ocr_glitch_does_not_cause_false_loss_or_retro_patch() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-1".into());
    st.stage_start_hp = Some(80);
    st.last_self_hp = Some(80);
    st.stage_start_lobby_hp.insert("bear1".into(), 80);
    st.last_lobby_hp.insert("bear1".into(), 80);

    // Enter 2-2 at 80 HP
    ocr_tick(&mut st, "2-2", 50_000, 80);

    // 1-frame downward glitch to 72 at 51.5s, even returned from cache at 52.5s -> must NOT patch 2-1 or mark 2-2 LOSS
    let t2 = ocr_tick(&mut st, "2-2", 51_500, 72);
    assert_eq!(t2.hp_delta, Some(0));
    assert_eq!(t2.result, "UNKNOWN");
    assert!(t2.retro.is_none());

    let t2b = ocr_tick(&mut st, "2-2", 52_500, 72);
    assert_eq!(t2b.hp_delta, Some(0));
    assert_eq!(t2b.result, "UNKNOWN");
    assert!(t2b.retro.is_none());

    // Next fresh OCR tick recovers to 80 HP -> stays UNKNOWN during planning
    let t3 = ocr_tick(&mut st, "2-2", 53_000, 80);
    assert_eq!(t3.hp_delta, Some(0));
    assert_eq!(t3.result, "UNKNOWN");
    assert!(t3.retro.is_none());

    // 1-frame upward glitch to 95 during planning (even cached 1s later) -> must NOT raise baseline to 95
    ocr_tick(&mut st, "2-2", 60_000, 95);
    ocr_tick(&mut st, "2-2", 61_000, 95);
    // Next fresh tick back to 80 after 42s -> must STILL be WIN (0), NOT LOSS (-15)!
    let t5 = ocr_tick(&mut st, "2-2", 93_000, 80);
    assert_eq!(t5.hp_delta, Some(0));
    assert_eq!(t5.result, "WIN");
}

#[test]
fn lost_pve_round_damage_settles_on_the_pve_round_not_the_next_pvp_round() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-6".into());
    st.stage_start_hp = Some(60);
    st.last_self_hp = Some(60);

    ocr_tick(&mut st, "2-7", 40_000, 60);
    // Lost to the krugs: 60 -> 55 shows up ~3s into 3-1 (confirmed after 1.3s)
    let enter = ocr_tick(&mut st, "3-1", 80_000, 60);
    assert!(enter.retro.is_none());
    ocr_tick(&mut st, "3-1", 81_500, 55);
    let confirmed = ocr_tick(&mut st, "3-1", 83_000, 55);
    let patch = confirmed.retro.expect("2-7 must carry its own PvE damage");
    assert_eq!(patch.stage, "2-7");
    assert_eq!(patch.result, "PVE");
    assert_eq!(patch.hp_delta, -5);
    assert_eq!(confirmed.hp_delta, Some(0));
    assert_eq!(confirmed.result, "UNKNOWN");

    // 3-1 is then won without losing HP: WIN, not a leftover LOSS -5
    let late = ocr_tick(&mut st, "3-1", 80_000 + 60_000, 55);
    assert_eq!(late.hp_delta, Some(0));
    assert_eq!(late.result, "WIN");
}

#[test]
fn rounds_spectated_after_confirmed_death_are_eliminated_not_win() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("5-1".into());
    st.stage_start_hp = Some(6);
    st.last_self_hp = Some(6);
    st.stage_entered_at_ms = 0;

    // Die in 5-1 combat: 0 HP confirmed (>= 1.3s apart)
    ocr_tick(&mut st, "5-1", 40_000, 0);
    let death = ocr_tick(&mut st, "5-1", 41_500, 0);
    assert_eq!(death.self_hp, Some(0));
    assert_eq!(death.result, "LOSS");

    // Keep spectating: 5-2 and the PvE 5-7 are not yours to win
    ocr_tick(&mut st, "5-2", 50_000, 0);
    let spectated = ocr_tick(&mut st, "5-2", 50_000 + 60_000, 0);
    assert_eq!(spectated.result, "ELIMINATED");
    assert_eq!(spectated.hp_delta, Some(0));
    // An opponent's HP adopted as yours can never revive you
    let revived = ocr_tick(&mut st, "5-2", 50_000 + 61_000, 38);
    assert_eq!(revived.self_hp, Some(0));
    assert_eq!(revived.result, "ELIMINATED");
    assert_eq!(st.last_alive_stage.as_deref(), None);
}

#[test]
fn pre_combat_heal_augment_then_loss_still_records_loss() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("1-4".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);

    let mk = |hp: i64| {
        vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp,
            hp_delta: None,
            is_self: true,
            eliminated: false,
        }]
    };

    // Enter 2-1 at 100 HP
    let mut l1 = mk(100);
    resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
    st.last_stage = Some("2-1".into());

    // Pick Tiny Titans (+30 HP) during 2-1 planning -> confirmed after >= 1.3s independent OCR
    let mut l2 = mk(130);
    resolve_round_hp_and_result(&mut st, "2-1", false, 18_000, Some(130), &mut l2);
    st.last_self_hp = Some(130);
    let mut l2b = mk(130);
    let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 19_500, Some(130), &mut l2b);
    assert_eq!(d2, Some(0));
    assert_eq!(r2, "UNKNOWN");

    // Lose combat on 2-1 -> 122 HP (-8)
    let mut l3 = mk(122);
    let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 55_000, Some(122), &mut l3);
    assert_eq!(d3, Some(-8));
    assert_eq!(r3, "LOSS");
}

#[test]
fn enlarged_self_hp_works_with_two_players_and_ignores_left_augment_text() {
    let lobby = vec!["Enemy#VN2".to_string(), "bear1#6969".to_string()];
    // Unrelated augment card text at x=0.75 on same y as enlarged self HP (0.55) must not block self detection
    let lines = vec![
        line_h("Enemy", 0.90, 0.25, 0.012),
        line_h("44", 0.95, 0.25, 0.011),
        line_h("hoan chinh", 0.75, 0.55, 0.018),
        line_h("19", 0.935, 0.55, 0.020),
    ];
    let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &HashMap::new());
    let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
    assert_eq!(self_snap.hp, 19);
}

#[cfg(target_os = "macos")]
#[test]
fn real_screenshot_extracts_enlarged_self_hp_98() {
    let img = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../docs/images/overlay-augments.jpg");
    if !img.exists() {
        return;
    }
    let payload = augment_scanner::capture_tft_board_ocr_with_mode(img.to_str(), Some("vi"), true);
    assert!(payload.ok, "OCR failed: {:?}", payload.error);
    let lobby = vec![
        "Style Of Me#VN2".to_string(),
        "cheese n chill#VN2".to_string(),
        "Hi Im Thuận#VN2".to_string(),
        "Vinxi#VN2".to_string(),
        "Shigetora#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    let snaps = extract_lobby_hp(&payload.lines, &lobby, "bear1", &HashMap::new());
    let self_snap = snaps.iter().find(|s| s.is_self).expect("self_snap missing");
    assert_eq!(self_snap.hp, 98, "expected enlarged self HP 98 from overlay-augments.jpg");
}

#[test]
fn stage1_hp_rejects_100_to_7_and_100_to_10_ocr_truncation() {
    let lobby = vec!["AIM Studio#VN2".to_string(), "bear1#6969".to_string()];
    let mut prev = HashMap::new();
    prev.insert("AIM Studio".to_string(), 100);
    prev.insert("bear1".to_string(), 100);

    // Stage 1-2: OCR misreads enlarged self HP "100" as "7" (or "10")
    let lines_glitch7 = vec![
        line_h("AIM Studio", 0.87, 0.20, 0.014),
        line_h("100", 0.95, 0.20, 0.014),
        line_h("7", 0.935, 0.50, 0.028),
    ];
    let snaps = extract_lobby_hp_for_stage(&lines_glitch7, &lobby, "bear1", &prev, Some("1-2"));
    let self_snap = snaps.iter().find(|s| s.is_self).unwrap();
    assert_eq!(self_snap.hp, 100, "Stage 1-2 must reject 100 -> 7 glitch and preserve 100");

    let lines_glitch10 = vec![
        line_h("AIM Studio", 0.87, 0.20, 0.014),
        line_h("10", 0.95, 0.20, 0.014), // opponent also truncated 100 -> 10
        line_h("10", 0.935, 0.50, 0.028),
    ];
    let snaps2 = extract_lobby_hp_for_stage(&lines_glitch10, &lobby, "bear1", &prev, Some("1-4"));
    assert_eq!(snaps2.iter().find(|s| s.is_self).unwrap().hp, 100);
    assert_eq!(snaps2.iter().find(|s| s.name == "AIM Studio").unwrap().hp, 100);
}

#[test]
fn sanitize_self_hp_blocks_single_frame_39_to_9_glitch_and_confirms_real_heal() {
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(39);

    // Single-frame OCR truncation 39 -> 9 on Stage 5-1 must be held at 39
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 10_000, Some(9)), Some(39));
    // Even 1000ms later (inside Swift 1.2s cache), still held
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 11_000, Some(9)), Some(39));
    // Next fresh frame recovers to 39
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 12_500, Some(39)), Some(39));

    // Real heal (+30 Tiny Titans) confirmed after >= 1300ms
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 20_000, Some(69)), Some(39));
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 21_500, Some(69)), Some(69));
    st.last_self_hp = Some(69);

    // Even a small 1-frame drop (-12 HP) must wait >= 1300ms before being accepted
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 30_000, Some(57)), Some(69));
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 31_000, Some(57)), Some(69));
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 31_500, Some(57)), Some(57));
}

#[test]
fn parse_ocr_hp_token_recovers_digit_confusions_without_matching_words() {
    assert_eq!(parse_ocr_hp_token("100"), Some(100));
    assert_eq!(parse_ocr_hp_token("10O"), Some(100));
    assert_eq!(parse_ocr_hp_token("I00"), Some(100));
    assert_eq!(parse_ocr_hp_token("l00,"), Some(100));
    assert_eq!(parse_ocr_hp_token("OIL"), None);
    assert_eq!(parse_ocr_hp_token("1000"), None);
}

#[test]
fn ocr_pipeline_retroactive_loss_confirms_without_livelock() {
    // End-to-end test combining sanitize_self_hp + resolve_round_hp_and_result
    // to prove late damage after stage rollover confirms once (1300ms) instead of livelocking.
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-3".into());
    st.stage_start_hp = Some(92);
    st.last_self_hp = Some(92);
    st.stage_start_lobby_hp.insert("bear1".into(), 92);
    st.last_lobby_hp.insert("bear1".into(), 92);

    let mk = |hp: i64| {
        vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp,
            hp_delta: None,
            is_self: true,
            eliminated: hp <= 0,
        }]
    };

    // Tick 1: stage flips to 2-4 Carousel at 92 HP
    let hp1 = sanitize_self_hp(&mut st, "2-4", 100_000, Some(92));
    let mut l1 = mk(hp1.unwrap());
    let (_, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-4", true, 100_000, hp1, &mut l1);
    st.last_stage = Some("2-4".into());
    st.last_self_hp = hp1;
    assert_eq!(r1, "CAROUSEL");
    assert!(retro1.is_none());

    // Tick 2 (101.0s): OCR first sees 84 -> sanitize holds at 92
    let hp2 = sanitize_self_hp(&mut st, "2-4", 101_000, Some(84));
    assert_eq!(hp2, Some(92));
    let mut l2 = mk(hp2.unwrap());
    let (_, _, retro2) = resolve_round_hp_and_result(&mut st, "2-4", false, 101_000, hp2, &mut l2);
    st.last_self_hp = hp2;
    assert!(retro2.is_none());

    // Tick 3 (102.0s, <1300ms): still held at 92 (protects against 1.2s Swift cache glitch)
    let hp3 = sanitize_self_hp(&mut st, "2-4", 102_000, Some(84));
    assert_eq!(hp3, Some(92));
    let mut l3 = mk(hp3.unwrap());
    let (_, _, retro3) = resolve_round_hp_and_result(&mut st, "2-4", false, 102_000, hp3, &mut l3);
    st.last_self_hp = hp3;
    assert!(retro3.is_none());

    // Tick 4 (102.5s, >=1300ms): sanitize confirms 84 -> immediately patches 2-3 to LOSS (-8)
    let hp4 = sanitize_self_hp(&mut st, "2-4", 102_500, Some(84));
    assert_eq!(hp4, Some(84));
    let mut l4 = mk(hp4.unwrap());
    let (d4, r4, retro4) = resolve_round_hp_and_result(&mut st, "2-4", false, 102_500, hp4, &mut l4);
    st.last_self_hp = hp4;
    assert_eq!(r4, "CAROUSEL");
    assert_eq!(d4, Some(0));
    let patch = retro4.expect("2-3 must be retroactively patched immediately once sanitize_self_hp confirms");
    assert_eq!(patch.stage, "2-3");
    assert_eq!(patch.self_hp, 84);
    assert_eq!(patch.hp_delta, -8);
    assert_eq!(st.last_self_hp, Some(84));
    assert_eq!(st.stage_start_hp, Some(84));
}

#[test]
fn opponent_hp_allows_missed_round_drop_and_elimination_while_blocking_truncation() {
    let lobby = vec![
        "MissedGuy#VN2".to_string(),
        "ElimGuy#VN2".to_string(),
        "FullHpGuy#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    let mut prev = HashMap::new();
    prev.insert("MissedGuy".into(), 80);
    prev.insert("ElimGuy".into(), 75);
    prev.insert("FullHpGuy".into(), 100);
    prev.insert("bear1".into(), 60);

    let lines = vec![
        line_h("MissedGuy", 0.87, 0.20, 0.014),
        line_h("25", 0.95, 0.20, 0.014), // real multi-round drop 80 -> 25
        line_h("ElimGuy", 0.87, 0.30, 0.014),
        line_h("0", 0.95, 0.30, 0.014), // eliminated 75 -> 0
        line_h("FullHpGuy", 0.87, 0.40, 0.014),
        line_h("10", 0.95, 0.40, 0.014), // OCR truncation 100 -> 10
        line_h("60", 0.935, 0.50, 0.028),
    ];
    let snaps = extract_lobby_hp_for_stage(&lines, &lobby, "bear1", &prev, Some("4-2"));
    assert_eq!(snaps.iter().find(|s| s.name == "MissedGuy").unwrap().hp, 25);
    assert_eq!(snaps.iter().find(|s| s.name == "ElimGuy").unwrap().hp, 0);
    assert!(snaps.iter().find(|s| s.name == "ElimGuy").unwrap().eliminated);
    assert_eq!(snaps.iter().find(|s| s.name == "FullHpGuy").unwrap().hp, 100);
}

#[test]
fn hp_stale_pending_jump_and_extended_retro_window_and_midgame_rebase() {
    // 1. Stale pending_hp_jump (>5s old) must NOT confirm a new 1-frame glitch after occlusion
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(80);
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 10_000, Some(65)), Some(80));
    // Sidebar occluded for 6s
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 16_000, None), None);
    // 1-frame glitch on return must restart timer instead of confirming immediately
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 16_500, Some(65)), Some(80));

    // 2. Late combat damage confirmed at 6.5s into next stage (within 8s retro window) still patches prev stage
    let mut st2 = ActiveTrackerState::default();
    st2.last_stage = Some("3-1".into());
    st2.stage_start_hp = Some(70);
    st2.last_self_hp = Some(70);
    let mk = |hp: i64| {
        vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp,
            hp_delta: None,
            is_self: true,
            eliminated: hp <= 0,
        }]
    };
    let mut l1 = mk(70);
    resolve_round_hp_and_result(&mut st2, "3-2", true, 100_000, Some(70), &mut l1);
    st2.last_stage = Some("3-2".into());
    let mut l2 = mk(58);
    let (d2, _, retro2) = resolve_round_hp_and_result(&mut st2, "3-2", false, 106_500, Some(58), &mut l2);
    assert_eq!(d2, Some(0));
    let patch = retro2.expect("6.5s late damage must still patch 3-1");
    assert_eq!(patch.stage, "3-1");
    assert_eq!(patch.hp_delta, -12);

    // 3. Mid-game bad initial HP read (10 -> confirmed 85) rebases stage_start_hp cleanly
    let mut st3 = ActiveTrackerState::default();
    let mut m1 = mk(10);
    resolve_round_hp_and_result(&mut st3, "4-1", true, 200_000, Some(10), &mut m1);
    let mut m2 = mk(85);
    let (dm, _, _) = resolve_round_hp_and_result(&mut st3, "4-1", false, 202_000, Some(85), &mut m2);
    assert_eq!(dm, Some(0));
    assert_eq!(st3.stage_start_hp, Some(85));
}

#[test]
fn sanitize_self_hp_rejects_late_game_phantom_rise_after_elimination() {
    // Real 5-2 trace: self at 8 HP dies, sidebar row loses its digits and OCR adopts "38".
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(8);
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 10_000, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 11_500, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 15_000, Some(38)), Some(8));
    // An interleaved genuine reading resets the wait
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 16_000, Some(8)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 17_000, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 30_000, Some(38)), Some(8));
    // From <= 15 HP it is never accepted, however long it stays (you are dead)
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 37_500, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-3", 90_000, Some(38)), Some(8));

    // From a higher HP, a rise held >= 20s is accepted (escape hatch for a bad earlier low read)
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(30);
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 10_000, Some(70)), Some(30));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 25_000, Some(70)), Some(30));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 30_500, Some(70)), Some(70));

    // Augment rounds (3-2 / 4-2) still accept real heals after the normal 1.3s confirmation
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(40);
    assert_eq!(sanitize_self_hp(&mut st, "4-2", 1_000, Some(70)), Some(40));
    assert_eq!(sanitize_self_hp(&mut st, "4-2", 2_500, Some(70)), Some(70));
}

fn eliminated_state(last_self_hp: Option<i64>) -> ActiveTrackerState {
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

#[test]
fn resolve_elimination_stamps_death_round_and_placement() {
    let st = eliminated_state(Some(8));
    let (placement, patch) = resolve_elimination(&st);
    // 2 opponents still alive -> placed 3rd
    assert_eq!(placement, Some(3));
    let patch = patch.expect("death round patched");
    assert_eq!(patch.stage, "5-2");
    assert_eq!(patch.self_hp, 0);
    assert_eq!(patch.hp_delta, -8);
    let me = patch.lobby_hp.iter().find(|e| e.is_self).unwrap();
    assert_eq!(me.hp, 0);
    assert!(me.eliminated);
    assert_eq!(patch.lobby_hp.last().unwrap().hp, 0);
}

#[test]
fn resolve_elimination_keeps_already_recorded_death_round() {
    // 0 HP was confirmed while spectating: the round you died on is already right
    let st = eliminated_state(Some(0));
    let (placement, patch) = resolve_elimination(&st);
    assert_eq!(placement, Some(3));
    assert!(patch.is_none());
}

#[test]
fn resolve_elimination_targets_last_round_self_hp_was_seen_while_spectating() {
    // Died on 5-2, spectated 5-3..5-5 with HP held at 8, then left
    let mut st = eliminated_state(Some(8));
    st.last_alive_stage = Some("5-2".to_string());
    st.last_stage = Some("5-5".to_string());
    st.stage_start_hp = Some(8);
    let (_, patch) = resolve_elimination(&st);
    let patch = patch.unwrap();
    assert_eq!(patch.stage, "5-2");
    assert_eq!(patch.self_hp, 0);
    assert_eq!(patch.hp_delta, -8);
    // End-of-session lobby belongs to 5-5: the 5-2 row keeps its own snapshot
    assert!(patch.lobby_hp.is_empty());
}

#[test]
fn looks_eliminated_while_spectating_needs_gap_and_low_hp() {
    let mut st = ActiveTrackerState::default();
    st.last_alive_stage = Some("5-2".to_string());
    st.last_stage = Some("5-5".to_string());
    st.last_self_hp = Some(8);
    assert!(looks_eliminated_while_spectating(&st));
    // Only 2 rounds without your HP: could be OCR noise
    st.last_stage = Some("5-4".to_string());
    assert!(!looks_eliminated_while_spectating(&st));
    // Healthy HP: OCR trouble, not death
    st.last_stage = Some("5-6".to_string());
    st.last_self_hp = Some(70);
    assert!(!looks_eliminated_while_spectating(&st));
}

#[test]
fn db_marks_spectated_rounds_eliminated() {
    use crate::db;
    let conn = db::init_database(":memory:").expect("init in-memory db");
    db::upsert_round_session(&conn, "s", "bear1#6969", 1, &[]).unwrap();
    for (i, stage) in ["5-1", "5-2", "5-3"].iter().enumerate() {
        db::upsert_match_round(&conn, "s", stage, "WIN", "", Some(8), Some(0), None, None, "", 0, false, &[], 10 + i as i64)
            .unwrap();
    }
    let mut stages = db::list_round_stages(&conn, "s").unwrap();
    stages.sort();
    assert_eq!(stages, vec!["5-1", "5-2", "5-3"]);
    db::mark_rounds_eliminated(&conn, "s", &["5-3".to_string()]).unwrap();
    db::patch_round_outcome(&conn, "s", "5-2", "LOSS", Some(0), Some(-8), &[]).unwrap();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let get = |st: &str| sess.rounds.iter().find(|r| r.stage == st).unwrap();
    assert_eq!(get("5-1").result, "WIN");
    assert_eq!((get("5-2").result.as_str(), get("5-2").self_hp), ("LOSS", Some(0)));
    assert_eq!((get("5-3").result.as_str(), get("5-3").self_hp), ("ELIMINATED", Some(0)));
}

#[test]
fn stale_self_hp_carried_from_last_frame_does_not_keep_you_alive() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("5-1".into());
    st.stage_start_hp = Some(8);
    st.last_self_hp = Some(8);
    st.last_alive_stage = Some("5-1".into());

    // 5-2: your row has no HP digits anymore; the snapshot only carries last frame's 8
    let mut lobby = self_row(8);
    apply_self_hp_tick(&mut st, "5-2", true, 50_000, Some(8), false, false, &mut lobby);
    st.last_stage = Some("5-2".into());
    assert_eq!(st.last_alive_stage.as_deref(), Some("5-1"));

    // A frame that really reads your HP does advance it
    let mut lobby = self_row(8);
    apply_self_hp_tick(&mut st, "5-2", false, 51_000, Some(8), false, true, &mut lobby);
    assert_eq!(st.last_alive_stage.as_deref(), Some("5-2"));
}

#[test]
fn low_hp_self_never_adopts_a_lower_unnamed_opponent_hp() {
    // You (8 HP) are dead: your row lost its digits. PlayerC's name failed OCR, leaving 5 unmatched.
    let lobby = vec![
        "PlayerA#VN2".to_string(),
        "PlayerB#VN2".to_string(),
        "PlayerC#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    let lines = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("40", 0.95, 0.20, 0.014),
        line_h("PlayerB", 0.89, 0.30, 0.014),
        line_h("30", 0.95, 0.30, 0.014),
        line_h("5", 0.95, 0.40, 0.014),
    ];
    let mut prev = HashMap::new();
    prev.insert("PlayerA".to_string(), 40);
    prev.insert("PlayerB".to_string(), 30);
    prev.insert("PlayerC".to_string(), 5);
    prev.insert("bear1".to_string(), 8);

    let (snaps, self_read, _) = extract_lobby_hp_reading(&lines, &lobby, "bear1", &prev, Some("5-2"));
    assert!(!self_read, "PlayerC's 5 must not be read as your HP");
    let me = snaps.iter().find(|s| s.is_self).unwrap();
    assert_eq!(me.hp, 8);

    // Same layout while alive at 13 HP: the unchanged leftover reading is still yours
    prev.insert("bear1".to_string(), 13);
    let lines_alive = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("40", 0.95, 0.20, 0.014),
        line_h("PlayerB", 0.89, 0.30, 0.014),
        line_h("30", 0.95, 0.30, 0.014),
        line_h("13", 0.95, 0.40, 0.014),
    ];
    let (_, self_read_same, _) = extract_lobby_hp_reading(&lines_alive, &lobby, "bear1", &prev, Some("5-2"));
    assert!(self_read_same, "an unchanged reading is still yours");
}

#[test]
fn placement_ignores_opponents_whose_rows_stopped_being_read() {
    // Phú Búa died last round: the row lost its HP digits, the last read value (12) went stale
    let mut st = eliminated_state(Some(8));
    st.last_lobby_hp.insert("Phú Búa".to_string(), 12);
    for (name, ms) in [("AIM Studio", 100_000), ("Phú Búa", 60_000), ("bear1", 99_000), ("Liesel", 30_000), ("TVC1", 20_000)] {
        st.lobby_last_read_ms.insert(name.to_string(), ms);
    }
    let (placement, _) = resolve_elimination(&st);
    // Only AIM Studio is still standing -> you placed 2nd, not 3rd
    assert_eq!(placement, Some(2));
}

#[test]
fn every_opponent_out_means_you_won_not_eliminated() {
    let mut st = eliminated_state(Some(8));
    st.last_alive_stage = Some("5-2".to_string());
    st.last_stage = Some("5-5".to_string());
    // Your row is still read at the end; every opponent row went unread long before
    for (name, ms) in [("AIM Studio", 40_000), ("Phú Búa", 30_000), ("bear1", 100_000), ("Liesel", 20_000), ("TVC1", 10_000)] {
        st.lobby_last_read_ms.insert(name.to_string(), ms);
    }
    assert!(!looks_eliminated_while_spectating(&st));
    assert_eq!(compute_placement(&st), Some(1));
}

#[test]
fn db_never_marks_a_round_with_real_hp_loss_as_spectated() {
    use crate::db;
    let conn = db::init_database(":memory:").expect("init in-memory db");
    db::upsert_round_session(&conn, "s", "bear1#6969", 1, &[]).unwrap();
    db::upsert_match_round(&conn, "s", "5-3", "LOSS", "", Some(20), Some(-9), None, None, "", 0, false, &[], 10).unwrap();
    db::upsert_match_round(&conn, "s", "5-4", "WIN", "", Some(20), Some(0), None, None, "", 0, false, &[], 11).unwrap();
    db::mark_rounds_eliminated(&conn, "s", &["5-3".to_string(), "5-4".to_string()]).unwrap();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let get = |st: &str| sess.rounds.iter().find(|r| r.stage == st).unwrap();
    assert_eq!((get("5-3").result.as_str(), get("5-3").self_hp), ("LOSS", Some(20)));
    assert_eq!(get("5-4").result, "ELIMINATED");
}
