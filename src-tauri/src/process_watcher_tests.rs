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
