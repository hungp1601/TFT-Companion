use super::line;
use crate::augment_scanner::DamageMeterRow;
use crate::db::UnitDamageEntry;
use crate::round_tracker::unit_damage::*;

fn row(text: &str, y: f64, patch: &str) -> DamageMeterRow {
    DamageMeterRow {
        text: text.to_string(),
        x: 0.936,
        y,
        h: 0.014,
        patch: patch.to_string(),
    }
}

fn entries(values: &[i64]) -> Vec<UnitDamageEntry> {
    values
        .iter()
        .enumerate()
        .map(|(i, d)| UnitDamageEntry { portrait: format!("p{i}"), damage: *d })
        .collect()
}

/// The expanded meter at 2560x1440 (owner "Eddy", header, seven rows 0.0455 apart).
fn screenshot_rows() -> Vec<DamageMeterRow> {
    ["1.666", "1.077", "967", "796", "466", "463", "415"]
        .iter()
        .enumerate()
        .map(|(i, t)| row(t, 0.313 + i as f64 * 0.0455, &format!("p{i}")))
        .collect()
}

#[test]
fn parses_damage_numbers_in_both_locales() {
    assert_eq!(parse_damage_number("967"), Some(967));
    assert_eq!(parse_damage_number("1.666"), Some(1666));
    assert_eq!(parse_damage_number("1,077"), Some(1077));
    assert_eq!(parse_damage_number("12.345"), Some(12345));
    assert_eq!(parse_damage_number("1.66"), None);
    assert_eq!(parse_damage_number("1.6.66"), None);
    assert_eq!(parse_damage_number("abc"), None);
    assert_eq!(parse_damage_number(""), None);
}

#[test]
fn reads_own_damage_meter_rows() {
    let lines = vec![
        line("9", 0.938, 0.180),
        line("Eddy", 0.910, 0.240),
        line("Sát Thương Gây Ra", 0.910, 0.258),
    ];
    let mut rows = screenshot_rows();
    rows.insert(0, row("9", 0.180, "hp")); // the HP badge above the meter
    let got = extract_unit_damage(&lines, &rows, "Eddy").expect("meter rows");
    let values: Vec<i64> = got.iter().map(|e| e.damage).collect();
    assert_eq!(values, vec![1666, 1077, 967, 796, 466, 463, 415]);
    assert_eq!(got[0].portrait, "p0");
}

#[test]
fn ignores_meter_without_header_or_on_scouted_board() {
    let rows = screenshot_rows();
    assert!(extract_unit_damage(&[line("Eddy", 0.910, 0.240)], &rows, "Eddy").is_none());

    let scouting = vec![line("Emo", 0.910, 0.240), line("Damage Dealt", 0.910, 0.258)];
    assert!(extract_unit_damage(&scouting, &rows, "Eddy").is_none());

    let taken = vec![line("Eddy", 0.910, 0.240), line("Sát Thương Nhận Vào", 0.910, 0.258)];
    assert!(extract_unit_damage(&taken, &rows, "Eddy").is_none());
}

#[test]
fn rejects_readings_with_a_missing_or_misread_row() {
    let lines = vec![line("Eddy", 0.910, 0.240), line("Damage Dealt", 0.910, 0.258)];
    // Middle row misread to a higher value
    let rows = vec![row("1.666", 0.313, "a"), row("9.077", 0.3585, "b"), row("967", 0.404, "c")];
    assert!(extract_unit_damage(&lines, &rows, "Eddy").is_none());
    // Middle row not read at all (OCR returned letters, so Swift sent no row)
    let rows = vec![row("1.666", 0.313, "a"), row("967", 0.404, "c")];
    assert!(extract_unit_damage(&lines, &rows, "Eddy").is_none());
    // A number well below the meter does not count as a missing row
    let rows = vec![row("1.666", 0.313, "a"), row("967", 0.3585, "c"), row("55", 0.95, "far")];
    let got = extract_unit_damage(&lines, &rows, "Eddy").unwrap();
    assert_eq!(got.iter().map(|e| e.damage).collect::<Vec<_>>(), vec![1666, 967]);
}

/// Round timeline used below: 4-3 starts at 0 (fight from ~30s), 4-4 starts at 60s.
#[test]
fn keeps_highest_reading_of_a_round() {
    let mut tr = UnitDamageTracker::default();
    sync_stage(&mut tr, "4-3", 0);
    assert_eq!(observe(&mut tr, "4-3", false, entries(&[300, 100]), 35_000).unwrap().0, "4-3");
    assert!(observe(&mut tr, "4-3", false, entries(&[300, 100]), 36_000).is_none());
    // Misread dip is ignored, growth replaces
    assert!(observe(&mut tr, "4-3", false, entries(&[300, 90]), 37_000).is_none());
    let (stage, rows) = observe(&mut tr, "4-3", false, entries(&[900, 400, 50]), 38_000).unwrap();
    assert_eq!(stage, "4-3");
    assert_eq!(rows.len(), 3);
}

#[test]
fn leftover_and_late_readings_stay_on_previous_round() {
    let mut tr = UnitDamageTracker::default();
    sync_stage(&mut tr, "4-3", 0);
    observe(&mut tr, "4-3", false, entries(&[900, 400]), 50_000);
    sync_stage(&mut tr, "4-4", 60_000);
    // Planning of 4-4 still shows 4-3's final meter
    assert!(observe(&mut tr, "4-4", false, entries(&[900, 400]), 62_000).is_none());
    // Last hits of 4-3 landing right after the rollover
    let (stage, _) = observe(&mut tr, "4-4", false, entries(&[950, 420]), 63_000).unwrap();
    assert_eq!(stage, "4-3");
    // Planning drags on past the window: same leftover still ignored
    assert!(observe(&mut tr, "4-4", false, entries(&[950, 420]), 85_000).is_none());
    // 4-4 fight starts from zero
    let (stage, rows) = observe(&mut tr, "4-4", false, entries(&[40, 10]), 92_000).unwrap();
    assert_eq!(stage, "4-4");
    assert_eq!(rows[0].damage, 40);
}

#[test]
fn meter_opened_only_after_the_fight_ends() {
    // Seen right as the fight ends, label still 4-3: it is 4-3's
    let mut tr = UnitDamageTracker::default();
    sync_stage(&mut tr, "4-2", 0);
    sync_stage(&mut tr, "4-3", 60_000);
    let (stage, _) = observe(&mut tr, "4-3", false, entries(&[1666, 1077]), 110_000).unwrap();
    assert_eq!(stage, "4-3");

    // First seen in 4-4's planning (4-3 never read): still 4-3's, not 4-4's
    let mut tr = UnitDamageTracker::default();
    sync_stage(&mut tr, "4-3", 60_000);
    sync_stage(&mut tr, "4-4", 120_000);
    let (stage, _) = observe(&mut tr, "4-4", false, entries(&[1666, 1077]), 125_000).unwrap();
    assert_eq!(stage, "4-3");
    assert!(observe(&mut tr, "4-4", false, entries(&[1666, 1077]), 126_000).is_none());
}

#[test]
fn carousel_shows_only_the_previous_fight() {
    let mut tr = UnitDamageTracker::default();
    sync_stage(&mut tr, "3-7", 0);
    sync_stage(&mut tr, "4-1", 60_000);
    let (stage, _) = observe(&mut tr, "4-1", true, entries(&[800]), 95_000).unwrap();
    assert_eq!(stage, "3-7");
}

#[test]
fn new_combat_replaces_a_leftover_recorded_on_the_wrong_round() {
    let mut tr = UnitDamageTracker::default();
    // Tracker started mid-match: 4-4 is the first stage seen, meter shows 4-3's numbers
    sync_stage(&mut tr, "4-4", 0);
    observe(&mut tr, "4-4", false, entries(&[900, 400]), 1_000);
    // 4-4 fight resets the meter
    let (stage, rows) = observe(&mut tr, "4-4", false, entries(&[60, 20]), 35_000).unwrap();
    assert_eq!(stage, "4-4");
    assert_eq!(rows[0].damage, 60);
}

#[test]
fn writes_are_spaced_out_but_the_last_value_lands() {
    let mut tr = UnitDamageTracker::default();
    let up = |s: &str, v: i64| Some((s.to_string(), entries(&[v])));
    assert_eq!(take_due_writes(&mut tr, up("4-3", 100), 10_000).len(), 1);
    // Climbing every second during combat: held back
    assert!(take_due_writes(&mut tr, up("4-3", 200), 11_000).is_empty());
    assert!(take_due_writes(&mut tr, up("4-3", 300), 12_000).is_empty());
    // Combat over, no new readings: the queued final value is written on a later tick
    let due = take_due_writes(&mut tr, None, 13_000);
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].1[0].damage, 300);
    assert!(take_due_writes(&mut tr, None, 20_000).is_empty());
}

#[test]
fn stage_change_flushes_the_queued_round() {
    let mut tr = UnitDamageTracker::default();
    let up = |s: &str, v: i64| Some((s.to_string(), entries(&[v])));
    take_due_writes(&mut tr, up("4-3", 100), 10_000);
    assert!(take_due_writes(&mut tr, up("4-3", 900), 11_000).is_empty());
    let due = take_due_writes(&mut tr, up("4-4", 20), 11_500);
    assert_eq!(due, vec![("4-3".to_string(), entries(&[900]))]);
}
