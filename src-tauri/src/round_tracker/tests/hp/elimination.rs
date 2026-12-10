//! Elimination, spectating detection and final placement.

use super::eliminated_state;
use crate::round_tracker::sanitize::*;
use crate::round_tracker::session::compute_placement;
use crate::round_tracker::ActiveTrackerState;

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
