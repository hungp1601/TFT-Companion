//! Sidebar OCR -> lobby HP snapshots (`extract_lobby_hp*`, `parse_ocr_hp_token`).

use std::collections::HashMap;

use crate::round_tracker::ocr::*;
use crate::round_tracker::tests::{line, line_h};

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
    let payload = crate::augment_scanner::capture_tft_board_ocr_with_mode(img.to_str(), Some("vi"), true);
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
fn parse_ocr_hp_token_recovers_digit_confusions_without_matching_words() {
    assert_eq!(parse_ocr_hp_token("100"), Some(100));
    assert_eq!(parse_ocr_hp_token("10O"), Some(100));
    assert_eq!(parse_ocr_hp_token("I00"), Some(100));
    assert_eq!(parse_ocr_hp_token("l00,"), Some(100));
    assert_eq!(parse_ocr_hp_token("OIL"), None);
    assert_eq!(parse_ocr_hp_token("1000"), None);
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

fn streamer_lobby() -> Vec<String> {
    ["Influencer#2411", "M0neSSy#tft", "DL Immortal God#126", "bear1#6969", "Tanior06#1401", "Louchtus#94543"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

/// Match sess_1796966322455, 5-7: Tanior06 (17) and Louchtus (0) are out, their rows have no HP
/// digits. Two streamer-mode rows ("Dango", "Pengu") are not in the roster. Their 99 and 58 were
/// paired top-to-bottom with the dead players, reviving Louchtus at 58 and lifting Tanior06 to 99.
#[test]
fn streamer_rows_are_not_given_to_players_whose_rows_went_blank() {
    let lines = vec![
        line_h("Dango", 0.86, 0.20, 0.014),
        line_h("99", 0.95, 0.20, 0.014),
        line_h("Influencer", 0.86, 0.28, 0.014),
        line_h("58", 0.95, 0.28, 0.014),
        line_h("Pengu", 0.86, 0.36, 0.014),
        line_h("58", 0.95, 0.36, 0.014),
        line_h("DL Immortal God", 0.86, 0.44, 0.014),
        line_h("30", 0.95, 0.44, 0.014),
        line_h("11", 0.935, 0.52, 0.028), // you
        line_h("M0neSSy", 0.86, 0.60, 0.014),
        line_h("0", 0.95, 0.60, 0.014),
        line_h("Tanior06", 0.86, 0.68, 0.014),
        line_h("Louchtus", 0.86, 0.76, 0.014),
    ];
    let prev: HashMap<String, i64> = [
        ("Influencer", 65),
        ("DL Immortal God", 30),
        ("bear1", 29),
        ("Tanior06", 17),
        ("M0neSSy", 14),
        ("Louchtus", 0),
    ]
    .iter()
    .map(|(n, hp)| (n.to_string(), *hp))
    .collect();

    let snaps = extract_lobby_hp_for_stage(&lines, &streamer_lobby(), "bear1", &prev, Some("5-7"));
    let hp = |n: &str| snaps.iter().find(|s| s.name == n).map(|s| s.hp);
    assert_eq!(hp("Tanior06"), Some(17));
    assert_eq!(hp("Louchtus"), Some(0));
    assert_eq!(hp("Influencer"), Some(58));
    assert_eq!(hp("bear1"), Some(11));
}

/// Same match, 4-4: Louchtus (22) and M0neSSy (40) were not read this frame, and the two leftover
/// numbers (streamer rows at 95 and 50) were handed to them: +73 and +10.
#[test]
fn leftover_numbers_never_raise_an_unread_players_hp() {
    let lines = vec![
        line_h("95", 0.95, 0.20, 0.014),
        line_h("11", 0.935, 0.28, 0.028), // you
        line_h("Influencer", 0.86, 0.36, 0.014),
        line_h("65", 0.95, 0.36, 0.014),
        line_h("DL Immortal God", 0.86, 0.44, 0.014),
        line_h("59", 0.95, 0.44, 0.014),
        line_h("50", 0.95, 0.52, 0.014),
        line_h("Tanior06", 0.86, 0.60, 0.014),
        line_h("17", 0.95, 0.60, 0.014),
    ];
    let prev: HashMap<String, i64> = [
        ("Influencer", 79),
        ("DL Immortal God", 59),
        ("bear1", 11),
        ("Tanior06", 45),
        ("M0neSSy", 40),
        ("Louchtus", 22),
    ]
    .iter()
    .map(|(n, hp)| (n.to_string(), *hp))
    .collect();

    let snaps = extract_lobby_hp_for_stage(&lines, &streamer_lobby(), "bear1", &prev, Some("4-4"));
    let hp = |n: &str| snaps.iter().find(|s| s.name == n).map(|s| s.hp);
    assert_eq!(hp("Louchtus"), Some(22));
    assert_eq!(hp("M0neSSy"), Some(40));
    assert_eq!(hp("Tanior06"), Some(17));
}

/// A name read next to a number far above the player's last HP (no augment heals that much) is a
/// neighbouring row's number, not theirs.
#[test]
fn named_read_cannot_jump_far_above_last_hp() {
    let lines = vec![
        line_h("Louchtus", 0.86, 0.20, 0.014),
        line_h("95", 0.95, 0.20, 0.014),
        line_h("40", 0.935, 0.40, 0.028), // you
    ];
    let prev: HashMap<String, i64> =
        [("Louchtus", 22), ("bear1", 40)].iter().map(|(n, hp)| (n.to_string(), *hp)).collect();
    let snaps = extract_lobby_hp_for_stage(&lines, &streamer_lobby(), "bear1", &prev, Some("4-4"));
    assert_eq!(snaps.iter().find(|s| s.name == "Louchtus").map(|s| s.hp), Some(22));
}
