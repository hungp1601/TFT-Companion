use super::*;

#[test]
fn test_recorder_status_and_path_safety() {
    let status = get_status();
    assert_eq!(status.supported, cfg!(target_os = "macos"));
    assert!(!status.replays_dir.is_empty());
    assert_eq!(quality_params(quality_to_code("lite")), (1280, 15, 1_000_000));
    assert_eq!(quality_params(quality_to_code("balanced")), (1280, 24, 1_800_000));
    assert_eq!(quality_params(quality_to_code("high")), (1600, 30, 2_800_000));
    assert!(ensure_inside_replays_dir("/etc/passwd").is_err());
    assert!(ensure_inside_replays_dir("../secret.mp4").is_err());
    let _ = list_replays();
}

/// Drives `auto_step` like the 2s loop does, tracking what is being recorded.
struct Sim {
    st: AutoState,
    suppressed: AtomicU32,
    enabled: bool,
    manual: bool,
    recording: Option<u32>,
    started: Vec<u32>,
    stops: usize,
}

impl Sim {
    fn new(enabled: bool) -> Self {
        Sim {
            st: AutoState::default(),
            suppressed: AtomicU32::new(0),
            enabled,
            manual: false,
            recording: None,
            started: Vec::new(),
            stops: 0,
        }
    }

    fn tick(&mut self, window: Option<u32>) -> &mut Self {
        match auto_step(&mut self.st, self.enabled, self.manual, self.recording, &self.suppressed, || window) {
            AutoAction::Idle => {}
            AutoAction::Start(w) => {
                self.recording = Some(w);
                self.started.push(w);
            }
            AutoAction::Stop => {
                self.recording = None;
                self.manual = false;
                self.stops += 1;
            }
        }
        self
    }

    fn ticks(&mut self, window: Option<u32>, n: usize) -> &mut Self {
        for _ in 0..n {
            self.tick(window);
        }
        self
    }

    /// The overlay button, as `toggle_recording` does it.
    fn press(&mut self, window: Option<u32>) {
        if let Some(rec) = self.recording.take() {
            self.suppressed.store(rec, Ordering::Relaxed);
            self.manual = false;
            self.stops += 1;
        } else if let Some(w) = window {
            self.recording = Some(w);
            self.manual = true;
            self.suppressed.store(0, Ordering::Relaxed);
            self.started.push(w);
        }
    }
}

#[test]
fn surrender_elimination_or_quitting_ends_the_file_when_the_window_closes() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    assert_eq!(sim.started, vec![7]);
    // Surrender / eliminated / Alt+F4 / crash: the game window goes away.
    sim.tick(None);
    assert_eq!(sim.stops, 0, "one missed poll is a flicker, not the end of the match");
    sim.tick(None);
    assert_eq!(sim.stops, 1);
    assert_eq!(sim.recording, None);
    sim.ticks(None, 5);
    assert_eq!(sim.started, vec![7], "lobby after the match does not start a new file");
}

#[test]
fn a_brief_window_flicker_does_not_split_the_match() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2).tick(None).ticks(Some(7), 3);
    assert_eq!((sim.started.len(), sim.stops), (1, 0));
}

#[test]
fn reconnecting_after_a_crash_records_the_new_window_in_a_new_file() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    // The game crashed and the player reconnected quickly: a new window id, never a gap.
    sim.ticks(Some(9), 2);
    assert_eq!(sim.stops, 1, "the dead window's recording is closed");
    sim.ticks(Some(9), 2);
    assert_eq!(sim.started, vec![7, 9]);
}

#[test]
fn manual_stop_holds_auto_record_off_until_the_next_match() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    sim.press(Some(7));
    sim.ticks(Some(7), 10);
    assert_eq!(sim.started, vec![7], "no auto restart in the match the user stopped");
    // Surrender, back to lobby, next match.
    sim.ticks(None, 2).ticks(Some(8), 2);
    assert_eq!(sim.started, vec![7, 8]);
}

#[test]
fn manual_stop_then_next_match_without_a_lobby_gap_still_records() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    sim.press(Some(7));
    sim.ticks(Some(8), 2);
    assert_eq!(sim.started, vec![7, 8]);
}

#[test]
fn manual_recording_with_auto_off_runs_until_the_match_ends() {
    let mut sim = Sim::new(false);
    sim.ticks(Some(7), 3);
    assert!(sim.started.is_empty());
    sim.press(Some(7));
    sim.ticks(Some(7), 10);
    assert_eq!((sim.recording, sim.stops), (Some(7), 0), "auto-off does not cut a manual recording");
    sim.ticks(None, 2);
    assert_eq!((sim.recording, sim.stops), (None, 1));
    sim.ticks(Some(8), 3);
    assert_eq!(sim.started, vec![7], "auto is still off for the next match");
}

#[test]
fn turning_auto_off_stops_an_auto_recording_right_away() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    sim.enabled = false;
    sim.tick(Some(7));
    assert_eq!(sim.stops, 1);
}

#[test]
fn auto_off_and_idle_never_queries_the_game_window() {
    let mut st = AutoState::default();
    let sup = AtomicU32::new(0);
    let action = auto_step(&mut st, false, false, None, &sup, || panic!("window queried while idle"));
    assert_eq!(action, AutoAction::Idle);
}

#[test]
fn recording_starts_at_the_loading_screen_within_two_polls() {
    // The game window appears with the loading screen (player cards).
    let mut sim = Sim::new(true);
    sim.tick(Some(7));
    assert!(sim.started.is_empty(), "one sighting could be a flicker");
    sim.tick(Some(7));
    assert_eq!(sim.started, vec![7], "recording runs from ~4s into the loading screen");
}

#[test]
fn standalone_client_same_window_two_matches_two_files() {
    // The standalone app keeps window 7 from lobby to match and back; between matches the
    // log says "lobby", so the match window reads None.
    let mut sim = Sim::new(true);
    sim.ticks(None, 5); // lobby, window open but not a match
    assert!(sim.started.is_empty(), "nothing recorded in the lobby");
    sim.ticks(Some(7), 10); // match 1 (loading screen onward)
    sim.ticks(None, 3); // FF, back to the lobby
    assert_eq!((sim.started.len(), sim.stops), (1, 1));
    sim.ticks(Some(7), 3); // match 2, same window
    assert_eq!(sim.started, vec![7, 7]);
}

#[test]
fn standalone_client_manual_stop_does_not_block_the_next_match() {
    let mut sim = Sim::new(true);
    sim.ticks(Some(7), 2);
    sim.press(Some(7));
    sim.ticks(Some(7), 5);
    assert_eq!(sim.started, vec![7]);
    sim.ticks(None, 2).ticks(Some(7), 2); // lobby, then the next match in the same window
    assert_eq!(sim.started, vec![7, 7]);
}
