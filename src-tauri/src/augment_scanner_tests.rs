use super::*;

fn frame() -> AugmentScanPayload {
    AugmentScanPayload {
        ok: true,
        error: None,
        kind: "augment".into(),
        is_augment_screen: false,
        skipped_unchanged: false,
        header_hash: "abc".into(),
        header_text: String::new(),
        slots: vec![],
        elapsed_ms: 0,
    }
}

#[test]
fn polls_game_on_schedule_and_skips_only_negative_headers() {
    let mut scan = frame();
    for unchanged in [false, true] {
        scan.skipped_unchanged = unchanged;
        assert_eq!(
            next_poll(&scan, Duration::from_millis(80), false),
            (Duration::from_millis(320), Some("abc"))
        );
        assert_eq!(
            next_poll(&scan, Duration::from_millis(80), true),
            (Duration::from_millis(100), Some("abc"))
        );
    }
}

#[test]
fn retries_an_empty_choice_band_even_with_an_unchanged_header() {
    let mut scan = frame();
    scan.is_augment_screen = true;
    assert_eq!(
        next_poll(&scan, Duration::from_millis(30), false),
        (Duration::from_millis(150), None)
    );
    assert_eq!(next_poll(&scan, Duration::from_secs(1), false), (Duration::from_millis(50), None));
}

fn slot(index: usize, text: &str, api: Option<&str>) -> DetectedAugmentSlot {
    DetectedAugmentSlot {
        index,
        raw_text: text.into(),
        confidence: 1.0,
        matched_api_name: api.map(str::to_owned),
        name_vi: text.into(),
        name_en: text.into(),
        name_ko: text.into(),
        icon: String::new(),
        rarity: String::new(),
        tier: "B".into(),
        stage_2_1: None,
        stage_3_2: None,
        stage_4_2: None,
        category: String::new(),
        notes: String::new(),
        related_comps: vec![],
        popular_units: vec![],
        avg_placement: None,
        match_score: 1.0,
        anchor_x: None,
        anchor_y: None,
    }
}

/// The choice screen with these augments matched.
fn offer(apis: &[&str]) -> AugmentScanPayload {
    let mut p = frame();
    p.is_augment_screen = true;
    p.slots = apis.iter().enumerate().map(|(i, a)| slot(i, a, Some(a))).collect();
    p
}
/// The board, no choice header.
fn board() -> AugmentScanPayload {
    frame()
}
/// A header read on the board while no card title matches.
fn header_without_cards() -> AugmentScanPayload {
    let mut p = frame();
    p.is_augment_screen = true;
    p.slots = vec![slot(0, "Dàn Trận", None), slot(1, "x", None)];
    p
}
fn capture_error() -> AugmentScanPayload {
    let mut p = frame();
    p.ok = false;
    p.error = Some("Không thể bắt đầu luồng do lỗi ghi âm thanh/video".into());
    p
}

/// Feeds frames to a tracker at the scanner's card pace, keeping the overlay state as the
/// scanner thread would, and returns the actions with the time (ms) they happened.
fn replay(frames: Vec<AugmentScanPayload>) -> Vec<(u64, CardAction)> {
    let t0 = Instant::now();
    let mut cards = CardTracker::new(t0);
    let mut shown = false;
    let mut out = vec![];
    for (i, f) in frames.iter().enumerate() {
        let ms = i as u64 * CARD_INTERVAL.as_millis() as u64;
        let action = cards.on_frame(f, shown, false, t0 + Duration::from_millis(ms));
        match action {
            CardAction::Show => shown = true,
            CardAction::Close { .. } => shown = false,
            _ => {}
        }
        if action != CardAction::Nothing {
            out.push((ms, action));
        }
    }
    out
}

fn closes(actions: &[(u64, CardAction)]) -> Vec<(u64, &'static str)> {
    actions
        .iter()
        .filter_map(|(ms, a)| match a {
            CardAction::Close { reason, .. } => Some((*ms, *reason)),
            _ => None,
        })
        .collect()
}

/// 3-2 in the log: one frame without the header in the middle of the choice closed the
/// cards (finalized with nothing picked), and the next frame showed them again.
#[test]
fn one_misread_frame_mid_choice_does_not_close_or_reshow_the_cards() {
    let cards = ["DA_AdvancedLoanPlus", "DA_BoosterPackPlus", "DA_ConstructACompanion"];
    let actions = replay(vec![offer(&cards), offer(&cards), board(), offer(&cards), offer(&cards)]);
    assert_eq!(actions, vec![(0, CardAction::Show), (360, CardAction::Recheck)]);
}

#[test]
fn picking_closes_the_cards_on_the_second_frame_without_header() {
    let cards = ["DA_A", "DA_B", "DA_C"];
    let actions = replay(vec![offer(&cards), offer(&cards), board(), board(), board()]);
    assert_eq!(
        actions,
        vec![
            (0, CardAction::Show),
            (360, CardAction::Recheck),
            (540, CardAction::Close { reason: "selection closed", kind: "augment".into() }),
        ]
    );
}

#[test]
fn rerolling_a_card_shows_the_new_offer_without_closing() {
    let mut frames = vec![offer(&["DA_A", "DA_B", "DA_C"])];
    frames.extend((0..4).map(|_| header_without_cards())); // card fading out and in
    frames.push(offer(&["DA_A", "DA_X", "DA_C"]));
    let actions = replay(frames);
    assert_eq!(actions, vec![(0, CardAction::Show), (900, CardAction::Show)]);
}

#[test]
fn cards_close_when_every_capture_fails_after_the_pick() {
    let mut frames = vec![offer(&["DA_A", "DA_B", "DA_C"])];
    frames.extend((0..20).map(|_| capture_error()));
    let actions = closes(&replay(frames));
    assert_eq!(actions.len(), 1, "{actions:?}");
    let (ms, reason) = actions[0];
    assert_eq!(reason, "not seen on screen");
    assert!((2500..=2700).contains(&ms), "closed at {ms}ms");
}

#[test]
fn cards_close_when_a_header_is_read_on_the_board_after_the_pick() {
    let mut frames = vec![offer(&["DA_A", "DA_B", "DA_C"])];
    frames.extend((0..20).map(|_| header_without_cards()));
    let actions = closes(&replay(frames));
    assert_eq!(actions.len(), 1, "{actions:?}");
    assert_eq!(actions[0].1, "not seen on screen");
    assert!((2500..=2700).contains(&actions[0].0), "closed at {}ms", actions[0].0);
}

#[test]
fn cards_still_on_screen_never_go_stale() {
    let cards = ["DA_A", "DA_B", "DA_C"];
    let actions = replay((0..40).map(|_| offer(&cards)).collect());
    assert_eq!(actions, vec![(0, CardAction::Show)]);
}

/// Alt+A shows cards from another thread: the tracker has no offer of its own, and the stale
/// timer must start when the scanner first sees them, not when the tracker was created.
#[test]
fn alt_a_cards_close_with_the_selection_and_start_a_fresh_timer() {
    let t0 = Instant::now();
    let mut cards = CardTracker::new(t0);
    let later = t0 + Duration::from_secs(60);
    assert_eq!(cards.on_frame(&header_without_cards(), true, true, later), CardAction::Nothing);
    assert_eq!(cards.on_frame(&board(), true, true, later + CARD_INTERVAL), CardAction::Recheck);
    assert_eq!(
        cards.on_frame(&board(), true, true, later + CARD_INTERVAL * 2),
        CardAction::Close { reason: "selection closed", kind: String::new() }
    );
}

/// End to end on real game captures through Vision OCR, as the auto-scanner scans them:
/// choice screen, the same screen with a tooltip over "Chọn Một", the choice screen again,
/// then the board after the pick.
#[cfg(target_os = "macos")]
#[test]
fn real_captures_misread_header_keeps_cards_and_pick_closes_them() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let img = |rel: &str| root.join(rel).to_string_lossy().into_owned();
    let choice = img("tests/fixtures/augment_scan/augments-2-1.jpg");
    let covered = img("tests/fixtures/augment_scan/augments-header-covered.jpg");
    let board_img = img("tests/fixtures/augment_scan/board-after-pick.jpg");

    let scan = |path: &str| -> AugmentScanPayload {
        let out = scan_in_process(Some(path), 0, 0.0, true, false, None, Some("vi")).expect("scan");
        let mut p = frame();
        p.ok = out.ok;
        p.error = out.error;
        p.is_augment_screen = out.is_augment_screen;
        p.header_text = out.header_text;
        // Card titles stand in for dictionary matches (no meta DB in tests).
        p.slots = out
            .slots
            .iter()
            .map(|s| slot(s.index, &s.text, (!s.text.is_empty()).then_some(s.text.as_str())))
            .collect();
        p
    };
    let first = scan(&choice);
    if !first.ok {
        eprintln!("skip: Vision/OCR unavailable: {:?}", first.error);
        return;
    }
    let misread = scan(&covered);
    eprintln!(
        "choice: header='{}' cards={:?}",
        first.header_text,
        first.slots.iter().map(|s| &s.raw_text).collect::<Vec<_>>()
    );
    eprintln!("covered: header='{}' is_choice={}", misread.header_text, misread.is_augment_screen);
    assert!(first.is_augment_screen && first.slots.len() >= 2);
    assert!(!misread.is_augment_screen, "the covered header must read as a miss");

    let actions = replay(vec![
        first.clone(),
        misread,
        scan(&choice),
        scan(&board_img),
        scan(&board_img),
    ]);
    eprintln!("actions: {actions:?}");
    assert_eq!(
        actions,
        vec![
            (0, CardAction::Show),
            (180, CardAction::Recheck),
            (540, CardAction::Recheck),
            (720, CardAction::Close { reason: "selection closed", kind: "augment".into() }),
        ]
    );
}

#[test]
fn capture_failure_backs_off_and_drops_stale_hash() {
    let mut scan = frame();
    scan.ok = false;
    assert_eq!(next_poll(&scan, Duration::ZERO, true), (IDLE_DELAY, None));
}

#[test]
fn new_tiers_for_the_same_cards_refresh_them_once() {
    let before = offer(&["DA_A", "DA_B", "DA_C"]);
    let mut after = before.clone();
    after.slots[1].tier = "S".into();
    let actions = replay(vec![before.clone(), before, after.clone(), after, board(), board()]);
    let kinds: Vec<_> = actions.iter().map(|(_, a)| a).collect();
    assert!(
        matches!(kinds[..], [CardAction::Show, CardAction::Retier, CardAction::Recheck, CardAction::Close { .. }]),
        "{actions:?}"
    );
}

#[test]
fn a_card_shows_the_tier_of_the_round_it_is_offered_on() {
    use crate::meta_data::{
        save_augments_dict, save_augment_tiers, save_payload, AugmentTierEntry,
        SourceEntry, SourcePayload, TierSection, META_SOURCE_KEY,
    };
    let conn = crate::db::init_database(":memory:").unwrap();
    let dict = |api: &str, name: &str| AugmentDictEntry {
        api_name: api.into(),
        name_en: name.into(),
        name_vi: name.into(),
        name_ko: String::new(),
        desc_en: String::new(),
        desc_vi: String::new(),
        desc_ko: String::new(),
        icon: String::new(),
        tier_type: String::new(),
    };
    let entries = [dict("DA_Loan", "Advanced Loan"), dict("DA_LoanPlus", "Advanced Loan+"), dict("DA_Star", "Star Power")];
    save_augments_dict(&conn, &entries).unwrap();
    // Not rated by the source: its stage tiers are the app's starter list, never shown as the source's.
    save_augment_tiers(&conn, &[AugmentTierEntry {
        api_name: "DA_Star".into(),
        tier: "B".into(),
        stage_2_1: Some("S".into()),
        stage_3_2: None,
        stage_4_2: None,
        category: String::new(),
        notes: String::new(),
        source: "metatft-curated".into(),
    }])
    .unwrap();
    let rated = |id: &str, s21: Option<&str>, s32: Option<&str>| SourceEntry {
        id: id.into(),
        tier: "A".into(),
        stage_2_1: s21.map(str::to_owned),
        stage_3_2: s32.map(str::to_owned),
        stage_4_2: None,
    };
    let payload = SourcePayload {
        entries: vec![rated("DA_Loan", Some("S"), None), rated("DA_LoanPlus", None, Some("C"))],
        ..Default::default()
    };
    save_payload(&conn, "tftacademy", TierSection::Augments, 19, &payload).unwrap();

    // Built directly: the shared cache belongs to whichever test runs at the same time.
    let snapshot = |source: &str| {
        crate::db::set_setting(&conn, META_SOURCE_KEY, source).unwrap();
        MetaCacheSnapshot {
            dict: entries
                .iter()
                .map(|e| e.clone().into())
                .collect(),
            tiers: crate::meta_data::load_augment_tiers_map(&conn).unwrap(),
            offered: crate::meta_data::offered_stages(&conn),
            comps: vec![],
            items: vec![],
        }
    };
    let academy = snapshot("tftacademy");
    let tier = |i: usize, stage: &str, cache: &MetaCacheSnapshot| {
        stage_tier(same_title_version(&entries[i], &entries[i].name_vi, "", Some(stage), cache), stage, cache)
    };
    assert_eq!(tier(0, "2-1", &academy).as_deref(), Some("S"));
    // The "+" of the 3-2 version was missed on screen: both read "Advanced Loan".
    assert_eq!(tier(0, "3-2", &academy).as_deref(), Some("C"));
    assert_eq!(tier(0, "4-2", &academy), None);
    assert_eq!(tier(2, "2-1", &academy), None);
    assert_eq!(tier(0, "2-1", &snapshot("metatft")), None);
}

/// Titles, descriptions and rounds of real augments that share a name.
#[test]
fn augments_with_the_same_title_are_told_apart() {
    use crate::meta_data::CachedAugmentEntry;
    let all: [(&str, &str, &str, &[&str]); 9] = [
        ("DA_TradeSectorPlus", "Khu Giao Dịch+", "Nhận 1 lượt đổi Cửa Hàng mỗi vòng đấu. Nhận 8 vàng.", &["3-2"]),
        ("DA_TradeSector", "Khu Giao Dịch", "Nhận 1 lượt đổi Cửa Hàng mỗi vòng đấu. Nhận 2 vàng.", &["2-1"]),
        ("DA_VIPAccessPlus", "Hộp Mù", "Nhận 1 Nâng Cấp Vàng ngẫu nhiên, nhưng mất 8 vàng.", &["3-2"]),
        ("DA_VIPAccess", "Hộp Mù", "Nhận 1 Nâng Cấp Vàng ngẫu nhiên, nhưng mất 5 vàng.", &["2-1"]),
        ("DA_VIPAccessPlusPlus", "Hộp Mù", "Nhận 1 Nâng Cấp Vàng ngẫu nhiên, nhưng mất 14 vàng.", &["4-2"]),
        ("DA_TonsOfStatsII", "Cộng Mệt Nghỉ!", "Đội của bạn nhận thêm 88 Máu, 8% Sức Mạnh Công Kích", &["3-2", "4-2"]),
        ("DA_TonsOfStatsI", "Cộng Mệt Nghỉ!", "Đội của bạn nhận thêm 44 Máu, 4% Sức Mạnh Công Kích", &["3-2", "4-2"]),
        ("DA_Replication", "Nhân Bản", "Chọn 1 trong 3 trang bị thành phần.", &["2-1", "3-2"]),
        ("DA_Cloning", "Nhân Bản", "Sau mỗi giao tranh người chơi, nhận 1 bản sao của một tướng", &["2-1"]),
    ];
    let cache = MetaCacheSnapshot {
        dict: all
            .iter()
            .map(|(api, name, desc, _)| CachedAugmentEntry::from(AugmentDictEntry {
                    api_name: api.to_string(),
                    name_en: String::new(),
                    name_vi: name.to_string(),
                    name_ko: String::new(),
                    desc_en: String::new(),
                    desc_vi: desc.to_string(),
                    desc_ko: String::new(),
                    icon: String::new(),
                    tier_type: String::new(),
            }))
            .collect(),
        tiers: Default::default(),
        offered: all.iter().map(|(api, _, _, on)| (api.to_string(), on.to_vec())).collect(),
        comps: vec![],
        items: vec![],
    };
    let read = |title: &str, detail: &str, stage: Option<&str>| {
        let (entry, _) = match_augment_cached(title, &cache.dict).unwrap();
        same_title_version(entry, title, detail, stage, &cache).api_name.as_str()
    };
    // The "+", also when the round is not known
    assert_eq!(read("Khu Giao Dịch", "", None), "DA_TradeSector");
    assert_eq!(read("Khu Giao Dịch+", "", None), "DA_TradeSectorPlus");
    // A missed "+" is made up for by the round
    assert_eq!(read("Khu Giao Dịch", "", Some("3-2")), "DA_TradeSectorPlus");
    // The round
    assert_eq!(read("Hộp Mù", "", Some("2-1")), "DA_VIPAccess");
    assert_eq!(read("Hộp Mù", "", Some("3-2")), "DA_VIPAccessPlus");
    assert_eq!(read("Hộp Mù", "", Some("4-2")), "DA_VIPAccessPlusPlus");
    assert_eq!(read("Nhân Bản", "", Some("3-2")), "DA_Replication");
    // The description
    assert_eq!(read("Cộng Mệt Nghỉ!", "Đội của bạn nhận thêm 44 Máu, 4%", Some("4-2")), "DA_TonsOfStatsI");
    assert_eq!(read("Cộng Mệt Nghỉ!", "Đội của bạn nhận thêm 88 Máu, 8%", Some("4-2")), "DA_TonsOfStatsII");
    assert_eq!(read("Nhân Bản", "Sau mỗi giao tranh người chơi,", Some("2-1")), "DA_Cloning");
    assert_eq!(read("Nhân Bản", "Chọn 1 trong 3 trang bị", Some("2-1")), "DA_Replication");
}

/// 3-2 in a real match: the first scan caught the titles fading in and read "Hộp Mù II" as "Hộp Mù".
#[test]
fn a_card_misread_while_fading_in_never_reaches_the_history() {
    let mut offers = OfferConfirmer::default();
    let mut recorded = |apis: &[&str]| {
        offers.on_frame(&offer(apis)).map(|p| p.slots.into_iter().filter_map(|s| s.matched_api_name).collect::<Vec<_>>())
    };
    assert_eq!(recorded(&["DA_A", "DA_Misread", "DA_C"]), None);
    assert_eq!(recorded(&["DA_A", "DA_B", "DA_C"]), Some(vec!["DA_A".into(), "DA_C".into()]));
    assert_eq!(recorded(&["DA_A", "DA_B", "DA_C"]), Some(vec!["DA_A".into(), "DA_B".into(), "DA_C".into()]));
    assert_eq!(recorded(&["DA_A", "DA_B", "DA_C"]), None);
    // A reroll is recorded as soon as it is read twice.
    assert_eq!(recorded(&["DA_New", "DA_B", "DA_C"]), Some(vec!["DA_B".into(), "DA_C".into()]));
    assert_eq!(recorded(&["DA_New", "DA_B", "DA_C"]).unwrap()[0], "DA_New");

    // Three rough matches in a row are still not trusted.
    let mut offers = OfferConfirmer::default();
    let mut faint = offer(&["DA_A", "DA_Misread", "DA_C"]);
    faint.slots[1].match_score = 0.9;
    let seen: Vec<_> = (0..4).map(|_| offers.on_frame(&faint).map_or(0, |p| p.slots.len())).collect();
    assert_eq!(seen, [0, 2, 0, 3]);
}

/// Real scan: a player name, read right of the three cards.
#[test]
fn a_player_name_beside_three_cards_is_not_a_fourth_card() {
    let mut slots = offer(&["DA_A", "DA_B", "DA_C"]).slots;
    slots.push(slot(3, "Người Lạ 01", None));
    drop_stray_text(&mut slots);
    assert_eq!(slots.len(), 3);
    // With a real card still unread, nothing tells it from stray text.
    slots[1].matched_api_name = None;
    drop_stray_text(&mut slots);
    assert_eq!(slots.len(), 3);
}

/// Raw titles from real matches.
#[test]
fn augment_titles_match_by_the_whole_name() {
    use crate::meta_data::CachedAugmentEntry;
    let dict: Vec<_> = [
        ("DA_Replication", "Nhân Bản"),
        ("DA_SoloShield", "Khiên Đơn Đấu"),
        ("DA_Blindfold", "NHẮM MẮT CHƠI BỪA"),
        ("DA_Pentakill", "Pentakill Nhạc Hội Muôn Màu"),
        ("DA_IonicSpark", "Ionic Spark Nhạc Hội Muôn Màu"),
        ("DA_Shopper", "Tín Đồ Mua Sắm"),
        ("DA_Streak", "Tích Chuỗi Nhanh"),
    ]
    .map(|(api, name)| CachedAugmentEntry::from(AugmentDictEntry {
            api_name: api.into(),
            name_en: String::new(),
            name_vi: name.into(),
            name_ko: String::new(),
            desc_en: String::new(),
            desc_vi: String::new(),
            desc_ko: String::new(),
            icon: String::new(),
            tier_type: String::new(),
    }))
    .into();
    let read = |raw: &str| match_augment_cached(raw, &dict).map(|(e, _)| e.api_name.as_str());
    for junk in ["Nhận 21 Vàng", "in Do.", "Nhac Bát Ou", "Người Lạ 01"] {
        assert_eq!(read(junk), None, "{junk}");
    }
    assert_eq!(read("Nhạc Hi Muôn Màu Pentakill:"), Some("DA_Pentakill"));
    assert_eq!(read("Nhạc Hội Muôn Màu lonic Spark"), Some("DA_IonicSpark"));
    assert_eq!(read("Pentakill Nhạc Hội Muôn Màu+"), Some("DA_Pentakill"));
    assert_eq!(read("Nhần Bản"), Some("DA_Replication"));
    assert_eq!(read("Đò Mua S"), Some("DA_Shopper"));
    assert_eq!(read("lịch Chuôi Nh"), Some("DA_Streak"));
}

#[test]
fn armory_edge_outliers_are_dropped_without_touching_regular_grids() {
    let at = |idx: usize, api: &str, x: f64| {
        let mut s = slot(idx, api, Some(api));
        s.anchor_x = Some(x);
        s.anchor_y = Some(0.71);
        s
    };

    // 4-card armory + tight right-edge tooltip outlier (0.762 vs 0.140 pitch)
    let mut five_with_tight_edge = vec![
        at(0, "Bow", 0.290),
        at(1, "Belt", 0.430),
        at(2, "Gloves", 0.570),
        at(3, "Cloak", 0.710),
        at(4, "StrayEmblem", 0.762),
    ];
    drop_armory_edge_outliers(&mut five_with_tight_edge);
    assert_eq!(five_with_tight_edge.len(), 4);
    assert!(five_with_tight_edge.iter().all(|s| s.raw_text != "StrayEmblem"));

    // 3-card armory + wide right-edge stray text (0.801 vs 0.137 pitch)
    let mut four_with_wide_edge = vec![
        at(0, "Gloves", 0.352),
        at(1, "Tear", 0.489),
        at(2, "Cloak", 0.626),
        at(3, "StraySlayer", 0.801),
    ];
    drop_armory_edge_outliers(&mut four_with_wide_edge);
    assert_eq!(four_with_wide_edge.len(), 3);
    assert!(four_with_wide_edge.iter().all(|s| s.raw_text != "StraySlayer"));

    // Evenly spaced 5-card completed-item armory stays intact
    let mut regular_five = vec![
        at(0, "Bramble", 0.220),
        at(1, "Gunblade", 0.361),
        at(2, "Nashors", 0.500),
        at(3, "DClaw", 0.640),
        at(4, "BT", 0.780),
    ];
    drop_armory_edge_outliers(&mut regular_five);
    assert_eq!(regular_five.len(), 5);
}

#[test]
fn armory_subset_frame_does_not_flicker_shown_cards() {
    let item_offer = |apis: &[&str]| {
        let mut p = offer(apis);
        p.kind = "item".into();
        p
    };
    let full = item_offer(&["Bramble", "QSS", "Void", "Visage", "GS"]);
    let missing_short = item_offer(&["Bramble", "Void", "Visage", "GS"]);
    let actions = replay(vec![full.clone(), missing_short, full]);
    assert_eq!(actions, vec![(0, CardAction::Show)]);
}
