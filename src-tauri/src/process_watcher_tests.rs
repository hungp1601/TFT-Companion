use super::*;

#[test]
fn test_classify_macos_window_distinguishes_game_and_lobby() {
    assert_eq!(classify_macos_window("TFTClient-Mac-Shipping", ""), (true, false));
    assert_eq!(classify_macos_window("TFTClient", ""), (true, false));
    assert_eq!(
        classify_macos_window("League of Legends", "League of Legends (TM) Client"),
        (true, false)
    );
    assert_eq!(classify_macos_window("LeagueClientUx", "League of Legends"), (false, true));
    // Browser tab with TFT or League in title must NOT trigger game or lobby detection
    assert_eq!(
        classify_macos_window("Google Chrome", "Teamfight Tactics - MetaTFT"),
        (false, false)
    );
    assert_eq!(
        classify_macos_window("Google Chrome", "League of Legends"),
        (false, false)
    );
}

#[test]
fn test_classify_macos_app_bundle_and_name() {
    assert_eq!(
        classify_macos_app("com.riotgames.league.teamfighttactics", "Teamfight Tactics"),
        (true, false)
    );
    assert_eq!(
        classify_macos_app("com.riotgames.LeagueofLegends.GameClient", "League of Legends"),
        (true, false)
    );
    assert_eq!(
        classify_macos_app("com.riotgames.LeagueofLegends.LeagueClientUx", "LeagueClientUx"),
        (false, true)
    );
    assert_eq!(
        classify_macos_app(
            "com.riotgames.LeagueofLegends.Helper",
            "LeagueClientUx Helper (Renderer)"
        ),
        (false, false)
    );
    assert_eq!(
        classify_macos_app("com.google.Chrome", "Google Chrome"),
        (false, false)
    );
}

#[test]
fn test_get_tft_game_window_id_does_not_panic() {
    let _ = get_tft_game_window_id();
}

fn game(id: u32, x: i32) -> TftWindowRect {
    TftWindowRect { x, y: 42, width: 1440, height: 900, window_id: Some(id) }
}

#[test]
fn game_opens_after_lobby_and_reopens_at_identical_bounds() {
    let mut tracker = GameTracker::default();
    assert!(!tracker.update(None));
    assert!(!tracker.update(Some(TftWindowRect { width: 0, ..game(1, 0) })));
    let rect = game(1, -1440);
    assert!(tracker.update(Some(rect)));
    assert_eq!(tracker.attached, Some(rect));
    assert!(!tracker.update(Some(rect)));
    assert!(tracker.update(None));
    assert_eq!(tracker.attached, None);
    assert!(tracker.update(Some(rect)));
    assert!(tracker.update(Some(game(2, -1440))));
}

#[test]
fn space_animation_does_not_move_a_running_overlay_until_stable() {
    let mut tracker = GameTracker::default();
    assert!(tracker.update(Some(game(3, 0))));
    assert!(!tracker.update(Some(game(3, 120))));
    assert!(!tracker.update(Some(game(3, 880))));
    assert_eq!(tracker.attached, Some(game(3, 0)));
    assert!(tracker.update(Some(game(3, 880))));
    assert_eq!(tracker.attached, Some(game(3, 880)));
    assert!(!tracker.update(Some(game(3, 1250))));
    assert!(tracker.update(None));
    assert_eq!(tracker.attached, None);
}

#[test]
fn standalone_tft_app_is_told_apart_from_league_game_client() {
    assert!(is_standalone_tft_app("com.riotgames.league.teamfighttactics", "Teamfight Tactics"));
    assert!(is_standalone_tft_app("", "TFTClient-Mac-Shipping"));
    assert!(!is_standalone_tft_app("com.riotgames.LeagueofLegends.GameClient", "League of Legends"));
    assert!(!is_standalone_tft_app("com.riotgames.LeagueofLegends.LeagueClientUx", "LeagueClientUx"));
}
