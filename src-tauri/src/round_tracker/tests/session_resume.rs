//! Picking a match's session up again after the app restarts mid-match.

use crate::db;
use crate::round_tracker::live_client::LiveClientSnapshot;
use crate::round_tracker::session::{replace_stale_lobby, resume_state, RESUME_WITHIN_MS};
use crate::round_tracker::ActiveTrackerState;

const LOBBY: [&str; 8] = [
    "bear1#6969", "maikacute#vn2", "linh xidda#vn2", "Style Of Me#vn2",
    "cheese n chill#vn2", "Hiền Thuận#vn2", "Vinzi#vn2", "Shigetora#vn2",
];

fn lobby() -> Vec<String> {
    LOBBY.iter().map(|s| s.to_string()).collect()
}

/// A match tracked up to 3-3 (recorded at 1000..), as the DB holds it when the app restarts.
fn conn_with_match() -> rusqlite::Connection {
    let conn = db::init_database(":memory:").expect("init in-memory db");
    db::upsert_round_session(&conn, "s", "bear1#6969", 1, &lobby()).unwrap();
    let rounds = [
        ("3-1", "WIN", Some(85), Some(41), Some(5)),
        ("3-2", "LOSS", Some(74), None, Some(5)),
        ("3-3", "UNKNOWN", Some(74), Some(66), None),
    ];
    for (i, (stage, result, hp, gold, lv)) in rounds.iter().enumerate() {
        let lobby_hp = vec![db::LobbyHpSnapshot {
            name: "maikacute".into(),
            hp: 60,
            hp_delta: None,
            is_self: false,
            eliminated: false,
        }];
        db::upsert_match_round(&conn, "s", stage, result, "", *hp, Some(0), *gold, *lv, "", 0, false, &lobby_hp, 1000 + i as i64)
            .unwrap();
    }
    conn
}

#[test]
fn finds_the_open_session_only_while_its_last_round_is_recent() {
    let conn = conn_with_match();
    assert_eq!(db::latest_open_round_session_id(&conn, 1002).unwrap().as_deref(), Some("s"));
    assert_eq!(db::latest_open_round_session_id(&conn, 1003).unwrap(), None, "stale");
    db::finish_round_session(&conn, "s", 2000, Some(4)).unwrap();
    assert_eq!(db::latest_open_round_session_id(&conn, 0).unwrap(), None, "finished");
    assert!(RESUME_WITHIN_MS >= 5 * 60_000);
}

#[test]
fn resumes_where_the_match_left_off() {
    let conn = conn_with_match();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let st = resume_state(&sess, &lobby(), "bear1#6969").expect("same match");
    assert_eq!(st.session_id.as_deref(), Some("s"));
    assert!(st.session_persisted);
    assert_eq!(st.last_stage.as_deref(), Some("3-3"));
    assert_eq!(st.stage_entered_at_ms, 1001, "3-3 began when 3-2 last changed, not at the restart");
    assert_eq!((st.last_self_hp, st.stage_start_hp), (Some(74), Some(74)));
    assert_eq!(st.last_self_gold, Some(66));
    assert_eq!(st.last_self_level, Some(5), "latest level read, not the missing one");
    assert_eq!(st.last_lobby_hp.get("maikacute"), Some(&60));
    assert_eq!(st.round_results.get("3-1").map(String::as_str), Some("WIN"));
    assert_eq!(st.self_short_name, "bear1");
}

#[test]
fn does_not_resume_another_account_or_another_lobby() {
    let conn = conn_with_match();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    assert!(resume_state(&sess, &lobby(), "someone else#vn2").is_none());
    let other: Vec<String> = (0..8).map(|i| format!("stranger{i}#vn2")).collect();
    assert!(resume_state(&sess, &other, "bear1#6969").is_none());
    // Roster not read yet after the restart: the same account carries on.
    assert!(resume_state(&sess, &[], "bear1#6969").is_some());
}

fn live(self_riot_id: &str, lobby_players: Vec<String>) -> LiveClientSnapshot {
    LiveClientSnapshot { self_riot_id: self_riot_id.into(), lobby_players, self_hp: None, gold: None, level: None }
}

#[test]
fn a_session_opened_in_the_menu_takes_the_next_match_and_its_account() {
    let next: Vec<String> = ["Eddy#hehe", "a#1", "b#1", "c#1", "d#1", "e#1", "f#1", "g#1"].map(String::from).into();
    let opened = || ActiveTrackerState {
        self_riot_id: "bear1#6969".into(),
        self_short_name: "bear1".into(),
        lobby_players: lobby(),
        ..Default::default()
    };

    let mut st = opened();
    assert!(!replace_stale_lobby(&mut st, &live("bear1#6969", lobby())), "still the same lobby");
    assert!(!replace_stale_lobby(&mut st, &live("Eddy#hehe", Vec::new())), "no lobby read");
    assert!(replace_stale_lobby(&mut st, &live("Eddy#hehe", next.clone())));
    assert_eq!((st.self_riot_id.as_str(), st.self_short_name.as_str()), ("Eddy#hehe", "Eddy"));
    assert_eq!(st.lobby_players, next);

    let mut playing = ActiveTrackerState { last_stage: Some("2-1".into()), ..opened() };
    assert!(!replace_stale_lobby(&mut playing, &live("Eddy#hehe", next)), "a match with rounds is closed instead");
    assert_eq!(playing.self_riot_id, "bear1#6969");
}
