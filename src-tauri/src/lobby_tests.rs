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
