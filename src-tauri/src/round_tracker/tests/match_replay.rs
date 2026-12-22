//! A whole real match, replayed in well under a second: the text OCR read off a 720p recording,
//! one frame per second, goes through the same code the live tracker runs, database included.
//! Expected values were read off the recording by eye. Other players' names are made up.

use std::io::Read;

use crate::augment_scanner::BoardOcrLine;
use crate::db;
use crate::round_tracker::ocr::*;
use crate::round_tracker::stage::confirm_stage_candidate;
use crate::round_tracker::{tick, ActiveTrackerState};

const SELF: &str = "bear1#6969";
const SESSION: &str = "replay";

/// (stage, result, your HP after the round)
const ROUNDS: &[(&str, &str, i64)] = &[
    ("1-1", "PVE", 100), ("1-2", "PVE", 100), ("1-3", "PVE", 100), ("1-4", "PVE", 100),
    ("2-1", "LOSS", 96), ("2-2", "WIN", 96), ("2-3", "WIN", 96), ("2-4", "CAROUSEL", 96),
    ("2-5", "WIN", 96), ("2-6", "WIN", 96), ("2-7", "PVE", 96),
    ("3-1", "WIN", 96), ("3-2", "WIN", 96), ("3-3", "LOSS", 88), ("3-4", "CAROUSEL", 88),
    ("3-5", "LOSS", 79), ("3-6", "WIN", 79), ("3-7", "PVE", 79),
    ("4-1", "WIN", 79), ("4-2", "LOSS", 64), ("4-3", "LOSS", 54), ("4-4", "CAROUSEL", 54),
    ("4-5", "LOSS", 43), ("4-6", "WIN", 43), ("4-7", "PVE", 43),
    ("5-1", "WIN", 43), ("5-2", "LOSS", 29), ("5-3", "WIN", 29), ("5-4", "CAROUSEL", 29),
    ("5-5", "LOSS", 11),
];

/// (second, level, gold) on screen at that moment.
const GOLD_AND_LEVEL: &[(i64, i64, i64)] = &[
    (300, 4, 3), (480, 5, 10), (612, 5, 33), (672, 5, 42), (792, 6, 40), (900, 6, 53), (984, 6, 62),
    (1170, 7, 74), (1244, 8, 6), (1300, 8, 1), (1420, 8, 5), (1572, 8, 11), (1640, 8, 0), (1730, 8, 2),
    (1848, 8, 2),
];

fn lobby() -> Vec<String> {
    ["River Fox", "Moon Baker", "Paper Tiger", "Quiet Storm", "Lucky Pebble", "Green Kettle", "Sunny Walrus"]
        .iter()
        .map(|n| format!("{n}#VN2"))
        .chain([SELF.to_string()])
        .collect()
}

fn frames() -> Vec<(i64, Vec<BoardOcrLine>)> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/match_replay/ranked_720p.jsonl.gz");
    let mut text = String::new();
    flate2::read::GzDecoder::new(std::fs::File::open(path).unwrap()).read_to_string(&mut text).unwrap();
    text.lines()
        .map(|l| {
            let (t, lines): (i64, Vec<(String, f64, f64, f64, f64)>) = serde_json::from_str(l).unwrap();
            let lines = lines
                .into_iter()
                .map(|(text, x, y, w, h)| BoardOcrLine { text, x, y, w, h, confidence: 1.0 })
                .collect();
            (t, lines)
        })
        .collect()
}

#[test]
fn a_whole_match_is_recorded_as_it_was_played() {
    let lobby = lobby();
    let conn = db::init_database(":memory:").unwrap();
    db::upsert_round_session(&conn, SESSION, SELF, 0, &lobby).unwrap();
    let mut st = ActiveTrackerState { self_short_name: "bear1".into(), ..Default::default() };
    let mut wrong: Vec<String> = Vec::new();

    for (second, lines) in frames() {
        // Any fixed start: 0 means "never" in the tracker's timestamps
        let now = 1_000_000 + second * 1000;
        let Some(stage) = extract_stage(&lines) else { continue };
        let (lobby_hp, self_hp_read, lobby_read_names) =
            extract_lobby_hp_reading(&lines, &lobby, "bear1", &st.last_lobby_hp, Some(&stage));
        if !confirm_stage_candidate(&mut st, &stage, now) {
            continue;
        }
        let out = tick::apply(&mut st, &stage, now, tick::Reading {
            self_hp: lobby_hp.iter().find(|p| p.is_self).map(|p| p.hp),
            self_hp_exact: false,
            self_hp_read,
            gold: extract_gold(&lines),
            gold_exact: false,
            level: extract_level(&lines),
            level_exact: false,
            streak: extract_streak(&lines),
            shop_tokens: extract_shop_tokens(&lines),
            modal_covering_shop: false,
            opponent: String::new(),
            xp_text: extract_xp(&lines),
            lobby_hp,
            lobby_read_names,
        });
        if let Some(p) = &out.retro_patch {
            db::patch_round_outcome(&conn, SESSION, &p.stage, p.result, Some(p.self_hp), Some(p.hp_delta), &p.lobby_hp)
                .unwrap();
        }
        if out.changed {
            db::upsert_match_round(
                &conn, SESSION, &stage, &out.result, "", out.self_hp, out.hp_delta, out.gold, out.level, "",
                out.roll_count, out.leveled_up, &out.lobby_hp, now,
            )
            .unwrap();
        }
        if let Some(&(_, level, gold)) = GOLD_AND_LEVEL.iter().find(|c| c.0 == second) {
            let got = (st.last_self_level, st.last_self_gold);
            // OCR often sees no text at all in a lone digit: the last value read then stands.
            let gold_ok = got.1.is_some_and(|g| g == gold || (gold < 10 && (g - gold).abs() <= 5));
            if got.0 != Some(level) || !gold_ok {
                wrong.push(format!("{second}s ({stage}): level/gold {got:?}, on screen ({level}, {gold})"));
            }
        }
    }

    let recorded = db::get_round_session_by_id(&conn, SESSION).unwrap().unwrap().rounds;
    for &(stage, result, hp) in ROUNDS {
        match recorded.iter().find(|r| r.stage == stage) {
            Some(r) if r.result == result && r.self_hp == Some(hp) => {}
            Some(r) => wrong.push(format!("{stage}: {} {:?}, played {result} {hp}", r.result, r.self_hp)),
            None => wrong.push(format!("{stage}: not recorded")),
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}

/// Real OCR on one frame of that match, blacked out around the HUD and with made-up names. The
/// lone "1" next to the coin used to be read as 91 gold in a window this small.
#[cfg(target_os = "macos")]
#[test]
fn small_window_hud_is_readable() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/match_replay/hud_720p.png");
    let p = crate::augment_scanner::capture_tft_board_ocr_with_opts(Some(path), None, true, false);
    assert!(p.ok, "{:?}", p.error);
    let lobby = lobby();
    let own_hp = extract_lobby_hp(&p.lines, &lobby, "bear1", &Default::default());
    let read = (
        extract_stage(&p.lines),
        extract_level(&p.lines),
        extract_gold(&p.lines),
        own_hp.iter().find(|s| s.is_self).map(|s| s.hp),
    );
    assert_eq!(read, (Some("5-3".into()), Some(8), Some(1), Some(29)));
}
