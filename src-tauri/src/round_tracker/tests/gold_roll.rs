use super::{line, line_h, mock_slot};
use crate::db::{LobbyHpSnapshot, RoundAugmentChoice};
use crate::round_tracker::augment::*;
use crate::round_tracker::ocr::*;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::*;
use std::collections::HashMap;

#[test]
fn detect_real_roll_rejects_ocr_jitter_and_oscillation() {
    let shop_a: Vec<String> = ["ahri", "garen", "kaisa", "leesin", "yasuo"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    // 1-char OCR jitter on 2 slots must NOT count as a roll
    let jitter: Vec<String> = ["ahri", "garen", "kalsa", "ieesin", "yasuo"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    assert!(!detect_real_roll(&jitter, &shop_a, &[], gold_dropped(Some(40), Some(40)), 5000, 0, false));

    // Real 5-slot refresh with gold drop counts as a roll
    let shop_b: Vec<String> = ["akali", "caitlyn", "ezreal", "lux", "vi"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    assert!(detect_real_roll(&shop_b, &shop_a, &[], gold_dropped(Some(38), Some(40)), 5000, 0, false));

    // Oscillating back to shop_a (A -> B -> A flicker) must be rejected
    assert!(!detect_real_roll(&shop_a, &shop_b, &shop_a, gold_dropped(Some(38), Some(38)), 6500, 5000, false));
}

#[test]
fn sanitize_self_gold_blocks_single_frame_92g_coin_glue_spike() {
    let mut st = ActiveTrackerState::default();
    st.last_self_gold = Some(2);

    // Single-frame coin icon glued onto "2" -> "92" on Stage 1-4 must NOT spike to 92g
    assert_eq!(sanitize_self_gold(&mut st, "1-4", 10_000, Some(92)), Some(2));
    // Next frame reads normal 4g -> accepted immediately
    assert_eq!(sanitize_self_gold(&mut st, "1-4", 11_000, Some(4)), Some(4));

    // Real big cashout (+50g) sustained >= 600ms IS accepted
    st.last_self_gold = Some(15);
    assert_eq!(sanitize_self_gold(&mut st, "4-2", 30_000, Some(65)), Some(15));
    assert_eq!(sanitize_self_gold(&mut st, "4-2", 30_800, Some(65)), Some(65));
}

#[test]
fn extract_gold_ignores_floating_combat_numbers_above_bench() {
    // Floating combat damage "92" at y=0.77 must be ignored; real gold "4" at y=0.825 wins
    let lines = vec![
        line("92", 0.47, 0.77),
        line("• 4", 0.436, 0.825),
    ];
    assert_eq!(extract_gold(&lines), Some(4));
}

#[test]
fn gold_parses_coin_letter_prefix_and_guards_downward_truncation() {
    assert_eq!(extract_gold(&[line("O 39", 0.45, 0.825)]), Some(39));
    assert_eq!(extract_gold(&[line("G 310", 0.45, 0.825)]), Some(310));
    assert_eq!(extract_gold(&[line("Lv 4", 0.45, 0.825)]), None);
    assert_eq!(extract_gold(&[line("Gold 10", 0.45, 0.825)]), None);

    let mut st = ActiveTrackerState::default();
    st.last_self_gold = Some(52);
    // Single-frame OCR truncation 52 -> 5 must be held at 52
    assert_eq!(sanitize_self_gold(&mut st, "3-5", 10_000, Some(5)), Some(52));
    // Next frame recovers to 52 immediately without being treated as a spike
    assert_eq!(sanitize_self_gold(&mut st, "3-5", 10_500, Some(52)), Some(52));
    // Real fast spend 52 -> 18 sustained >= 600ms is accepted
    assert_eq!(sanitize_self_gold(&mut st, "3-5", 20_000, Some(18)), Some(52));
    assert_eq!(sanitize_self_gold(&mut st, "3-5", 20_700, Some(18)), Some(18));
}

#[test]
fn detect_real_roll_handles_duplicate_shop_on_paid_roll() {
    let prev_shop = vec!["ahri".into(), "garen".into(), "lux".into(), "shen".into(), "vayne".into()];
    // After paid roll (-2g), shop has duplicate pairs leaving 2 unique tokens after dedup
    let dup_shop = vec!["jinx".into(), "vi".into()];
    assert!(detect_real_roll(&dup_shop, &prev_shop, &[], gold_dropped(Some(48), Some(50)), 20_000, 10_000, false));
    // Without gold drop, 2 tokens must still be rejected to prevent partial-OCR false rolls
    assert!(!detect_real_roll(&dup_shop, &prev_shop, &[], gold_dropped(Some(50), Some(50)), 20_000, 10_000, false));
}

#[test]
fn review_fixes_hp_gold_roll_and_augment_edge_cases() {
    // 1. HP: Stage 2+ enlarged self HP does not deadlock after >45 HP Alt-Tab drop
    let lobby = vec!["Enemy#VN2".to_string(), "bear1#6969".to_string()];
    let mut prev = HashMap::new();
    prev.insert("Enemy".to_string(), 80);
    prev.insert("bear1".to_string(), 90);
    let lines = vec![
        line_h("Enemy", 0.87, 0.20, 0.014),
        line_h("75", 0.95, 0.20, 0.014),
        line_h("35", 0.935, 0.50, 0.028), // lost 55 HP during Alt-Tab
    ];
    let snaps = extract_lobby_hp_for_stage(&lines, &lobby, "bear1", &prev, Some("4-2"));
    assert_eq!(snaps.iter().find(|s| s.is_self).unwrap().hp, 35);

    // 2. HP: Late healing augment at 30s on 3-2 (40s planning) still updates baseline
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("3-1".into());
    st.last_self_hp = Some(60);
    let mut l1 = vec![LobbyHpSnapshot { name: "bear1".into(), hp: 60, hp_delta: None, is_self: true, eliminated: false }];
    resolve_round_hp_and_result(&mut st, "3-2", true, 100_000, Some(60), &mut l1);
    let mut l2 = vec![LobbyHpSnapshot { name: "bear1".into(), hp: 90, hp_delta: None, is_self: true, eliminated: false }];
    let (d_heal, r_heal, _) = resolve_round_hp_and_result(&mut st, "3-2", false, 130_000, Some(90), &mut l2);
    assert_eq!(d_heal, Some(0));
    assert_eq!(r_heal, "UNKNOWN");
    let mut l3 = vec![LobbyHpSnapshot { name: "bear1".into(), hp: 80, hp_delta: None, is_self: true, eliminated: false }];
    let (d_loss, r_loss, _) = resolve_round_hp_and_result(&mut st, "3-2", false, 155_000, Some(80), &mut l3);
    assert_eq!(d_loss, Some(-10));
    assert_eq!(r_loss, "LOSS");

    // 3. Gold: Glued coin letter prefix + continuous roll-down (>25g drop) confirms without livelock
    assert_eq!(extract_gold(&[line("O39", 0.45, 0.825)]), Some(39));
    assert_eq!(extract_gold(&[line("G5", 0.45, 0.825)]), Some(5));
    let mut gst = ActiveTrackerState::default();
    gst.last_self_gold = Some(50);
    assert_eq!(sanitize_self_gold(&mut gst, "4-2", 10_000, Some(22)), Some(50));
    assert_eq!(sanitize_self_gold(&mut gst, "4-2", 10_300, Some(16)), Some(50));
    assert_eq!(sanitize_self_gold(&mut gst, "4-2", 10_650, Some(10)), Some(10));

    // 4. Roll: Stage-start free shop refresh suppressed within 2.5s unless gold dropped
    assert!(is_stage_start_free_refresh(1_000, gold_dropped(Some(55), Some(50))));
    assert!(!is_stage_start_free_refresh(1_000, gold_dropped(Some(48), Some(50))));
    assert!(!is_stage_start_free_refresh(3_000, gold_dropped(Some(50), Some(50))));

    // 5. Augment: Unmatched OCR noise slot does not create phantom reroll
    let mut choice = RoundAugmentChoice::default();
    let mut bad_slot = mock_slot(1, "Unused", "Garbled ###", "Unknown", "?", 0.50);
    bad_slot.matched_api_name = None;
    let wave = vec![
        mock_slot(0, "AugLeft", "Trái", "Gold", "A", 0.27),
        bad_slot,
        mock_slot(2, "AugRight", "Phải", "Gold", "B", 0.73),
    ];
    merge_augment_offer_slots(&mut choice, &wave);
    assert_eq!(choice.offered.len(), 2);
    assert!(choice.offered.iter().all(|o| !o.rerolled));

    // 6. Augment: Cursor click on top half of card works when anchor_y is bottom badge (0.72)
    let anchors = vec![AugmentSlotAnchor {
        slot_index: 1,
        anchor_x: 0.50,
        anchor_y: 0.72,
        api_name: "AugMid".into(),
        name_vi: "Giữa".into(),
        name_en: "AugMid".into(),
        name_ko: "AugMid".into(),
    }];
    let top_click = infer_picked_augment_from_cursor(&anchors, (960, 360), (0, 0, 1920, 1080));
    assert_eq!(top_click.map(|a| a.api_name.as_str()), Some("AugMid"));

    // 7. Augment: Provisional mid-game offer migrates from fallback "2-1" to first confirmed "3-2"
    let mut ast = ActiveTrackerState::default();
    ast.active_augment_round = Some(PendingAugmentRound {
        stage: "2-1".into(),
        stage_provisional: true,
        opened_at_ms: 10_000,
        suspended_by_focus_loss: false,
        choice,
        last_anchors: vec![],
    });
    let mig = try_migrate_pending_augment(&mut ast, None, "3-2", 12_000);
    assert!(mig.is_some());
    assert_eq!(mig.unwrap().0, "2-1");
    assert_eq!(ast.active_augment_round.as_ref().unwrap().stage, "3-2");
}

#[test]
fn review_fixes_v2_augment_roll_gold_hp_bugs() {
    // 1. Augment: Reopening modal after "View Board" preserves reroll history and the pick
    let mut st = ActiveTrackerState::default();
    let mut prior = RoundAugmentChoice::default();
    let w1 = vec![
        mock_slot(0, "AugA", "Lõi A", "Gold", "A", 0.27),
        mock_slot(1, "AugB", "Lõi B", "Gold", "S", 0.50),
        mock_slot(2, "AugC", "Lõi C", "Gold", "B", 0.73),
    ];
    merge_augment_offer_slots(&mut prior, &w1);
    let w2 = vec![mock_slot(0, "AugA2", "Lõi A2", "Gold", "S", 0.27)];
    merge_augment_offer_slots(&mut prior, &w2);
    prior.picked_api_name = Some("AugB".into());
    prior.picked_source = Some("click".into());
    st.last_finalized_augment = Some(("2-1".into(), prior));

    let reopened = restore_or_init_pending_augment(&mut st, "2-1", false, 50_000);
    assert_eq!(reopened.choice.offered.len(), 4, "reroll history must survive View Board toggle");
    assert_eq!(reopened.choice.picked_api_name.as_deref(), Some("AugB"), "clicked pick survives reopen");

    // 2. Augment: Per-slot anchor update ignores unmatched OCR noise and preserves dropped cards
    let mut anchors = Vec::new();
    update_augment_slot_anchors(&mut anchors, &w1);
    assert_eq!(anchors.len(), 3);
    let mut bad_mid = mock_slot(1, "Noise", "###", "Unknown", "?", 0.50);
    bad_mid.matched_api_name = None;
    let partial = vec![
        mock_slot(0, "AugA2", "Lõi A2", "Gold", "S", 0.27),
        bad_mid,
    ];
    update_augment_slot_anchors(&mut anchors, &partial);
    assert_eq!(anchors.len(), 3, "dropped slot 2 and noisy slot 1 must not wipe valid anchors");
    assert_eq!(anchors.iter().find(|a| a.slot_index == 0).unwrap().api_name, "AugA2");
    assert_eq!(anchors.iter().find(|a| a.slot_index == 1).unwrap().api_name, "AugB");
    assert_eq!(anchors.iter().find(|a| a.slot_index == 2).unwrap().api_name, "AugC");

    // 3. Roll: Paid roll with duplicate shop returning 1 token from prev_shop_tokens is NOT blocked as oscillation
    let shop_a = vec!["ahri".into(), "garen".into(), "lux".into(), "shen".into(), "vayne".into()];
    let shop_b = vec!["akali".into(), "caitlyn".into(), "ezreal".into(), "jinx".into(), "vi".into()];
    let shop_c_dup = vec!["ahri".into(), "zed".into()]; // 1 token overlaps shop_a, 2 new vs shop_b
    assert!(detect_real_roll(&shop_c_dup, &shop_b, &shop_a, gold_dropped(Some(46), Some(48)), 20_000, 10_000, false));

    // 4. Gold: Coin-prefixed 16:10 gold beats closer bare streak number
    let gold_lines = vec![
        line("• 42", 0.436, 0.822),
        line("5", 0.485, 0.822), // bare streak counter closer to 0.47
    ];
    assert_eq!(extract_gold(&gold_lines), Some(42));

    // 5. HP: Opponent single-digit truncation (<90 HP, e.g. 75 -> 7) is blocked, while 22 -> 2 is allowed
    let lobby = vec!["OppA#VN2".to_string(), "OppB#VN2".to_string(), "bear1#6969".to_string()];
    let mut prev = HashMap::new();
    prev.insert("OppA".into(), 75);
    prev.insert("OppB".into(), 22);
    prev.insert("bear1".into(), 60);
    let hp_lines = vec![
        line_h("OppA", 0.87, 0.20, 0.014),
        line_h("7", 0.95, 0.20, 0.014), // 75 -> 7 OCR truncation
        line_h("OppB", 0.87, 0.30, 0.014),
        line_h("2", 0.95, 0.30, 0.014), // real -20 HP loss 22 -> 2
        line_h("60", 0.935, 0.50, 0.028),
    ];
    // Also test case-mismatched self_short ("Bear1" vs "bear1#6969")
    let snaps = extract_lobby_hp_for_stage(&hp_lines, &lobby, "Bear1", &prev, Some("4-5"));
    assert_eq!(snaps.iter().find(|s| s.name == "OppA").unwrap().hp, 75);
    assert_eq!(snaps.iter().find(|s| s.name == "OppB").unwrap().hp, 2);
    assert_eq!(snaps.iter().find(|s| s.is_self).unwrap().hp, 60);
}

#[test]
fn gold_merged_with_streak_and_shop_16_10_y_band() {
    // Merged "Gold Streak" on a single OCR line ("42 3") must return gold (42), not streak (3)
    assert_eq!(extract_gold(&[line("42 3", 0.45, 0.825)]), Some(42));
    // Low-confidence OCR noise must be ignored
    let mut low_conf = line("99", 0.47, 0.825);
    low_conf.confidence = 0.25;
    assert_eq!(extract_gold(&[low_conf]), None);

    // 16:10/windowed shop champion names at y=0.944 are captured while trait rows above (y=0.915) are excluded
    let shop_lines = vec![
        line("Invoker", 0.25, 0.915),
        line("1 Ahri", 0.28, 0.944),
        line("2 Garen", 0.42, 0.944),
        line("3 Lux", 0.56, 0.944),
    ];
    assert_eq!(extract_shop_tokens(&shop_lines), vec!["ahri", "garen", "lux"]);
}

fn shop(names: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = names.iter().map(|s| s.to_string()).collect();
    v.sort();
    v
}

#[test]
fn shop_refresh_under_augment_modal_is_not_counted_as_a_roll() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("3-1".into());
    st.last_self_gold = Some(40);
    let old = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    let fresh = shop(&["braum", "jinx", "lux", "nami", "zed"]);
    let rolled = shop(&["darius", "ekko", "katarina", "poppy", "vi"]);

    // 3-2 starts before the scanner flags the augment modal: baseline is the old shop
    st.stage_entered_at_ms = 100_000;
    track_shop_rolls(&mut st, "3-2", true, 100_000, Some(40), Some(40), &old, false, false);
    // Modal covers the shop for 20s while the round-start refresh happens underneath
    for t in [101_000, 110_000, 120_000] {
        track_shop_rolls(&mut st, "3-2", false, t, Some(40), Some(40), &[], true, false);
    }
    // Modal closed: the refreshed shop is re-learned, not counted
    track_shop_rolls(&mut st, "3-2", false, 121_000, Some(40), Some(40), &fresh, false, false);
    assert_eq!(st.stage_roll_count, 0);

    // A real paid roll afterwards still counts
    track_shop_rolls(&mut st, "3-2", false, 125_000, Some(38), Some(38), &rolled, false, false);
    assert_eq!(st.stage_roll_count, 1);
}

#[test]
fn paid_roll_counts_when_gold_drop_is_read_one_tick_before_the_new_shop() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("4-1".into());
    st.stage_entered_at_ms = 0;
    st.stage_free_refresh_absorbed = true;
    st.last_self_gold = Some(50);
    let a = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    // Rolling for 3-stars: only 2 champions differ from the previous shop
    let b = shop(&["ahri", "garen", "kaisa", "jinx", "lux"]);
    let c = shop(&["ahri", "garen", "kaisa", "nami", "zed"]);
    st.last_shop_tokens = a.clone();

    // Tick 1: gold OCR already shows 48, the shop strip still shows the old shop
    track_shop_rolls(&mut st, "4-1", false, 30_000, Some(48), Some(48), &a, false, false);
    assert_eq!(st.stage_roll_count, 0);
    // Tick 2 (250ms later): new shop, gold unchanged since last tick -> still a paid roll
    track_shop_rolls(&mut st, "4-1", false, 30_250, Some(48), Some(48), &b, false, false);
    assert_eq!(st.stage_roll_count, 1);

    // The drop was claimed by that roll: a later 2-new-champion change without a new gold drop
    // is OCR noise (a free roll needs >= 3 new champions)
    track_shop_rolls(&mut st, "4-1", false, 31_000, Some(48), Some(48), &c, false, false);
    assert_eq!(st.stage_roll_count, 1);
}

#[test]
fn gold_drop_from_the_previous_round_does_not_pay_for_the_round_start_refresh() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("4-1".into());
    st.last_self_gold = Some(30);
    st.last_shop_tokens = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    // Bought a 4-cost right before the round ended
    track_shop_rolls(&mut st, "4-1", false, 59_500, Some(26), Some(26), &shop(&["ahri", "garen", "kaisa", "leesin"]), false, false);
    // 4-2 begins; its automatic refresh lands 500ms later
    st.stage_entered_at_ms = 60_000;
    track_shop_rolls(&mut st, "4-2", true, 60_000, Some(26), Some(26), &shop(&["ahri", "garen", "kaisa", "leesin"]), false, false);
    track_shop_rolls(&mut st, "4-2", false, 60_500, Some(26), Some(26), &shop(&["braum", "jinx", "lux", "nami", "zed"]), false, false);
    assert_eq!(st.stage_roll_count, 0);
    assert!(st.stage_free_refresh_absorbed);
}

#[test]
fn shop_flicker_while_a_big_gold_drop_awaits_confirmation_is_not_a_roll() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("4-1".into());
    st.stage_entered_at_ms = 0;
    st.stage_free_refresh_absorbed = true;
    st.last_self_gold = Some(60);
    let a = shop(&["ahri", "garen", "kaisa", "leesin", "yasuo"]);
    let b = shop(&["braum", "jinx", "lux", "nami", "zed"]);
    let c = shop(&["darius", "ekko", "katarina", "poppy", "vi"]);
    st.last_shop_tokens = a.clone();
    let tick = |st: &mut ActiveTrackerState, t: i64, raw: i64, shop: &[String]| {
        let eff = sanitize_self_gold(st, "4-1", t, Some(raw));
        track_shop_rolls(st, "4-1", false, t, Some(raw), eff, shop, false, false);
    };

    // Roll-down starts: 60 -> 30 is held by the gold sanitizer for 600ms, the roll still counts
    tick(&mut st, 30_000, 30, &b);
    assert_eq!(st.stage_roll_count, 1);
    // `.fast` shop OCR flickers back to the old shop and forward again; gold has not moved
    tick(&mut st, 30_250, 30, &a);
    tick(&mut st, 30_500, 30, &b);
    assert_eq!(st.stage_roll_count, 1, "flicker during the held drop must not count");

    // Next real roll (gold 30 -> 28) still counts
    tick(&mut st, 31_000, 28, &c);
    assert_eq!(st.stage_roll_count, 2);
}

#[test]
fn sanitize_self_gold_never_confirms_a_still_coin_or_streak_glue() {
    // Seen live and stored: the glued reading held steady, so the 600ms confirmation took it.
    for (stage, prev, glued) in [("1-4", 2, 97), ("1-4", 2, 194), ("4-3", 20, 204), ("5-1", 5, 204)] {
        let mut st = ActiveTrackerState::default();
        st.last_self_gold = Some(prev);
        for t in [10_000, 10_700, 12_000, 30_000] {
            assert_eq!(sanitize_self_gold(&mut st, stage, t, Some(glued)), Some(prev), "{prev} -> {glued}");
        }
    }
    // Real gains still go through: a cash-out, and a rich econ board passing 100g.
    let mut st = ActiveTrackerState::default();
    st.last_self_gold = Some(70);
    assert_eq!(sanitize_self_gold(&mut st, "5-1", 1_000, Some(108)), Some(70));
    assert_eq!(sanitize_self_gold(&mut st, "5-1", 1_700, Some(108)), Some(108));
}

#[test]
fn korean_shop_names_are_kept_and_told_apart() {
    let mut mel = line("멜", 0.67, 0.970);
    mel.confidence = 0.3;
    let lines = [
        line("안무가", 0.27, 0.944),
        line("아리 4", 0.255, 0.970),
        line("1 세트", 0.36, 0.970),
        line("레나타 글라스크", 0.46, 0.970),
        mel,
        line("새로고침", 0.21, 0.970),
        line("3", 0.55, 0.970),
        line("C", 0.23, 0.970),
    ];
    assert_eq!(extract_shop_tokens(&lines), vec!["레나타글라스크", "멜", "세트", "아리"]);

    // One syllable apart is another champion; a long name misread by one syllable is the same one
    let old = shop(&["세나", "케인", "나서스", "진", "레나타글라스크"]);
    assert_eq!(count_truly_new_tokens(&shop(&["세트", "케일", "카서스", "멜", "레나타글라스그"]), &old), 4);
    let new = shop(&["세트", "케일", "카서스", "멜", "바드"]);
    assert!(detect_real_roll(&new, &old, &[], true, 5000, 0, false));
}

/// A drawn shop: "멜" is only read up close, the empty card and the traits give no name.
#[cfg(target_os = "macos")]
#[test]
fn a_korean_shop_is_read_whole() {
    crate::augment_scanner::load_text_model(Some("ko"));
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/augment_scan/shop-ko-drawn.png");
    let hud = crate::augment_scanner::capture_tft_board_ocr_with_mode(Some(path), Some("ko"), true);
    if !hud.ok {
        eprintln!("skip: Vision/OCR unavailable: {:?}", hud.error);
        return;
    }
    let names: Vec<_> = extract_shop_slots(&hud.lines).into_iter().map(|s| s.token).collect();
    assert_eq!(names, ["아리", "바드", "멜", "레나타글라스크"], "{:?}", hud.lines);
}
