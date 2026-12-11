use super::{line, line_h};
use crate::round_tracker::hidden_players::*;

fn roster() -> Vec<String> {
    ["Influencer#2411", "M0neSSy#tft", "DL Immortal God#126", "bear1#6969", "Tanior06#1401", "Louchtus#94543"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

/// Sidebar as TFT draws it: a name with its HP to the right; yours has an enlarged HP and no name.
fn sidebar_with(extra: &[(&str, f64)]) -> Vec<crate::augment_scanner::BoardOcrLine> {
    let mut lines = vec![
        line("Influencer", 0.86, 0.20),
        line("96", 0.93, 0.20),
        line("M0neSSy", 0.86, 0.26),
        line("89", 0.93, 0.26),
        line_h("93", 0.93, 0.32, 0.035),
        line("DL Immortal God", 0.86, 0.38),
        line("77", 0.93, 0.38),
        line("Tanior06", 0.86, 0.44),
        line("61", 0.93, 0.44),
        line("Louchtus", 0.86, 0.50),
        line("69", 0.93, 0.50),
        // Damage Meter and board text far from the name column
        line("Dango", 0.40, 0.60),
        line("1.234", 0.78, 0.30),
    ];
    for (name, y) in extra {
        lines.push(line(name, 0.86, *y));
        lines.push(line("70", 0.93, *y));
    }
    lines
}

#[test]
fn unknown_names_are_sidebar_rows_outside_the_roster() {
    let lines = sidebar_with(&[("Dango", 0.56), ("Featherknight", 0.62)]);
    let names = unknown_sidebar_names(&lines, &roster(), "bear1");
    assert_eq!(names, vec!["Dango".to_string(), "Featherknight".to_string()]);
}

#[test]
fn known_players_typos_and_rows_without_hp_are_not_unknown() {
    let mut lines = sidebar_with(&[]);
    // OCR typo of a roster player
    lines.push(line("Louchtvs", 0.86, 0.56));
    lines.push(line("40", 0.93, 0.56));
    // A name with no HP on its row (tooltip text, header)
    lines.push(line("Hidden", 0.86, 0.70));
    let names = unknown_sidebar_names(&lines, &roster(), "bear1");
    assert!(names.is_empty(), "{names:?}");
}

#[test]
fn merged_name_and_hp_on_one_line_is_read() {
    let mut lines = sidebar_with(&[]);
    lines.push(line("Dango 58", 0.86, 0.56));
    assert_eq!(unknown_sidebar_names(&lines, &roster(), "bear1"), vec!["Dango".to_string()]);
}

#[test]
fn a_hidden_name_joins_the_roster_after_repeated_reads_across_rounds() {
    let mut tr = HiddenPlayerTracker::default();
    let mut lobby = roster();
    let seen = vec!["Dango".to_string()];
    // Many frames, one round: not enough (a one-off overlay could sit there for a whole round)
    for _ in 0..10 {
        assert!(observe_hidden_names(&mut tr, &mut lobby, "bear1", &seen, "2-1").is_empty());
    }
    let added = observe_hidden_names(&mut tr, &mut lobby, "bear1", &seen, "2-2");
    assert_eq!(added, vec!["Dango".to_string()]);
    assert_eq!(lobby.len(), 7);
    assert_eq!(tr.adopted, vec!["Dango".to_string()]);
    // Already on the roster: never added twice
    for _ in 0..5 {
        assert!(observe_hidden_names(&mut tr, &mut lobby, "bear1", &seen, "2-3").is_empty());
    }
    assert_eq!(lobby.len(), 7);
}

#[test]
fn ocr_variants_of_an_adopted_name_are_not_added_again() {
    let mut tr = HiddenPlayerTracker::default();
    let mut lobby = roster();
    for st in ["2-1", "2-1", "2-2", "2-2"] {
        observe_hidden_names(&mut tr, &mut lobby, "bear1", &["Dango".to_string()], st);
    }
    assert_eq!(lobby.len(), 7);
    for st in ["2-3", "2-3", "2-5", "2-5", "2-6"] {
        assert!(observe_hidden_names(&mut tr, &mut lobby, "bear1", &["Dang0".to_string()], st).is_empty());
    }
    assert_eq!(lobby.len(), 7);
}

#[test]
fn the_roster_never_grows_past_eight() {
    let mut tr = HiddenPlayerTracker::default();
    let mut lobby = roster();
    let seen: Vec<String> = ["Dango", "Featherknight", "Poro"].iter().map(|s| s.to_string()).collect();
    for st in ["2-1", "2-1", "2-2", "2-2", "2-3"] {
        observe_hidden_names(&mut tr, &mut lobby, "bear1", &seen, st);
    }
    assert_eq!(lobby.len(), 8);
}

#[test]
fn nothing_is_adopted_without_a_known_roster() {
    let mut tr = HiddenPlayerTracker::default();
    let mut lobby: Vec<String> = Vec::new();
    for st in ["2-1", "2-1", "2-2", "2-2", "2-3"] {
        assert!(observe_hidden_names(&mut tr, &mut lobby, "bear1", &["Dango".to_string()], st).is_empty());
    }
    assert!(lobby.is_empty());
}

#[test]
fn known_roster_size_leaves_out_adopted_names() {
    let mut tr = HiddenPlayerTracker::default();
    let mut lobby = roster();
    for st in ["2-1", "2-1", "2-2", "2-2"] {
        observe_hidden_names(&mut tr, &mut lobby, "bear1", &["Dango".to_string()], st);
    }
    assert_eq!(lobby.len(), 7);
    assert_eq!(known_roster_len(&tr, &lobby), 6);
    // A fuller roster from the lobby sources keeps the adopted stand-in names it lacks
    let merged = merge_roster(&tr, &roster());
    assert_eq!(merged.len(), 7);
    assert!(merged.iter().any(|p| p == "Dango"));
}
