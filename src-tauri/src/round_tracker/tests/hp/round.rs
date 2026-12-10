//! Round baseline / result / late-damage retro patches (`resolve_round_hp_and_result`, `apply_self_hp_tick`).

use super::{ocr_tick, self_row};
use crate::round_tracker::sanitize::*;
use crate::round_tracker::ActiveTrackerState;

#[test]
fn loss_persists_across_subsequent_ticks_in_same_stage() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("1-4".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);

    // Tick 1: enter 2-1 planning at 100 HP (UNKNOWN until combat window, not prematurely WIN)
    let mut l1 = self_row(100);
    let (d1, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
    st.last_stage = Some("2-1".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);
    assert_eq!(d1, Some(0));
    assert_eq!(r1, "UNKNOWN");
    assert!(retro1.is_none());

    // Tick 2: combat ends on 2-1, HP drops 100 -> 92
    let mut l2 = self_row(92);
    let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 50_000, Some(92), &mut l2);
    st.last_self_hp = Some(92);
    st.last_lobby_hp.insert("bear1".into(), 92);
    assert_eq!(d2, Some(-8));
    assert_eq!(r2, "LOSS");
    assert_eq!(l2[0].hp_delta, Some(-8));

    // Tick 3: 1s later, still on 2-1 at 92 HP — MUST stay LOSS with delta -8 (NOT overwritten to WIN!)
    let mut l3 = self_row(92);
    let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 51_000, Some(92), &mut l3);
    assert_eq!(d3, Some(-8));
    assert_eq!(r3, "LOSS");
    assert_eq!(l3[0].hp_delta, Some(-8));

    // Tick 4: transition to 2-2 at 92 HP — new baseline is 92, planning starts UNKNOWN
    let mut l4 = self_row(92);
    let (d4, r4, retro4) = resolve_round_hp_and_result(&mut st, "2-2", true, 55_000, Some(92), &mut l4);
    st.last_stage = Some("2-2".into());
    assert_eq!(d4, Some(0));
    assert_eq!(r4, "UNKNOWN");
    assert!(retro4.is_none());

    // Tick 5: after planning + early combat (>= 42s into 2-2) with 0 HP lost -> WIN
    let mut l5 = self_row(92);
    let (d5, r5, _) = resolve_round_hp_and_result(&mut st, "2-2", false, 98_000, Some(92), &mut l5);
    assert_eq!(d5, Some(0));
    assert_eq!(r5, "WIN");
}

#[test]
fn late_damage_after_stage_rollover_retroactively_patches_prev_pvp_round() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-3".into());
    st.stage_start_hp = Some(92);
    st.last_self_hp = Some(92);
    st.stage_start_lobby_hp.insert("bear1".into(), 92);
    st.last_lobby_hp.insert("bear1".into(), 92);

    // Stage flips to 2-4 Carousel before HP OCR refreshes
    let t1 = ocr_tick(&mut st, "2-4", 100_000, 92);
    assert_eq!(t1.result, "CAROUSEL");
    assert!(t1.retro.is_none());

    // 1.5s into 2-4, HP OCR first sees 84 -> held to guard against 1-frame OCR glitches
    let t2 = ocr_tick(&mut st, "2-4", 101_500, 84);
    assert_eq!(t2.result, "CAROUSEL");
    assert_eq!(t2.self_hp, Some(92));
    assert_eq!(t2.hp_delta, Some(0));
    assert!(t2.retro.is_none());

    // 2.5s into 2-4 (only 1000ms later, still inside Swift's 1.2s cache) -> MUST STILL HOLD!
    let t2b = ocr_tick(&mut st, "2-4", 102_500, 84);
    assert_eq!(t2b.hp_delta, Some(0));
    assert!(t2b.retro.is_none(), "must not confirm within 1.2s Swift OCR cache window");

    // 3.0s into 2-4 (1500ms after first seeing 84, strictly past 1.2s cache) -> retroactively patches 2-3 to LOSS (-8)!
    let t3 = ocr_tick(&mut st, "2-4", 103_000, 84);
    assert_eq!(t3.result, "CAROUSEL");
    assert_eq!(t3.hp_delta, Some(0)); // 2-4 baseline advanced cleanly to 84
    let patch = t3.retro.expect("2-3 must be retroactively patched to LOSS after independent OCR confirmation");
    assert_eq!(patch.stage, "2-3");
    assert_eq!(patch.result, "LOSS");
    assert_eq!(patch.self_hp, 84);
    assert_eq!(patch.hp_delta, -8);
}

#[test]
fn single_frame_ocr_glitch_does_not_cause_false_loss_or_retro_patch() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-1".into());
    st.stage_start_hp = Some(80);
    st.last_self_hp = Some(80);
    st.stage_start_lobby_hp.insert("bear1".into(), 80);
    st.last_lobby_hp.insert("bear1".into(), 80);

    // Enter 2-2 at 80 HP
    ocr_tick(&mut st, "2-2", 50_000, 80);

    // 1-frame downward glitch to 72 at 51.5s, even returned from cache at 52.5s -> must NOT patch 2-1 or mark 2-2 LOSS
    let t2 = ocr_tick(&mut st, "2-2", 51_500, 72);
    assert_eq!(t2.hp_delta, Some(0));
    assert_eq!(t2.result, "UNKNOWN");
    assert!(t2.retro.is_none());

    let t2b = ocr_tick(&mut st, "2-2", 52_500, 72);
    assert_eq!(t2b.hp_delta, Some(0));
    assert_eq!(t2b.result, "UNKNOWN");
    assert!(t2b.retro.is_none());

    // Next fresh OCR tick recovers to 80 HP -> stays UNKNOWN during planning
    let t3 = ocr_tick(&mut st, "2-2", 53_000, 80);
    assert_eq!(t3.hp_delta, Some(0));
    assert_eq!(t3.result, "UNKNOWN");
    assert!(t3.retro.is_none());

    // 1-frame upward glitch to 95 during planning (even cached 1s later) -> must NOT raise baseline to 95
    ocr_tick(&mut st, "2-2", 60_000, 95);
    ocr_tick(&mut st, "2-2", 61_000, 95);
    // Next fresh tick back to 80 after 42s -> must STILL be WIN (0), NOT LOSS (-15)!
    let t5 = ocr_tick(&mut st, "2-2", 93_000, 80);
    assert_eq!(t5.hp_delta, Some(0));
    assert_eq!(t5.result, "WIN");
}

#[test]
fn lost_pve_round_damage_settles_on_the_pve_round_not_the_next_pvp_round() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-6".into());
    st.stage_start_hp = Some(60);
    st.last_self_hp = Some(60);

    ocr_tick(&mut st, "2-7", 40_000, 60);
    // Lost to the krugs: 60 -> 55 shows up ~3s into 3-1 (confirmed after 1.3s)
    let enter = ocr_tick(&mut st, "3-1", 80_000, 60);
    assert!(enter.retro.is_none());
    ocr_tick(&mut st, "3-1", 81_500, 55);
    let confirmed = ocr_tick(&mut st, "3-1", 83_000, 55);
    let patch = confirmed.retro.expect("2-7 must carry its own PvE damage");
    assert_eq!(patch.stage, "2-7");
    assert_eq!(patch.result, "PVE");
    assert_eq!(patch.hp_delta, -5);
    assert_eq!(confirmed.hp_delta, Some(0));
    assert_eq!(confirmed.result, "UNKNOWN");

    // 3-1 is then won without losing HP: WIN, not a leftover LOSS -5
    let late = ocr_tick(&mut st, "3-1", 80_000 + 60_000, 55);
    assert_eq!(late.hp_delta, Some(0));
    assert_eq!(late.result, "WIN");
}

#[test]
fn rounds_spectated_after_confirmed_death_are_eliminated_not_win() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("5-1".into());
    st.stage_start_hp = Some(6);
    st.last_self_hp = Some(6);
    st.stage_entered_at_ms = 0;

    // Die in 5-1 combat: 0 HP confirmed (>= 1.3s apart)
    ocr_tick(&mut st, "5-1", 40_000, 0);
    let death = ocr_tick(&mut st, "5-1", 41_500, 0);
    assert_eq!(death.self_hp, Some(0));
    assert_eq!(death.result, "LOSS");

    // Keep spectating: 5-2 and the PvE 5-7 are not yours to win
    ocr_tick(&mut st, "5-2", 50_000, 0);
    let spectated = ocr_tick(&mut st, "5-2", 50_000 + 60_000, 0);
    assert_eq!(spectated.result, "ELIMINATED");
    assert_eq!(spectated.hp_delta, Some(0));
    // An opponent's HP adopted as yours can never revive you
    let revived = ocr_tick(&mut st, "5-2", 50_000 + 61_000, 38);
    assert_eq!(revived.self_hp, Some(0));
    assert_eq!(revived.result, "ELIMINATED");
    assert_eq!(st.last_alive_stage.as_deref(), None);
}

#[test]
fn pre_combat_heal_augment_then_loss_still_records_loss() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("1-4".into());
    st.last_self_hp = Some(100);
    st.last_lobby_hp.insert("bear1".into(), 100);

    // Enter 2-1 at 100 HP
    let mut l1 = self_row(100);
    resolve_round_hp_and_result(&mut st, "2-1", true, 10_000, Some(100), &mut l1);
    st.last_stage = Some("2-1".into());

    // Pick Tiny Titans (+30 HP) during 2-1 planning -> confirmed after >= 1.3s independent OCR
    let mut l2 = self_row(130);
    resolve_round_hp_and_result(&mut st, "2-1", false, 18_000, Some(130), &mut l2);
    st.last_self_hp = Some(130);
    let mut l2b = self_row(130);
    let (d2, r2, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 19_500, Some(130), &mut l2b);
    assert_eq!(d2, Some(0));
    assert_eq!(r2, "UNKNOWN");

    // Lose combat on 2-1 -> 122 HP (-8)
    let mut l3 = self_row(122);
    let (d3, r3, _) = resolve_round_hp_and_result(&mut st, "2-1", false, 55_000, Some(122), &mut l3);
    assert_eq!(d3, Some(-8));
    assert_eq!(r3, "LOSS");
}

#[test]
fn ocr_pipeline_retroactive_loss_confirms_without_livelock() {
    // End-to-end test combining sanitize_self_hp + resolve_round_hp_and_result
    // to prove late damage after stage rollover confirms once (1300ms) instead of livelocking.
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("2-3".into());
    st.stage_start_hp = Some(92);
    st.last_self_hp = Some(92);
    st.stage_start_lobby_hp.insert("bear1".into(), 92);
    st.last_lobby_hp.insert("bear1".into(), 92);

    // Tick 1: stage flips to 2-4 Carousel at 92 HP
    let hp1 = sanitize_self_hp(&mut st, "2-4", 100_000, Some(92));
    let mut l1 = self_row(hp1.unwrap());
    let (_, r1, retro1) = resolve_round_hp_and_result(&mut st, "2-4", true, 100_000, hp1, &mut l1);
    st.last_stage = Some("2-4".into());
    st.last_self_hp = hp1;
    assert_eq!(r1, "CAROUSEL");
    assert!(retro1.is_none());

    // Tick 2 (101.0s): OCR first sees 84 -> sanitize holds at 92
    let hp2 = sanitize_self_hp(&mut st, "2-4", 101_000, Some(84));
    assert_eq!(hp2, Some(92));
    let mut l2 = self_row(hp2.unwrap());
    let (_, _, retro2) = resolve_round_hp_and_result(&mut st, "2-4", false, 101_000, hp2, &mut l2);
    st.last_self_hp = hp2;
    assert!(retro2.is_none());

    // Tick 3 (102.0s, <1300ms): still held at 92 (protects against 1.2s Swift cache glitch)
    let hp3 = sanitize_self_hp(&mut st, "2-4", 102_000, Some(84));
    assert_eq!(hp3, Some(92));
    let mut l3 = self_row(hp3.unwrap());
    let (_, _, retro3) = resolve_round_hp_and_result(&mut st, "2-4", false, 102_000, hp3, &mut l3);
    st.last_self_hp = hp3;
    assert!(retro3.is_none());

    // Tick 4 (102.5s, >=1300ms): sanitize confirms 84 -> immediately patches 2-3 to LOSS (-8)
    let hp4 = sanitize_self_hp(&mut st, "2-4", 102_500, Some(84));
    assert_eq!(hp4, Some(84));
    let mut l4 = self_row(hp4.unwrap());
    let (d4, r4, retro4) = resolve_round_hp_and_result(&mut st, "2-4", false, 102_500, hp4, &mut l4);
    st.last_self_hp = hp4;
    assert_eq!(r4, "CAROUSEL");
    assert_eq!(d4, Some(0));
    let patch = retro4.expect("2-3 must be retroactively patched immediately once sanitize_self_hp confirms");
    assert_eq!(patch.stage, "2-3");
    assert_eq!(patch.self_hp, 84);
    assert_eq!(patch.hp_delta, -8);
    assert_eq!(st.last_self_hp, Some(84));
    assert_eq!(st.stage_start_hp, Some(84));
}

#[test]
fn stale_self_hp_carried_from_last_frame_does_not_keep_you_alive() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("5-1".into());
    st.stage_start_hp = Some(8);
    st.last_self_hp = Some(8);
    st.last_alive_stage = Some("5-1".into());

    // 5-2: your row has no HP digits anymore; the snapshot only carries last frame's 8
    let mut lobby = self_row(8);
    apply_self_hp_tick(&mut st, "5-2", true, 50_000, Some(8), false, false, &mut lobby);
    st.last_stage = Some("5-2".into());
    assert_eq!(st.last_alive_stage.as_deref(), Some("5-1"));

    // A frame that really reads your HP does advance it
    let mut lobby = self_row(8);
    apply_self_hp_tick(&mut st, "5-2", false, 51_000, Some(8), false, true, &mut lobby);
    assert_eq!(st.last_alive_stage.as_deref(), Some("5-2"));
}

#[test]
fn late_damage_within_retro_window_still_patches_prev_stage() {
    let mut st = ActiveTrackerState::default();
    st.last_stage = Some("3-1".into());
    st.stage_start_hp = Some(70);
    st.last_self_hp = Some(70);
    resolve_round_hp_and_result(&mut st, "3-2", true, 100_000, Some(70), &mut self_row(70));
    st.last_stage = Some("3-2".into());
    // Confirmed 6.5s into 3-2: still inside the 8s late-damage window
    let (d, _, retro) = resolve_round_hp_and_result(&mut st, "3-2", false, 106_500, Some(58), &mut self_row(58));
    assert_eq!(d, Some(0));
    let patch = retro.expect("6.5s late damage must still patch 3-1");
    assert_eq!(patch.stage, "3-1");
    assert_eq!(patch.hp_delta, -12);
}

#[test]
fn midgame_bad_first_hp_read_rebases_stage_start() {
    // First tracked frame mid-game reads 10, the confirmed value is 85
    let mut st = ActiveTrackerState::default();
    resolve_round_hp_and_result(&mut st, "4-1", true, 200_000, Some(10), &mut self_row(10));
    let (d, _, _) = resolve_round_hp_and_result(&mut st, "4-1", false, 202_000, Some(85), &mut self_row(85));
    assert_eq!(d, Some(0));
    assert_eq!(st.stage_start_hp, Some(85));
}
