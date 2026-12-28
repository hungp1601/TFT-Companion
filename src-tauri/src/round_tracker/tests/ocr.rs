use super::{line, line_h};
use crate::db::LobbyHpSnapshot;
use crate::round_tracker::augment::*;
use crate::round_tracker::ocr::*;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::*;
use crate::round_tracker::session::lobby_hp_coverage_complete;
use crate::round_tracker::stage::{is_different_lobby, is_new_match_jump};
use std::collections::HashMap;

#[test]
fn extract_stage_requires_token_boundaries() {
    // Should reject digit-dash-digit embedded inside a username or score
    assert_eq!(extract_stage(&[line("Player6-6", 0.45, 0.05)]), None);
    assert_eq!(extract_stage(&[line("12-34", 0.45, 0.05)]), None);
    assert_eq!(extract_stage(&[line("1-6", 0.45, 0.05)]), None); // Stage 1 only has 1-1..1-4

    // Should accept standalone stage tokens and prefixed labels
    assert_eq!(extract_stage(&[line("2-1", 0.42, 0.04)]), Some("2-1".into()));
    assert_eq!(extract_stage(&[line("Stage 3-2", 0.42, 0.04)]), Some("3-2".into()));
    assert_eq!(extract_stage(&[line("1-4", 0.42, 0.04)]), Some("1-4".into()));
}

#[test]
fn confirm_stage_rejects_single_frame_late_glitch() {
    let mut st = ActiveTrackerState::default();
    // Single-frame "6-6" at match start must be rejected
    assert!(!confirm_stage_candidate(&mut st, "6-6", 0));
    // Normal early stage accepted immediately
    assert!(confirm_stage_candidate(&mut st, "1-3", 100));
    st.last_stage = Some("1-3".into());
    st.stage_entered_at_ms = 100;
    // Normal progression after a real round length accepted immediately
    assert!(confirm_stage_candidate(&mut st, "1-4", 40_000));
    st.last_stage = Some("1-4".into());
    st.stage_entered_at_ms = 40_000;
    assert!(confirm_stage_candidate(&mut st, "2-1", 80_000));
    st.last_stage = Some("2-1".into());
    st.stage_entered_at_ms = 80_000;
    // Sudden 1-frame jump to 6-6 rejected
    assert!(!confirm_stage_candidate(&mut st, "6-6", 100_000));
    // 250ms later (burst tick reusing the cached stage strip OCR): still not confirmed
    assert!(!confirm_stage_candidate(&mut st, "6-6", 100_250));
    // An independent reading 1.5s later confirms it (e.g. after a long alt-tab)
    assert!(confirm_stage_candidate(&mut st, "6-6", 101_500));
}

#[test]
fn stage_misreads_need_time_not_ticks_and_rollover_needs_longer() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("3-5".into());
    st.stage_entered_at_ms = 0;
    // "3-5" misread as "3-6" 3s into the round: a round cannot be over yet
    assert!(!confirm_stage_candidate(&mut st, "3-6", 3_000));
    // The real reading comes back and resets the pending misread
    assert!(confirm_stage_candidate(&mut st, "3-5", 3_250));
    assert!(!confirm_stage_candidate(&mut st, "3-6", 3_500));
    // The real next round after a full round length is immediate
    assert!(confirm_stage_candidate(&mut st, "3-6", 40_000));

    // "7-1" misread as "1-1" on two 250ms burst ticks must not start a new match
    st.last_stage = Some("7-1".into());
    st.stage_entered_at_ms = 50_000;
    assert!(!confirm_stage_candidate(&mut st, "1-1", 60_000));
    assert!(!confirm_stage_candidate(&mut st, "1-1", 60_250));
    // 1.6s is enough for an ordinary jump, not for a rollover
    assert!(!confirm_stage_candidate(&mut st, "1-1", 61_600));
    assert!(confirm_stage_candidate(&mut st, "1-1", 64_000));
}

#[test]
fn pve_and_carousel_stage_classification() {
    assert!(is_pve_stage("1-2"));
    assert!(is_pve_stage("1-4"));
    assert!(is_pve_stage("2-7"));
    assert!(is_pve_stage("4-7"));
    assert!(!is_pve_stage("2-1"));
    assert!(!is_pve_stage("2-4"));

    assert!(is_carousel_stage("2-4"));
    assert!(is_carousel_stage("3-4"));
    assert!(is_carousel_stage("5-4"));
    assert!(!is_carousel_stage("1-4"));
    assert!(!is_carousel_stage("2-7"));
}

#[test]
fn extract_opponent_ignores_short_name_substrings() {
    let lobby = vec!["ai#VN2".to_string(), "da#VN2".to_string(), "ProPlayer#VN2".to_string()];
    // "Quái" contains "ai" and "Người Đá" contains "da" — neither should match 2-char names
    assert_eq!(extract_opponent(&[line("Quai Vat", 0.5, 0.05)], &lobby, "self"), None);
    assert_eq!(extract_opponent(&[line("Nguoi Da", 0.5, 0.05)], &lobby, "self"), None);
    // Exact match for short name still works
    assert_eq!(extract_opponent(&[line("ai", 0.5, 0.05)], &lobby, "self"), Some("ai".into()));
    // Normal player name still matches
    assert_eq!(
        extract_opponent(&[line("vs ProPlayer", 0.5, 0.05)], &lobby, "self"),
        Some("ProPlayer".into())
    );
}

#[test]
fn extract_gold_xp_shop_and_hp_handle_non_16_9_and_punctuation() {
    // 16:10 MacBook (x=0.436) and 5:4 (x=0.422) gold badges
    assert_eq!(extract_gold(&[line("• 4", 0.436, 0.821)]), Some(4));
    assert_eq!(extract_gold(&[line("9 7,", 0.422, 0.821)]), Some(7));
    // 5:4 XP indicator at x=0.108
    assert_eq!(extract_xp(&[line("2/6", 0.108, 0.825)]), "2/6");
    // Shop excludes trait rows (y=0.916, 0.941) and strips leading cost digit ("1 Udyr")
    let shop = extract_shop_tokens(&[
        line("Draconic", 0.46, 0.916),
        line("Skirmisher", 0.46, 0.941),
        line("Vayne", 0.226, 0.970),
        line("1 Udyr", 0.462, 0.968),
        line("2 Senna", 0.568, 0.968),
    ]);
    assert_eq!(shop, vec!["senna", "udyr", "vayne"]);
    // Trailing comma on HP ("100,") and no 100 HP fabrication for unseen players
    let lobby = vec!["PlayerA#VN2".to_string(), "Unseen#VN2".to_string(), "bear1#6969".to_string()];
    let lines = vec![
        line_h("PlayerA", 0.89, 0.20, 0.014),
        line_h("100,", 0.95, 0.20, 0.014),
        line_h("88", 0.935, 0.45, 0.028),
    ];
    let snaps = extract_lobby_hp(&lines, &lobby, "bear1", &HashMap::new());
    assert_eq!(snaps.len(), 2, "unseen player must not be fabricated as 100 HP");
    assert!(snaps.iter().any(|s| s.name == "PlayerA" && s.hp == 100));
    assert!(snaps.iter().any(|s| s.is_self && s.hp == 88));
}

#[test]
fn vietnamese_names_match_without_diacritics_in_sidebar() {
    let lobby = vec![
        "Phú Búa#VN2".to_string(),
        "Chú Luffy#VN2".to_string(),
        "Hi Im Thuận#VN2".to_string(),
        "bear1#6969".to_string(),
    ];
    // Vision OCR strips Vietnamese accents ("Phu Bua", "Chu Luffy", "Hi Im Thuan")
    let lines = vec![
        line_h("Phu Bua", 0.87, 0.20, 0.014),
        line_h("100", 0.95, 0.20, 0.014),
        line_h("Chu Luffy", 0.87, 0.30, 0.014),
        line_h("96", 0.95, 0.30, 0.014),
        line_h("Hi Im Thuan", 0.87, 0.40, 0.014),
        line_h("92", 0.95, 0.40, 0.014),
        line_h("100", 0.935, 0.50, 0.028),
    ];
    let snaps = extract_lobby_hp_for_stage(&lines, &lobby, "bear1", &HashMap::new(), Some("1-4"));
    assert_eq!(snaps.len(), 4);
    assert!(snaps.iter().any(|s| s.name == "Phú Búa" && s.hp == 100));
    assert!(snaps.iter().any(|s| s.name == "Chú Luffy" && s.hp == 96));
    assert!(snaps.iter().any(|s| s.name == "Hi Im Thuận" && s.hp == 92));
    assert!(snaps.iter().any(|s| s.is_self && s.hp == 100));
}

#[test]
fn user_actions_scouting_alttab_multiskip_and_sidebar_occlusion() {
    // 1. Scouting / checking lobby: "Player's Arena" & "Sân đấu của Player" must NOT match combat opponent
    let lobby = vec!["ProPlayer#VN2".to_string(), "bear1#6969".to_string()];
    assert_eq!(
        extract_opponent(&[line("ProPlayer's Arena", 0.50, 0.06)], &lobby, "bear1"),
        None
    );
    assert_eq!(
        extract_opponent(&[line("Sân đấu của ProPlayer", 0.50, 0.06)], &lobby, "bear1"),
        None
    );
    assert_eq!(
        extract_opponent(&[line("vs ProPlayer", 0.50, 0.06)], &lobby, "bear1"),
        Some("ProPlayer".into())
    );

    // 2. Alt-Tab skipping multiple stages (2-2 -> 2-5): must NOT retroactively dump cumulative loss onto 2-2
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-2".into());
    st.stage_start_hp = Some(100);
    st.last_self_hp = Some(100);
    st.stage_start_lobby_hp.insert("bear1".into(), 100);
    st.last_lobby_hp.insert("bear1".into(), 100);
    let mk = |hp: i64| {
        vec![LobbyHpSnapshot {
            name: "bear1".into(),
            hp,
            hp_delta: None,
            is_self: true,
            eliminated: hp <= 0,
        }]
    };
    let mut l1 = mk(100);
    let (_, _, retro1) = resolve_round_hp_and_result(&mut st, "2-5", true, 100_000, Some(100), &mut l1);
    st.last_stage = Some("2-5".into());
    assert!(retro1.is_none());
    let mut l2 = mk(70);
    let (d2, r2, retro2) = resolve_round_hp_and_result(&mut st, "2-5", false, 102_000, Some(70), &mut l2);
    assert!(retro2.is_none(), "non-adjacent Alt-Tab jump 2-2 -> 2-5 must NOT retro-patch 2-2");
    assert_eq!(d2, Some(0), "non-adjacent Alt-Tab jump must rebase 2-5 start HP instead of recording -30");
    assert_eq!(r2, "UNKNOWN", "non-adjacent Alt-Tab jump must NOT falsely mark 2-5 as LOSS during planning");
    // Subsequent real combat loss on 2-5 (70 -> 62) is still recorded accurately
    let mut l3 = mk(62);
    let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-5", false, 145_000, Some(62), &mut l3);
    assert_eq!(d3, Some(-8));
    assert_eq!(r3, "LOSS");

    // 3. Esc menu / tooltip occluding sidebar leaving 1 small opponent HP (44) must NOT overwrite self HP (80)
    let mut prev = HashMap::new();
    prev.insert("ProPlayer".into(), 44);
    prev.insert("bear1".into(), 80);
    let occluded_lines = vec![line_h("44", 0.95, 0.30, 0.014)];
    let snaps = extract_lobby_hp_for_stage(&occluded_lines, &lobby, "bear1", &prev, Some("3-2"));
    assert!(
        snaps.iter().find(|s| s.is_self).map(|s| s.hp) != Some(44),
        "occluded single small opponent HP must not hijack self HP"
    );
}

#[test]
fn user_actions_split_scouting_spectate_modals_level_and_view_board() {
    // 1. Split-line scouting banner ("ProPlayer" + "'s Arena" or "Đấu trường của" + "ProPlayer")
    let lobby = vec!["ProPlayer#VN2".to_string(), "bear1#6969".to_string()];
    let split_en = vec![
        line("ProPlayer", 0.45, 0.05),
        line("'s Arena", 0.56, 0.05),
    ];
    assert!(is_scouting_frame(&split_en));
    assert_eq!(extract_opponent(&split_en, &lobby, "bear1"), None);

    let split_vi = vec![
        line("Đấu trường của", 0.42, 0.05),
        line("ProPlayer", 0.56, 0.05),
    ];
    assert!(is_scouting_frame(&split_vi));
    assert_eq!(extract_opponent(&split_vi, &lobby, "bear1"), None);

    // 2. Eliminated (0 HP) player spectating cannot resurrect to a surviving opponent's HP
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(0);
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 200_000, Some(28)), Some(0));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 202_000, Some(28)), Some(0));
    let mut prev0 = HashMap::new();
    prev0.insert("bear1".into(), 0);
    let spectate_lines = vec![line_h("28", 0.95, 0.30, 0.014)];
    let snaps0 = extract_lobby_hp_for_stage(&spectate_lines, &lobby, "bear1", &prev0, Some("5-2"));
    assert_eq!(snaps0.iter().find(|s| s.is_self).unwrap().hp, 0);

    // 3. Team Planner / Augment "View Board" / Esc modal button text at bottom must not become shop tokens
    let modal_lines = vec![
        line("View Board", 0.50, 0.96),
        line("Reroll", 0.27, 0.96),
        line("Close", 0.73, 0.96),
        line("Xem bàn đấu", 0.40, 0.96),
        line("Đổi lại", 0.60, 0.96),
    ];
    assert!(extract_shop_tokens(&modal_lines).is_empty());

    // 4. Level OCR drop (6 -> 1 -> 6) and 1-frame spike (6 -> 9) are sanitized monotonically
    let mut lst = ActiveTrackerState::default();
    lst.last_self_level = Some(6);
    assert_eq!(sanitize_self_level(&mut lst, 0, Some(1)), Some(6));
    assert_eq!(sanitize_self_level(&mut lst, 1_000, Some(6)), Some(6));
    assert_eq!(sanitize_self_level(&mut lst, 2_000, Some(9)), Some(6)); // 1-frame +3 spike held
    assert_eq!(sanitize_self_level(&mut lst, 2_250, Some(9)), Some(6)); // same cached OCR: still held
    assert_eq!(sanitize_self_level(&mut lst, 3_400, Some(9)), Some(9)); // independent re-read confirms
    lst.last_self_level = Some(6);
    assert_eq!(sanitize_self_level(&mut lst, 10_000, Some(7)), Some(6)); // +1 needs a re-read too
    assert_eq!(sanitize_self_level(&mut lst, 11_400, Some(7)), Some(7));

    // 5. Augment cursor pick rejects "View Board" (y=0.81) and Reroll button (y=0.77) clicks
    let anchors = vec![AugmentSlotAnchor {
        slot_index: 1,
        anchor_x: 0.50,
        anchor_y: 0.70,
        api_name: "AugMid".into(),
        name_vi: "Giữa".into(),
        name_en: "AugMid".into(),
        name_ko: "AugMid".into(),
    }];
    let rect = (0, 0, 1920, 1080);
    assert!(infer_picked_augment_from_cursor(&anchors, (960, 875), rect).is_none()); // y=0.81 View Board
    assert!(infer_picked_augment_from_cursor(&anchors, (960, 832), rect).is_none()); // y=0.77 Reroll
    assert_eq!(
        infer_picked_augment_from_cursor(&anchors, (960, 540), rect).map(|a| a.api_name.as_str()),
        Some("AugMid")
    );
}

#[test]
fn merged_level_and_xp_line_parses_cleanly() {
    let vi_merged = vec![line("Cấp 4 2/48", 0.14, 0.82)];
    assert_eq!(extract_level(&vi_merged), Some(4));
    assert_eq!(extract_xp(&vi_merged), "2/48");

    let en_merged = vec![line("Lv. 6 8/24", 0.14, 0.82)];
    assert_eq!(extract_level(&en_merged), Some(6));
    assert_eq!(extract_xp(&en_merged), "8/24");

    let max_lv = vec![line("Level 10", 0.14, 0.82)];
    assert_eq!(extract_level(&max_lv), Some(10));

    let ko_merged = vec![line("4레벨 2/10", 0.158, 0.828)];
    assert_eq!(extract_level(&ko_merged), Some(4));
    assert_eq!(extract_xp(&ko_merged), "2/10");
    assert_eq!(extract_level(&[line("10레벨", 0.158, 0.828)]), Some(10));
    assert_eq!(extract_level(&[line("레벨", 0.158, 0.828)]), None);
}

#[test]
fn lobby_hp_matches_truncated_fuzzy_and_unreadable_names_for_all_8_players() {
    let lobby = vec![
        "KhanhCFM#VN2".to_string(),
        "Old Ferrari#VN2".to_string(),
        "ada#VN2".to_string(),
        "tay chậm mắt mờ#VN2".to_string(),
        "bear1#6969".to_string(),
        "VinhĐậmSâu#VN2".to_string(),
        "SuperLongPlayerName#VN2".to_string(),
        "白夜#KR1".to_string(),
    ];
    // 6 names OCR'd (one truncated with OCR typo "SuperL0ngP", one 4-char/accented),
    // 1 self enlarged HP, and 1 CJK player whose name didn't OCR but whose HP line (91) IS visible.
    let lines = vec![
        line_h("KhanhCFM", 0.86, 0.18, 0.014),
        line_h("106", 0.95, 0.18, 0.014),
        line_h("Old Ferrari", 0.86, 0.25, 0.014),
        line_h("100", 0.95, 0.25, 0.014),
        line_h("ada", 0.86, 0.32, 0.014),
        line_h("100", 0.95, 0.32, 0.014),
        line_h("tay cham mat mo", 0.86, 0.39, 0.014),
        line_h("100", 0.95, 0.39, 0.014),
        line_h("SuperL0ngP", 0.86, 0.46, 0.014),
        line_h("98", 0.95, 0.46, 0.014),
        line_h("96", 0.935, 0.53, 0.028), // enlarged self HP (bear1)
        line_h("VinhDamSau", 0.86, 0.60, 0.014),
        line_h("95", 0.95, 0.60, 0.014),
        line_h("91", 0.95, 0.67, 0.014), // CJK player HP line with no OCR name
    ];
    let snaps = extract_lobby_hp_for_stage(&lines, &lobby, "bear1", &HashMap::new(), Some("2-1"));
    assert_eq!(snaps.len(), 8, "all 8 lobby players must be captured");
    assert!(snaps.iter().any(|s| s.name == "SuperLongPlayerName" && s.hp == 98));
    assert!(snaps.iter().any(|s| s.name == "白夜" && s.hp == 91));
    assert!(snaps.iter().any(|s| s.is_self && s.hp == 96));

    // On Stage 1, authoritative lobby players missed on a single OCR frame seed at 100 HP.
    let stage1_lines = vec![
        line_h("KhanhCFM", 0.86, 0.18, 0.014),
        line_h("100", 0.95, 0.18, 0.014),
        line_h("100", 0.935, 0.53, 0.028),
    ];
    let s1 = extract_lobby_hp_for_stage(&stage1_lines, &lobby, "bear1", &HashMap::new(), Some("1-3"));
    assert_eq!(s1.len(), 8, "Stage 1 should seed all 8 authoritative lobby players at 100 HP");
    assert!(s1.iter().all(|s| s.hp == 100));
}

#[test]
fn level_plus_one_misread_is_held_and_an_accepted_one_gets_corrected() {
    let mut st = ActiveTrackerState::default();
    st.last_self_level = Some(5);
    // 1-frame "Lv 6" misread, then the real 5 again: never accepted
    assert_eq!(sanitize_self_level(&mut st, 0, Some(6)), Some(5));
    assert_eq!(sanitize_self_level(&mut st, 1_000, Some(5)), Some(5));
    assert_eq!(sanitize_self_level(&mut st, 2_400, Some(6)), Some(5));

    // A misread 6 that did get accepted is corrected by a steady 5 (not by one frame)
    st.last_self_level = Some(6);
    st.pending_level_jump = None;
    assert_eq!(sanitize_self_level(&mut st, 10_000, Some(5)), Some(6));
    assert_eq!(sanitize_self_level(&mut st, 13_000, Some(5)), Some(6));
    assert_eq!(sanitize_self_level(&mut st, 15_000, Some(5)), Some(5));

    // A bigger drop (tooltip covering "Lv 6" -> "Lv 1") is never a correction
    st.last_self_level = Some(6);
    assert_eq!(sanitize_self_level(&mut st, 20_000, Some(1)), Some(6));
    assert_eq!(sanitize_self_level(&mut st, 40_000, Some(1)), Some(6));
}

#[test]
fn backward_jump_of_several_rounds_is_a_new_match_but_needs_longer() {
    // Real log: match ended on 3-2, the next match was first read on 2-4 (its Stage 1 unseen)
    assert!(is_new_match_jump("3-2", "2-4"));
    assert!(is_new_match_jump("4-1", "1-3"));
    // One or two rounds back is OCR noise / carousel shuffle, never a new match
    assert!(!is_new_match_jump("3-2", "3-1"));
    assert!(!is_new_match_jump("3-1", "2-6"));
    // Stage 1 -> Stage 1 is the same match
    assert!(!is_new_match_jump("1-4", "1-2"));

    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("3-2".into());
    st.stage_entered_at_ms = 0;
    assert!(!confirm_stage_candidate(&mut st, "2-4", 10_000));
    // 4s is enough for a jump to Stage 1, not for a mid-game backward jump
    assert!(!confirm_stage_candidate(&mut st, "2-4", 14_000));
    // A real reading in between resets it ("3" misread as "2")
    assert!(confirm_stage_candidate(&mut st, "3-2", 15_000));
    assert!(!confirm_stage_candidate(&mut st, "2-4", 16_000));
    assert!(!confirm_stage_candidate(&mut st, "2-4", 20_000));
    assert!(confirm_stage_candidate(&mut st, "2-4", 24_000));
}

#[test]
fn different_lobby_roster_means_a_new_match() {
    let old: Vec<String> = ["domchua#1", "Mệt vì xinhh#2", "đầu3tổng9ok#3", "Eddy#hehe", "A#4", "B#5"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let new: Vec<String> = [
        "CáVoiThámHiểm#15756", "mankh#2008", "ホタル#0808", "Luzzis#2408",
        "LàMẹNècon#nam", "Eddy#hehe", "Taolavuachua#Nhims", "64B08DcqL9RZ2pt#Nz8kV",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    assert!(is_different_lobby(&old, &new, "Eddy"));
    // The same match's roster growing from 6 to 8 players is not a new match
    let mut grown = old.clone();
    grown.push("C#6".into());
    grown.push("D#7".into());
    assert!(!is_different_lobby(&old, &grown, "Eddy"));
    // Too little known about the old roster to judge
    assert!(!is_different_lobby(&["Eddy#hehe".to_string()], &new, "Eddy"));
}

#[test]
fn placement_is_unknown_when_only_part_of_the_lobby_hp_was_read() {
    let mut st = ActiveTrackerState::default();
    st.self_short_name = "Eddy".into();
    st.lobby_players = ["Eddy#hehe", "A#1", "B#2", "C#3", "D#4", "E#5"].iter().map(|s| s.to_string()).collect();
    for (n, hp) in [("Eddy", 0), ("A", 100), ("B", 86)] {
        st.last_lobby_hp.insert(n.into(), hp);
    }
    assert!(!lobby_hp_coverage_complete(&st));
    for (n, hp) in [("C", 50), ("D", 40), ("E", 30)] {
        st.last_lobby_hp.insert(n.into(), hp);
    }
    assert!(lobby_hp_coverage_complete(&st));
    // Unknown roster: nothing to compare against
    st.lobby_players.clear();
    assert!(lobby_hp_coverage_complete(&st));
}

fn match_lobby() -> (Vec<String>, HashMap<String, i64>) {
    let lobby = ["PlayDuo Thanh95#VN2", "Co TaLon Mup#VN2", "Bo Cua Lane Mid#VN2", "bear1#6969"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let prev = [("PlayDuo Thanh95", 94), ("Co TaLon Mup", 86), ("Bo Cua Lane Mid", 85), ("bear1", 96)]
        .iter()
        .map(|(n, hp)| (n.to_string(), *hp))
        .collect();
    (lobby, prev)
}

#[test]
fn unit_info_panel_over_the_sidebar_is_not_read_as_hp() {
    let (lobby, prev) = match_lobby();
    // Read off a real match (2-7): Malzahar's panel, 69 armor / magic resist
    let malzahar = vec![
        line_h("Matzahar", 0.879, 0.327, 0.025),
        line_h("0/55", 0.919, 0.377, 0.023),
        line_h("0% 16% 69", 0.905, 0.743, 0.020),
        line_h("0.80 49% 0%", 0.882, 0.802, 0.017),
        line_h("69", 0.978, 0.743, 0.020),
    ];
    // 5-3: Yorick's panel with the top player row still showing above it
    let yorick = vec![
        line_h("Co Talon Mup", 0.849, 0.170, 0.013),
        line_h("2.340 / 2.340", 0.907, 0.360, 0.016),
        line_h("50 / 100", 0.920, 0.380, 0.014),
        line_h("10", 0.968, 0.450, 0.014),
        line_h("0%", 0.908, 0.740, 0.017),
        line_h("60", 0.955, 0.740, 0.016),
    ];
    for lines in [malzahar, yorick] {
        let (snaps, self_read, names) = extract_lobby_hp_reading(&lines, &lobby, "bear1", &prev, Some("3-1"));
        assert!(snaps.is_empty() && !self_read && names.is_empty());
    }
}

#[test]
fn own_hp_is_read_when_no_opponent_number_is_readable() {
    let (lobby, prev) = match_lobby();
    let own = |lines: &[crate::augment_scanner::BoardOcrLine]| {
        extract_lobby_hp_for_stage(lines, &lobby, "bear1", &prev, Some("3-3"))
            .into_iter()
            .find(|s| s.is_self)
            .map(|s| s.hp)
    };
    // 3-3 of a real match: 96 -> 88, two away from an opponent's unread 86
    let planning = [
        line_h("88", 0.936, 0.260, 0.016),
        line_h("PlayDuo Thanh95", 0.888, 0.340, 0.014),
        line_h("Co TaLon Mup", 0.898, 0.410, 0.014),
    ];
    assert_eq!(own(&planning), Some(88));
    // Damage Meter: your HP sits above your name, small damage numbers below it
    let meter = [
        line_h("Co TaLon Mup", 0.815, 0.240, 0.016),
        line_h("bear1", 0.910, 0.240, 0.013),
        line_h("88", 0.936, 0.185, 0.017),
        line_h("87", 0.937, 0.630, 0.013),
    ];
    assert_eq!(own(&meter), Some(88));
    let meter_own_hp_unread = [meter[1].clone(), meter[3].clone()];
    assert_ne!(own(&meter_own_hp_unread), Some(87));
}
