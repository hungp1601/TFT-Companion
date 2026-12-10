//! `sanitize_self_hp`: OCR glitch holds, big drops / surrenders, late rises, misread-0 restore.

use super::{alive_at, hp_read};
use crate::round_tracker::sanitize::*;
use crate::round_tracker::ActiveTrackerState;

#[test]
fn sanitize_self_hp_blocks_single_frame_39_to_9_glitch_and_confirms_real_heal() {
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(39);

    // Single-frame OCR truncation 39 -> 9 on Stage 5-1 must be held at 39
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 10_000, Some(9)), Some(39));
    // Even 1000ms later (inside Swift 1.2s cache), still held
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 11_000, Some(9)), Some(39));
    // Next fresh frame recovers to 39
    assert_eq!(sanitize_self_hp(&mut st, "5-1", 12_500, Some(39)), Some(39));

    // Real heal (+30 Tiny Titans) confirmed after >= 1300ms
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 20_000, Some(69)), Some(39));
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 21_500, Some(69)), Some(69));
    st.last_self_hp = Some(69);

    // Even a small 1-frame drop (-12 HP) must wait >= 1300ms before being accepted
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 30_000, Some(57)), Some(69));
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 31_000, Some(57)), Some(69));
    assert_eq!(sanitize_self_hp(&mut st, "3-3", 31_500, Some(57)), Some(57));
}

#[test]
fn sanitize_self_hp_rejects_late_game_phantom_rise_after_elimination() {
    // Real 5-2 trace: self at 8 HP dies, sidebar row loses its digits and OCR adopts "38".
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(8);
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 10_000, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 11_500, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 15_000, Some(38)), Some(8));
    // An interleaved genuine reading resets the wait
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 16_000, Some(8)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 17_000, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 30_000, Some(38)), Some(8));
    // From <= 15 HP it is never accepted, however long it stays (you are dead)
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 37_500, Some(38)), Some(8));
    assert_eq!(sanitize_self_hp(&mut st, "5-3", 90_000, Some(38)), Some(8));

    // From a higher HP, a rise held >= 20s is accepted (escape hatch for a bad earlier low read)
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(30);
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 10_000, Some(70)), Some(30));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 25_000, Some(70)), Some(30));
    assert_eq!(sanitize_self_hp(&mut st, "5-2", 30_500, Some(70)), Some(70));

    // Augment rounds (3-2 / 4-2) still accept real heals after the normal 1.3s confirmation
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(40);
    assert_eq!(sanitize_self_hp(&mut st, "4-2", 1_000, Some(70)), Some(40));
    assert_eq!(sanitize_self_hp(&mut st, "4-2", 2_500, Some(70)), Some(70));
}

#[test]
fn carousel_misread_of_zero_never_eliminates_you() {
    // Real match: 55 HP after 4-3, the 4-4 carousel sidebar was read as 0 for the whole round
    let mut st = alive_at(55, "4-3", 0);
    for t in (60_000..100_000).step_by(1_000) {
        assert_eq!(hp_read(&mut st, "4-4", t, 0), Some(55), "t={t}");
    }
}

#[test]
fn surrender_drops_all_hp_once_it_holds() {
    let mut st = alive_at(80, "4-1", 0);
    // 80 -> 0 is more than a stage-4 round can take: held while it might be a misread
    assert_eq!(hp_read(&mut st, "4-2", 30_000, 0), Some(80));
    assert_eq!(hp_read(&mut st, "4-2", 40_000, 0), Some(80));
    // Still 0 after 20s with no roll / level-up: a surrender
    assert_eq!(hp_read(&mut st, "4-2", 50_000, 0), Some(0));
    // Another player's number on your row afterwards is not you healing back
    assert_eq!(hp_read(&mut st, "4-2", 60_000, 37), Some(0));
    assert_eq!(hp_read(&mut st, "4-3", 90_000, 37), Some(0));
}

#[test]
fn big_drop_is_dropped_when_you_keep_playing() {
    let mut st = alive_at(55, "4-4", 0);
    assert_eq!(hp_read(&mut st, "4-5", 30_000, 0), Some(55));
    // You rolled the shop meanwhile: a dead player cannot
    st.last_roll_at_ms = 35_000;
    assert_eq!(hp_read(&mut st, "4-5", 51_000, 0), Some(55));
    // The real reading comes back: no change at all
    assert_eq!(hp_read(&mut st, "4-5", 52_000, 55), Some(55));
}

#[test]
fn ordinary_losses_and_real_deaths_still_go_through_quickly() {
    // 30 HP lost on stage 4 is a plausible round: normal 1.3s confirmation
    let mut st = alive_at(60, "4-1", 0);
    assert_eq!(hp_read(&mut st, "4-2", 30_000, 30), Some(60));
    assert_eq!(hp_read(&mut st, "4-2", 31_500, 30), Some(30));
    // Dying from 12 HP is too
    let mut st = alive_at(12, "5-1", 0);
    assert_eq!(hp_read(&mut st, "5-2", 30_000, 0), Some(12));
    assert_eq!(hp_read(&mut st, "5-2", 31_500, 0), Some(0));
}

#[test]
fn misread_zero_is_undone_when_your_hp_or_play_comes_back() {
    // A 0 that got through anyway (low HP, so it looked like a real death)
    let mut st = alive_at(12, "5-1", 0);
    hp_read(&mut st, "5-2", 30_000, 0);
    assert_eq!(hp_read(&mut st, "5-2", 31_500, 0), Some(0));
    // Your old HP is read again: held 3s, then restored and flagged for round repair
    assert_eq!(hp_read(&mut st, "5-2", 33_000, 12), Some(0));
    assert_eq!(hp_read(&mut st, "5-2", 36_500, 12), Some(12));
    assert_eq!(st.hp_restored_since.as_deref(), Some("5-2"));

    // Or you rolled the shop since the 0: the new reading is trusted after 3s
    let mut st = alive_at(12, "5-1", 0);
    hp_read(&mut st, "5-2", 30_000, 0);
    hp_read(&mut st, "5-2", 31_500, 0);
    st.last_roll_at_ms = 40_000;
    assert_eq!(hp_read(&mut st, "5-3", 60_000, 9), Some(0));
    assert_eq!(hp_read(&mut st, "5-3", 63_500, 9), Some(9));
}

#[test]
fn stale_pending_hp_jump_does_not_confirm_a_glitch_after_occlusion() {
    let mut st = ActiveTrackerState::default();
    st.last_self_hp = Some(80);
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 10_000, Some(65)), Some(80));
    // Sidebar occluded for 6s: the >5s-old pending value goes stale
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 16_000, None), None);
    // 1-frame glitch on return must restart the timer instead of confirming immediately
    assert_eq!(sanitize_self_hp(&mut st, "3-2", 16_500, Some(65)), Some(80));
}
