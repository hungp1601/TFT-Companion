//! SQLite round patches applied after elimination / misread-0 repair.

use crate::db;

fn conn() -> rusqlite::Connection {
    let conn = db::init_database(":memory:").expect("init in-memory db");
    db::upsert_round_session(&conn, "s", "bear1#6969", 1, &[]).unwrap();
    conn
}

#[test]
fn db_marks_spectated_rounds_eliminated() {
    let conn = conn();
    for (i, stage) in ["5-1", "5-2", "5-3"].iter().enumerate() {
        db::upsert_match_round(&conn, "s", stage, "WIN", "", Some(8), Some(0), None, None, "", 0, false, &[], 10 + i as i64)
            .unwrap();
    }
    let mut stages = db::list_round_stages(&conn, "s").unwrap();
    stages.sort();
    assert_eq!(stages, vec!["5-1", "5-2", "5-3"]);
    db::mark_rounds_eliminated(&conn, "s", &["5-3".to_string()]).unwrap();
    db::patch_round_outcome(&conn, "s", "5-2", "LOSS", Some(0), Some(-8), &[]).unwrap();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let get = |st: &str| sess.rounds.iter().find(|r| r.stage == st).unwrap();
    assert_eq!(get("5-1").result, "WIN");
    assert_eq!((get("5-2").result.as_str(), get("5-2").self_hp), ("LOSS", Some(0)));
    assert_eq!((get("5-3").result.as_str(), get("5-3").self_hp), ("ELIMINATED", Some(0)));
}

#[test]
fn db_never_marks_a_round_with_real_hp_loss_as_spectated() {
    let conn = conn();
    db::upsert_match_round(&conn, "s", "5-3", "LOSS", "", Some(20), Some(-9), None, None, "", 0, false, &[], 10).unwrap();
    db::upsert_match_round(&conn, "s", "5-4", "WIN", "", Some(20), Some(0), None, None, "", 0, false, &[], 11).unwrap();
    db::mark_rounds_eliminated(&conn, "s", &["5-3".to_string(), "5-4".to_string()]).unwrap();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let get = |st: &str| sess.rounds.iter().find(|r| r.stage == st).unwrap();
    assert_eq!((get("5-3").result.as_str(), get("5-3").self_hp), ("LOSS", Some(20)));
    assert_eq!(get("5-4").result, "ELIMINATED");
}

#[test]
fn db_clears_a_misread_elimination() {
    let conn = conn();
    let rows = [("4-3", "WIN", Some(55), Some(0)), ("4-4", "CAROUSEL", Some(0), Some(-55)), ("4-5", "ELIMINATED", Some(0), Some(0))];
    for (i, (stage, result, hp, d)) in rows.iter().enumerate() {
        db::upsert_match_round(&conn, "s", stage, result, "", *hp, *d, None, None, "", 0, false, &[], 10 + i as i64)
            .unwrap();
    }
    let fixes = vec![
        ("4-3".to_string(), "UNKNOWN"),
        ("4-4".to_string(), "CAROUSEL"),
        ("4-5".to_string(), "UNKNOWN"),
    ];
    db::clear_false_elimination(&conn, "s", &fixes).unwrap();
    let sess = db::get_round_session_by_id(&conn, "s").unwrap().unwrap();
    let get = |st: &str| sess.rounds.iter().find(|r| r.stage == st).unwrap();
    // A round with real HP is untouched
    assert_eq!((get("4-3").result.as_str(), get("4-3").self_hp), ("WIN", Some(55)));
    assert_eq!((get("4-4").result.as_str(), get("4-4").self_hp, get("4-4").hp_delta), ("CAROUSEL", None, None));
    assert_eq!((get("4-5").result.as_str(), get("4-5").self_hp), ("UNKNOWN", None));
}
