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
            next_poll(&scan, Duration::from_millis(80)),
            (Duration::from_millis(320), Some("abc"))
        );
    }
}

#[test]
fn retries_an_empty_choice_band_even_with_an_unchanged_header() {
    let mut scan = frame();
    scan.is_augment_screen = true;
    assert_eq!(
        next_poll(&scan, Duration::from_millis(30)),
        (Duration::from_millis(150), None)
    );
    assert_eq!(next_poll(&scan, Duration::from_secs(1)), (Duration::from_millis(50), None));
}

fn slot(index: usize, text: &str, api: Option<&str>) -> DetectedAugmentSlot {
    DetectedAugmentSlot {
        index,
        raw_text: text.into(),
        confidence: 1.0,
        matched_api_name: api.map(str::to_owned),
        name_vi: text.into(),
        name_en: text.into(),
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
        let out = scan_in_process(Some(path), 0, 0.0, true, None, Some("vi")).expect("scan");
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
    assert_eq!(next_poll(&scan, Duration::ZERO), (IDLE_DELAY, None));
}
