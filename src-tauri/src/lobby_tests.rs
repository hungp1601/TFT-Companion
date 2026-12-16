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

#[test]
fn tft_log_left_game_marker_detected_only_after_session_start() {
    use super::tft_log::{parse_tft_log_timestamp_ms, text_has_left_game_since};
    let log = "[2026.12.09-05.40.19:709][235]TFT: [Client] TFTPerformanceSubsystem: Scheduled phase garbage collection\n\
[2026.12.09-05.40.21:060][235]TFT: [Client] TFTLobbySubsystem_2147482222: Successfully left game\n";
    let ts = parse_tft_log_timestamp_ms("[2026.12.09-05.40.21:060][235]TFT: x").unwrap();
    // 2026-12-09T05:40:21.060Z
    assert_eq!(ts, 1_796_794_821_060);
    // Session started 05:02:29Z -> the leave belongs to it
    assert!(text_has_left_game_since(log, 1_796_792_549_526));
    // A later session must not inherit an older leave
    assert!(!text_has_left_game_since(log, ts + 1));
    // A won game (server-side end) never logs the marker
    let won = "[2026.12.08-06.31.00:004][362]TFT: Warning: [Client] TFTChronoModuleFacing: ChronoDef[CD_MatchEnd_TacticianVictory19]\n";
    assert!(!text_has_left_game_since(won, 0));
}

#[test]
fn rotated_tft_log_is_reparsed_instead_of_reusing_previous_lobby() {
    use super::tft_log::detect_players_from_log_path;
    let lobby_line = |prefix: &str| {
        let cells: Vec<String> = (0..8)
            .map(|i| format!(r#"{{"cellId":{},"gameName":"{}{}","tagLine":"VN2"}}"#, i, prefix, i))
            .collect();
        format!(
            "teambuilder/v1/tbdGameDtoV1/tft payload '{{\"championSelectState\":{{\"localPlayerCellId\":0,\"cells\":{{\"alliedTeam\":[{}]}}}}}}'\n",
            cells.join(",")
        )
    };
    let dir = std::env::temp_dir().join(format!("hexforge-tftlog-rot-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let log = dir.join("TFT.log");

    // Match A: small log holding lobby A.
    std::fs::write(&log, lobby_line("Old")).unwrap();
    let (a, _) = detect_players_from_log_path(&log, None).expect("lobby A");
    assert!(a.iter().all(|p| p.game_name.starts_with("Old")));

    // Next game process rotates the log; the new one is already longer than the old cursor.
    std::fs::rename(&log, dir.join("TFT-backup-2026.12.10-01.00.00.log")).unwrap();
    let mut fresh = lobby_line("New");
    fresh.push_str(&"[2026.12.10-01.00.01:000][1]TFT: filler\n".repeat(50));
    std::fs::write(&log, fresh).unwrap();
    let (b, _) = detect_players_from_log_path(&log, None).expect("lobby B");
    assert_eq!(b.len(), 8);
    assert!(b.iter().all(|p| p.game_name.starts_with("New")), "stale lobby: {:?}", b);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rotated_tft_backup_logs_are_found_only_when_written_after_session_start() {
    use super::tft_log::backup_logs_modified_since;
    let dir = std::env::temp_dir().join(format!("hexforge-tftlog-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("TFT-backup-2026.12.09-05.40.41.log"), "x").unwrap();
    std::fs::write(dir.join("TFT.log"), "x").unwrap();
    std::fs::write(dir.join("other.log"), "x").unwrap();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let found = backup_logs_modified_since(&dir, now_ms - 60_000);
    assert_eq!(found.len(), 1);
    assert!(found[0].ends_with("TFT-backup-2026.12.09-05.40.41.log"));
    assert!(backup_logs_modified_since(&dir, now_ms + 60_000).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

// Real lines from the standalone macOS client's TFT.log (2026-12-16).
const LOG_LOBBY: &str = "[2026.12.16-08.39.52:695][959]TFT: [Standalone] TFTLobbySubsystem_2147482215: Entering LobbyState[ETFTLobbyState::Matchmaking]\n";
const LOG_LOADING: &str = "[2026.12.16-08.40.41:293][406]LogLoad: LoadMap: 151.106.248.19:7333/Game/Maps/Empty?PlayerKey=\"x\"?game=/Set_19/Modes/BP_Mode_Standard_19.BP_Mode_Standard_19_C\n";
const LOG_IN_GAME: &str = "[2026.12.16-08.44.42:167][538]TFT: [Client] TFTLobbySubsystem_2147482215: Entering LobbyState[ETFTLobbyState::InGame]\n";
const LOG_LEFT: &str = "[2026.12.16-08.52.14:334][ 60]TFT: [Client] TFTLobbySubsystem_2147482215: Successfully left game\n";
const LOG_BOOTSTRAP: &str = "[2026.12.16-08.52.14:367][ 61]LogLoad: LoadMap: /Mode_Bootstrap/Bootstrap?closed\n";
const LOG_FRONTEND: &str = "[2026.12.16-08.52.15:069][ 62]LogLoad: LoadMap: /Game/Maps/Empty?GameModeName=Frontend19\n";
const LOG_SUMMARY: &str = "[2026.12.16-08.52.18:767][113]TFT: [Standalone] TFTLobbySubsystem_2147482215: Entering LobbyState[ETFTLobbyState::EndOfGameSummary]\n";
const LOG_NOISE: &str = "[2026.12.16-08.44.57:463][996]TFT: Warning: [Client] TFTViewSubsystem_2147482234: TransitionOut timed out.\n";

#[test]
fn standalone_match_markers_each_say_in_or_out() {
    use super::tft_log::match_state_in;
    assert_eq!(match_state_in(LOG_LOBBY), Some(false));
    assert_eq!(match_state_in(LOG_LOADING), Some(true), "loading screen counts as the match");
    assert_eq!(match_state_in(LOG_IN_GAME), Some(true));
    assert_eq!(match_state_in(LOG_LEFT), Some(false));
    assert_eq!(match_state_in(LOG_BOOTSTRAP), Some(false));
    assert_eq!(match_state_in(LOG_FRONTEND), Some(false));
    assert_eq!(match_state_in(LOG_SUMMARY), Some(false));
    assert_eq!(match_state_in(LOG_NOISE), None);
}

#[test]
fn standalone_match_state_follows_the_last_marker() {
    use super::tft_log::match_state_in;
    let full_match = [LOG_LOBBY, LOG_LOADING, LOG_NOISE, LOG_IN_GAME, LOG_NOISE].concat();
    assert_eq!(match_state_in(&full_match), Some(true));
    let after_ff = [full_match.as_str(), LOG_LEFT, LOG_BOOTSTRAP, LOG_FRONTEND, LOG_SUMMARY].concat();
    assert_eq!(match_state_in(&after_ff), Some(false));
    // A won game never logs "left game"; going back to the frontend ends it.
    let after_win = [full_match.as_str(), LOG_FRONTEND, LOG_SUMMARY].concat();
    assert_eq!(match_state_in(&after_win), Some(false));
}

#[test]
fn standalone_match_state_reads_incrementally_and_survives_rotation() {
    use super::tft_log::advance_match_state;
    use std::io::Write;
    let dir = std::env::temp_dir().join(format!("hexforge-matchstate-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("TFT.log");
    let append = |s: &str| {
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path).unwrap();
        f.write_all(s.as_bytes()).unwrap();
    };
    let mut cursor = None;

    append(LOG_LOBBY);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(false));
    // A line still being written is not consumed until its newline lands.
    append(&LOG_LOADING[..40]);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(false));
    append(&LOG_LOADING[40..]);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(true));
    append(LOG_NOISE);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(true), "noise keeps the state");
    append(LOG_LEFT);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(false));

    // The client rotates TFT.log: a new file (new inode) is read from its start.
    std::fs::rename(&path, dir.join("TFT-backup.log")).unwrap();
    append(LOG_LOADING);
    assert_eq!(advance_match_state(&path, &mut cursor), Some(true));
    let _ = std::fs::remove_dir_all(&dir);
}
