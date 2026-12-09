use super::*;

#[test]
fn parse_tbd_payload_recovers_all_8_players_with_fallback_names_and_prefers_full_lobby() {
    let full_line = r#"teambuilder/v1/tbdGameDtoV1/tft payload '{"championSelectState":{"localPlayerCellId":7,"cells":{"alliedTeam":[{"cellId":0,"gameName":"P1","tagLine":"VN2"},{"cellId":1,"gameName":"P2","tagLine":"VN2"},{"cellId":2,"gameName":"P3","tagLine":"VN2"},{"cellId":3,"gameName":"P4","tagLine":"VN2"},{"cellId":4,"gameName":"P5","tagLine":"VN2"},{"cellId":5,"gameName":"P6","tagLine":"VN2"},{"cellId":6,"gameName":"","summonerName":"P7Fallback#VN2"},{"cellId":7,"gameName":"bear1","tagLine":"6969"}]}}}'"#;
    let partial_late_line = r#"teambuilder/v1/tbdGameDtoV1/tft payload '{"championSelectState":{"localPlayerCellId":7,"cells":{"alliedTeam":[{"cellId":0,"gameName":"P1","tagLine":"VN2"},{"cellId":1,"gameName":"P2","tagLine":"VN2"},{"cellId":2,"gameName":"P3","tagLine":"VN2"},{"cellId":3,"gameName":"P4","tagLine":"VN2"},{"cellId":4,"gameName":"P5","tagLine":"VN2"},{"cellId":5,"gameName":"P6","tagLine":"VN2"},{"cellId":7,"gameName":"bear1","tagLine":"6969"}]}}}'"#;
    let log = format!("{}\n{}\n", full_line, partial_late_line);

    let players = parse_tbd_payload_from_text(&log, Some("bear1#6969")).expect("parsed 8 players");
    assert_eq!(players.len(), 8);
    assert!(players.iter().any(|p| p.game_name == "P7Fallback" && p.tag_line == "VN2"));
    assert!(players.iter().any(|p| p.game_name == "bear1" && p.is_self));
}
