use super::line;
use crate::round_tracker::ocr::{extract_gold, extract_shop_slots, extract_shop_tokens, extract_streak};

#[test]
fn shop_slots_keep_each_card_position_left_to_right() {
    let lines = vec![
        line("Invoker", 0.25, 0.915), // trait row above the names
        line("Katarina", 0.645, 0.972),
        line("Nasus", 0.36, 0.972),
        line("Katarina", 0.25, 0.972),
    ];
    let slots = extract_shop_slots(&lines);
    let names: Vec<&str> = slots.iter().map(|s| s.token.as_str()).collect();
    // Both Katarina cards stay marked; only the shop row is kept.
    assert_eq!(names, vec!["katarina", "nasus", "katarina"]);
    assert_eq!(slots[0].x, 0.25);
    assert_eq!(slots[2].y, 0.972);
    // Roll detection still sees distinct sorted names.
    assert_eq!(extract_shop_tokens(&lines), vec!["katarina", "nasus"]);
}

#[test]
fn streak_is_read_right_of_the_gold() {
    // 16:9 (2560x1440 screenshot): gold 6 at x~0.49, streak 1 at x~0.56.
    let lines = vec![line("• 6", 0.487, 0.822), line("1", 0.558, 0.822), line("4/6", 0.215, 0.822)];
    assert_eq!(extract_gold(&lines), Some(6));
    assert_eq!(extract_streak(&lines), Some(1));

    // 16:10: bare streak counter close to the coin-prefixed gold.
    let lines = vec![line("• 42", 0.436, 0.822), line("5", 0.485, 0.822)];
    assert_eq!(extract_streak(&lines), Some(5));

    // Flame icon read as a prefix glyph.
    let lines = vec![line("• 30", 0.48, 0.822), line("♦ 4", 0.545, 0.824)];
    assert_eq!(extract_streak(&lines), Some(4));
}

#[test]
fn streak_from_a_merged_gold_line_and_noise_rejected() {
    assert_eq!(extract_streak(&[line("42 3", 0.45, 0.825)]), Some(3));
    // No gold read: no anchor, no streak.
    assert_eq!(extract_streak(&[line("3", 0.56, 0.825)]), None);
    // A number far to the right (shop odds, other HUD) or on another row is not the streak.
    let lines = vec![line("• 20", 0.48, 0.822), line("2", 0.70, 0.822), line("7", 0.53, 0.76)];
    assert_eq!(extract_streak(&lines), None);
}

#[test]
fn shop_hold_waits_for_a_second_read_before_dropping_names() {
    use crate::round_tracker::ShopHold;
    use crate::round_tracker::ocr::ShopSlot;
    let slots = |names: &[&str]| -> Vec<ShopSlot> {
        names
            .iter()
            .enumerate()
            .map(|(i, n)| ShopSlot { token: n.to_string(), x: 0.25 + i as f64 * 0.1, y: 0.95, w: 0.05, h: 0.02 })
            .collect()
    };
    let tokens = |s: Option<Vec<ShopSlot>>| s.map(|v| v.into_iter().map(|s| s.token).collect::<Vec<_>>());
    let full = ["draven", "amumu", "briar", "draven", "braum"];
    let mut hold = ShopHold::default();
    assert_eq!(tokens(hold.accept(slots(&full))).unwrap().len(), 5);
    // A partial read alone is held back, and a full read after it shows normally.
    assert_eq!(tokens(hold.accept(slots(&["draven", "braum"]))), None);
    assert_eq!(tokens(hold.accept(slots(&full))).unwrap().len(), 5);
    assert_eq!(tokens(hold.accept(slots(&[]))), None);
    // The same smaller list twice is real (a buy), and a roll applies at once.
    assert_eq!(tokens(hold.accept(slots(&["draven", "amumu", "draven", "braum"]))), None);
    assert_eq!(tokens(hold.accept(slots(&["draven", "amumu", "draven", "braum"]))).unwrap().len(), 4);
    assert_eq!(tokens(hold.accept(slots(&["ksante", "varus"]))).unwrap(), vec!["ksante", "varus"]);
}

#[test]
fn shop_sent_skips_repeats_but_resends_before_the_overlay_goes_stale() {
    use crate::round_tracker::ShopSent;
    use crate::round_tracker::ocr::ShopSlot;
    use std::time::{Duration, Instant};
    let slot = |n: &str| ShopSlot { token: n.to_string(), x: 0.25, y: 0.95, w: 0.05, h: 0.02 };
    let t0 = Instant::now();
    let at = |ms: u64| t0 + Duration::from_millis(ms);
    let mut sent = ShopSent::default();
    assert!(sent.should_send(&[slot("draven")], at(0)));
    assert!(!sent.should_send(&[slot("draven")], at(100)));
    assert!(!sent.should_send(&[slot("draven")], at(400)));
    // A roll goes out at once.
    assert!(sent.should_send(&[slot("braum")], at(450)));
    assert!(!sent.should_send(&[slot("braum")], at(900)));
    // Unchanged, it is sent again within 500ms (the overlay drops marks after 1200ms of silence).
    assert!(sent.should_send(&[slot("braum")], at(950)));
    // An empty shop after names is a change too.
    assert!(sent.should_send(&[], at(1000)));
    assert!(!sent.should_send(&[], at(1100)));
}

#[test]
fn shop_splits_two_cards_read_as_one_line() {
    use crate::augment_scanner::BoardOcrLine;
    use crate::round_tracker::ocr::extract_shop_slots;
    let at = |text: &str, x: f64, w: f64| BoardOcrLine { text: text.into(), x, y: 0.975, w, h: 0.02, confidence: 1.0 };
    // From a live read: Varus and Sett came back as one line between Kayn and Jax.
    let lines = vec![
        at("Katarina", 0.27, 0.05),
        at("Kayn", 0.37, 0.03),
        at("•1 Varus 91 Sett", 0.45, 0.22),
        at("Jax", 0.67, 0.02),
        at("Twisted Fate", 0.75, 0.07),
    ];
    let slots = extract_shop_slots(&lines);
    let tokens: Vec<&str> = slots.iter().map(|s| s.token.as_str()).collect();
    assert_eq!(tokens, vec!["katarina", "kayn", "varus", "sett", "jax", "twistedfate"]);
    // Each part sits over its own card, in order.
    let varus = slots.iter().find(|s| s.token == "varus").unwrap();
    let sett = slots.iter().find(|s| s.token == "sett").unwrap();
    assert!(varus.x > 0.45 && varus.x < sett.x && sett.x < 0.67, "{varus:?} {sett:?}");
    // A cost number before a single name is not a split.
    let one = extract_shop_slots(&[at("• 1 Varus", 0.45, 0.06)]);
    assert_eq!(one.len(), 1);
    assert_eq!(one[0].token, "varus");
}

#[test]
fn shop_slot_drops_a_cost_read_onto_the_end_of_the_name() {
    let lines = vec![line("Gnar", 0.25, 0.97), line("Varus 0 1", 0.66, 0.97)];
    let tokens: Vec<String> = extract_shop_slots(&lines).into_iter().map(|s| s.token).collect();
    assert_eq!(tokens, vec!["gnar", "varus"]);
}
