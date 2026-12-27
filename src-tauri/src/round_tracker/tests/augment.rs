use super::{mock_slot};
use crate::db::{self, RoundAugmentChoice};
use crate::round_tracker::augment::*;
use crate::round_tracker::*;

#[test]
fn merge_augment_offer_tracks_initial_and_per_slot_rerolls_without_duplicates() {
    let mut choice = RoundAugmentChoice::default();
    let wave1 = vec![
        mock_slot(0, "TFT_Augment_RichGetRicher", "Giàu Càng Thêm Giàu", "Gold", "A", 0.27),
        mock_slot(1, "TFT_Augment_TradeSector", "Khu Giao Dịch", "Gold", "S", 0.50),
        mock_slot(2, "TFT_Augment_PandorasItems", "Hộp Pandora", "Gold", "B", 0.73),
    ];
    assert!(merge_augment_offer_slots(&mut choice, &wave1));
    assert_eq!(choice.offered.len(), 3);
    assert!(choice.offered.iter().all(|o| !o.rerolled && o.roll_step == 0));

    // Duplicate scan tick with identical slots must be idempotent
    assert!(!merge_augment_offer_slots(&mut choice, &wave1));
    assert_eq!(choice.offered.len(), 3);

    // Player rerolls slot 0 and slot 2
    let wave2 = vec![
        mock_slot(0, "TFT_Augment_MetabolicAccelerator", "Trao Đổi Chất", "Gold", "A", 0.27),
        mock_slot(1, "TFT_Augment_TradeSector", "Khu Giao Dịch", "Gold", "S", 0.50),
        mock_slot(2, "TFT_Augment_CelestialBlessing2", "Phước Lành Vũ Trụ II", "Gold", "A", 0.73),
    ];
    assert!(merge_augment_offer_slots(&mut choice, &wave2));
    assert_eq!(choice.offered.len(), 5);
    assert_eq!(choice.final_slots, vec![
        "TFT_Augment_MetabolicAccelerator",
        "TFT_Augment_TradeSector",
        "TFT_Augment_CelestialBlessing2",
    ]);
    let rerolled_slot0 = choice.offered.iter().find(|o| o.api_name == "TFT_Augment_MetabolicAccelerator").unwrap();
    assert_eq!(rerolled_slot0.slot_index, 0);
    assert!(rerolled_slot0.rerolled);
    assert_eq!(rerolled_slot0.roll_step, 1);
}

#[test]
fn infer_picked_augment_from_cursor_maps_card_band_and_ignores_outside() {
    let anchors = vec![
        AugmentSlotAnchor {
            slot_index: 0,
            anchor_x: 0.27,
            anchor_y: 0.50,
            api_name: "AugA".into(),
            name_vi: "Lõi A".into(),
            name_en: "Aug A".into(),
            name_ko: "증강 A".into(),
        },
        AugmentSlotAnchor {
            slot_index: 1,
            anchor_x: 0.50,
            anchor_y: 0.50,
            api_name: "AugB".into(),
            name_vi: "Lõi B".into(),
            name_en: "Aug B".into(),
            name_ko: "증강 B".into(),
        },
        AugmentSlotAnchor {
            slot_index: 2,
            anchor_x: 0.73,
            anchor_y: 0.50,
            api_name: "AugC".into(),
            name_vi: "Lõi C".into(),
            name_en: "Aug C".into(),
            name_ko: "증강 C".into(),
        },
    ];
    let rect = (0, 0, 1920, 1080);
    // Middle card click
    let mid = infer_picked_augment_from_cursor(&anchors, (960, 540), rect).unwrap();
    assert_eq!(mid.api_name, "AugB");
    // Right card click
    let right = infer_picked_augment_from_cursor(&anchors, (1410, 560), rect).unwrap();
    assert_eq!(right.api_name, "AugC");
    // Cursor at bottom shop bar (outside card band) -> None
    assert!(infer_picked_augment_from_cursor(&anchors, (960, 1020), rect).is_none());
}

#[test]
fn db_round_augment_choice_persists_and_survives_round_updates() {
    let conn = db::init_database(":memory:").expect("init in-memory db");
    db::upsert_round_session(&conn, "sess_aug_test", "Bear#VN2", 1_700_000_000_000, &[]).unwrap();

    let mut choice = RoundAugmentChoice::default();
    let wave = vec![
        mock_slot(0, "AugA", "Lõi A", "Gold", "S", 0.27),
        mock_slot(1, "AugB", "Lõi B", "Gold", "A", 0.50),
    ];
    merge_augment_offer_slots(&mut choice, &wave);
    db::upsert_round_augment_choice(&conn, "sess_aug_test", "2-1", &choice, 1_700_000_010_000).unwrap();

    // Subsequent normal round tick on 2-1 must preserve augment_choice_json
    db::upsert_match_round(
        &conn,
        "sess_aug_test",
        "2-1",
        "WIN",
        "Enemy1",
        Some(100),
        Some(0),
        Some(12),
        Some(4),
        "2/6",
        0,
        true,
        &[],
        1_700_000_020_000,
    )
    .unwrap();

    // Manually pick AugB
    assert!(db::set_round_picked_augment(
        &conn,
        "sess_aug_test",
        "2-1",
        Some("AugB"),
        Some("Lõi B"),
        Some("AugB"),
        Some("manual"),
    )
    .unwrap());

    let sess = db::get_round_session_by_id(&conn, "sess_aug_test").unwrap().unwrap();
    assert_eq!(sess.rounds.len(), 1);
    let aug = sess.rounds[0].augment_choice.as_ref().expect("augment_choice preserved");
    assert_eq!(aug.offered.len(), 2);
    assert_eq!(aug.picked_api_name.as_deref(), Some("AugB"));
    assert_eq!(aug.picked_source.as_deref(), Some("manual"));
}

#[test]
fn augment_slot_bucketing_survives_dropped_left_card_and_stage_migration() {
    let mut choice = RoundAugmentChoice::default();
    let wave1 = vec![
        mock_slot(0, "AugLeft", "Trái", "Gold", "A", 0.27),
        mock_slot(1, "AugMid", "Giữa", "Gold", "S", 0.50),
        mock_slot(2, "AugRight", "Phải", "Gold", "B", 0.73),
    ];
    merge_augment_offer_slots(&mut choice, &wave1);

    // Next tick drops left card so Swift numbers remaining 2 cards as index 0 and 1,
    // while right card was rerolled at anchor_x = 0.73.
    let wave2 = vec![
        mock_slot(0, "AugMid", "Giữa", "Gold", "S", 0.50),
        mock_slot(1, "AugRightNew", "Phải Mới", "Gold", "A", 0.73),
    ];
    merge_augment_offer_slots(&mut choice, &wave2);
    let right_new = choice.offered.iter().find(|o| o.api_name == "AugRightNew").unwrap();
    assert_eq!(right_new.slot_index, 2, "must bucket to slot 2 via anchor_x, not shifted index 1");
    assert!(right_new.rerolled);
    assert_eq!(right_new.roll_step, 1);

    // Stage migration clears pre-rollover stage and moves choice to new stage
    let conn = db::init_database(":memory:").unwrap();
    db::upsert_round_session(&conn, "sess_mig", "Bear#VN2", 1_700_000_000_000, &[]).unwrap();
    db::upsert_round_augment_choice(&conn, "sess_mig", "1-4", &choice, 1_700_000_010_000).unwrap();
    db::clear_round_augment_choice(&conn, "sess_mig", "1-4").unwrap();
    db::upsert_round_augment_choice(&conn, "sess_mig", "2-1", &choice, 1_700_000_011_000).unwrap();
    let sess = db::get_round_session_by_id(&conn, "sess_mig").unwrap().unwrap();
    let r14 = sess.rounds.iter().find(|r| r.stage == "1-4").unwrap();
    let r21 = sess.rounds.iter().find(|r| r.stage == "2-1").unwrap();
    assert!(r14.augment_choice.is_none());
    assert_eq!(r21.augment_choice.as_ref().unwrap().offered.len(), 4);

    // Migration helper: moves <=5s pre-rollover offer (1-4 -> 2-1), refuses >5s old Alt-Tabbed offer (2-1 -> 2-2)
    let mut st = ActiveTrackerState::default();
    st.active_augment_round = Some(PendingAugmentRound {
        stage: "1-4".into(),
        stage_provisional: false,
        opened_at_ms: 10_000,
        suspended_by_focus_loss: false,
        choice: choice.clone(),
        last_anchors: vec![],
    });
    let migrated = try_migrate_pending_augment(&mut st, Some("1-4"), "2-1", 11_500);
    assert!(migrated.is_some());
    assert_eq!(st.active_augment_round.as_ref().unwrap().stage, "2-1");

    // 45s later (Alt-Tabbed through 2-1 into 2-2): must NOT migrate 2-1 augment onto 2-2
    let stale = try_migrate_pending_augment(&mut st, Some("2-1"), "2-2", 55_000);
    assert!(stale.is_none());
    assert_eq!(st.active_augment_round.as_ref().unwrap().stage, "2-1");
}

#[cfg(target_os = "macos")]
#[test]
fn real_screenshot_e2e_augment_and_hud_ocr() {
    use crate::round_tracker::ocr::{
        extract_gold, extract_level, extract_lobby_hp, extract_shop_tokens, extract_stage,
        extract_xp,
    };
    use std::collections::HashMap;
    use std::sync::Mutex;

    let aug_img = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/augment_scan/augments-2-1.jpg");
    if aug_img.exists() {
        let db = Mutex::new(db::init_database(":memory:").expect("init in-memory db"));
        let aug_res = crate::augment_scanner::run_augment_scan(&db, aug_img.to_str(), Some("vi"));
        println!(
            "[E2E augments-2-1.jpg] AugmentScan: ok={}, is_augment={}, kind={}, header='{}', slots={:?}, elapsed={}ms",
            aug_res.ok,
            aug_res.is_augment_screen,
            aug_res.kind,
            aug_res.header_text,
            aug_res
                .slots
                .iter()
                .map(|s| (&s.raw_text, s.anchor_x, s.anchor_y))
                .collect::<Vec<_>>(),
            aug_res.elapsed_ms
        );
        assert!(aug_res.ok, "Augment scan failed: {:?}", aug_res.error);
        assert!(aug_res.is_augment_screen, "Expected augment screen on augments-2-1.jpg");
        assert!(aug_res.slots.len() >= 3, "Expected >=3 augment slots, got {}", aug_res.slots.len());

        let hud = crate::augment_scanner::capture_tft_board_ocr_with_mode(
            aug_img.to_str(),
            Some("vi"),
            true,
        );
        assert!(hud.ok, "Board HUD OCR failed: {:?}", hud.error);
        let stage = extract_stage(&hud.lines);
        let gold = extract_gold(&hud.lines);
        let level = extract_level(&hud.lines);
        let xp = extract_xp(&hud.lines);
        let shop = extract_shop_tokens(&hud.lines);
        let lobby = vec![
            "Style Of Me#VN2".to_string(),
            "cheese n chill#VN2".to_string(),
            "Hi Im Thuận#VN2".to_string(),
            "Vinxi#VN2".to_string(),
            "Shigetora#VN2".to_string(),
            "bear1#6969".to_string(),
        ];
        let lhp = extract_lobby_hp(&hud.lines, &lobby, "bear1", &HashMap::new());
        let self_hp = lhp.iter().find(|x| x.is_self).map(|x| x.hp);
        println!(
            "[E2E augments-2-1.jpg] HUD OCR: stage={:?}, self_hp={:?}, gold={:?}, lv={:?}, xp='{}', shop={:?}, lobby_count={}, elapsed={}ms",
            stage, self_hp, gold, level, xp, shop, lhp.len(), hud.elapsed_ms
        );
        assert_eq!(self_hp, Some(98));
        assert_eq!(stage.as_deref(), Some("2-1"));
    }

    // Verify MatchRecorder Swift FFI symbol links and reports status cleanly
    let rec_status = crate::match_recorder::get_status();
    assert!(rec_status.supported);
    assert!(!rec_status.is_recording);
}

fn wave(cards: [&str; 3]) -> Vec<crate::augment_scanner::DetectedAugmentSlot> {
    cards
        .iter()
        .enumerate()
        .map(|(i, api)| mock_slot(i, api, api, "Gold", "A", [0.27, 0.50, 0.73][i]))
        .collect()
}

#[test]
fn merge_augment_drops_single_frame_misread_when_column_reverts() {
    let mut choice = RoundAugmentChoice::default();
    merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_B", "DA_C"]));
    // 1 frame: column 1 misread as an unrelated augment during an animation
    merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_Phantom", "DA_C"]));
    assert_eq!(choice.offered.len(), 4);
    // Next frame the original card is back -> the in-between card was never really offered
    assert!(merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_B", "DA_C"])));
    assert_eq!(choice.offered.len(), 3);
    assert!(choice.offered.iter().all(|o| o.api_name != "DA_Phantom"));
    assert!(choice.offered.iter().all(|o| !o.rerolled && o.roll_step == 0));

    // A genuine reroll that sticks is kept
    merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_B2", "DA_C"]));
    merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_B2", "DA_C"]));
    let b2 = choice.offered.iter().find(|o| o.api_name == "DA_B2").unwrap();
    assert!(b2.rerolled);
    assert_eq!(b2.roll_step, 1);
}

#[test]
fn prune_keeps_initial_last_shown_and_picked_per_column() {
    let mut choice = RoundAugmentChoice::default();
    merge_augment_offer_slots(&mut choice, &wave(["DA_A", "DA_B", "DA_C"]));
    // Reroll flip of column 0 misread mid-animation, then the real reroll lands
    merge_augment_offer_slots(&mut choice, &wave(["DA_Garbled", "DA_B", "DA_C"]));
    merge_augment_offer_slots(&mut choice, &wave(["DA_A2", "DA_B", "DA_C"]));
    assert_eq!(choice.offered.iter().filter(|o| o.slot_index == 0).count(), 3);

    assert!(prune_unconfirmed_augment_offers(&mut choice));
    let col0: Vec<_> = choice.offered.iter().filter(|o| o.slot_index == 0).collect();
    assert_eq!(col0.len(), 2);
    assert_eq!(col0.iter().find(|o| o.api_name == "DA_A").unwrap().roll_step, 0);
    assert_eq!(col0.iter().find(|o| o.api_name == "DA_A2").unwrap().roll_step, 1);
    // Columns with <= 2 entries are never touched
    assert!(!prune_unconfirmed_augment_offers(&mut choice));
}

fn three_anchors() -> Vec<AugmentSlotAnchor> {
    [(0usize, 0.27, "AugA"), (1, 0.49, "AugB"), (2, 0.71, "AugC")]
        .into_iter()
        .map(|(i, x, api)| AugmentSlotAnchor {
            slot_index: i,
            anchor_x: x,
            anchor_y: 0.71,
            api_name: api.into(),
            name_vi: api.into(),
            name_en: api.into(),
            name_ko: api.into(),
        })
        .collect()
}

#[test]
fn pick_uses_click_on_card_even_after_cursor_moved_away() {
    let anchors = three_anchors();
    let rect = (0, 0, 2560, 1440);
    // Clicked the left card, then moved to the board before the scanner saw the modal close.
    let pick = infer_pick_from_clicks(&anchors, &[(690, 700)], rect).unwrap();
    assert_eq!(pick.api_name, "AugA");
}

#[test]
fn pick_skips_reroll_clicks_and_takes_last_card_click() {
    let anchors = three_anchors();
    let rect = (0, 0, 2560, 1440);
    // Reroll button under the right card (ny ~0.78), then click on the right card.
    let pick = infer_pick_from_clicks(&anchors, &[(1820, 1125), (1820, 800)], rect).unwrap();
    assert_eq!(pick.api_name, "AugC");
}

#[test]
fn pick_is_none_when_only_view_board_was_clicked() {
    let anchors = three_anchors();
    let rect = (0, 0, 2560, 1440);
    assert!(infer_pick_from_clicks(&anchors, &[(1255, 1180)], rect).is_none());
}

#[test]
fn timer_auto_pick_without_click_is_left_unknown() {
    // No click: the game picked at random when the timer ran out. Left to the board icon or
    // Riot match history, never guessed from where the cursor rests.
    assert!(infer_pick_from_clicks(&three_anchors(), &[], (0, 0, 2560, 1440)).is_none());
}

#[test]
fn offer_read_before_the_new_stage_badge_lands_on_the_augment_round() {
    // Seen live: the 4-2 choice recorded on 4-1 (and 3-2 on 3-1), left there with no pick.
    assert_eq!(offer_stage_for("1-4"), "2-1");
    assert_eq!(offer_stage_for("3-1"), "3-2");
    assert_eq!(offer_stage_for("4-1"), "4-2");
    for stage in ["2-1", "2-2", "3-2", "4-2", "5-1"] {
        assert_eq!(offer_stage_for(stage), stage);
    }
}

#[test]
fn an_augment_is_awaited_until_the_pick_of_that_round() {
    use crate::round_tracker::session::awaits_augment;
    let mut st = ActiveTrackerState::default();
    assert!(!awaits_augment(&st));
    let mut on = |stage: &str, finalized: Option<(&str, Option<&str>)>| {
        st.last_stage = Some(stage.into());
        st.last_finalized_augment = finalized.map(|(s, pick)| {
            (s.to_string(), RoundAugmentChoice { picked_api_name: pick.map(str::to_owned), ..Default::default() })
        });
        awaits_augment(&st)
    };
    assert!(on("1-4", None) && on("4-2", Some(("3-2", Some("DA_X")))));
    assert!(on("3-2", Some(("3-2", None))), "cards hidden to look at the board");
    assert!(!on("3-2", Some(("3-2", Some("DA_X")))));
    assert!(!on("3-1", Some(("3-2", Some("DA_X")))), "picked before the badge caught up");
    assert!(!on("2-5", None));
}
