use super::*;

const MATCH: [(&str, f64); 6] =
    [("1-1", 58.3), ("1-2", 70.0), ("1-3", 103.7), ("2-1", 171.2), ("2-2", 262.0), ("2-3", 300.0)];

fn shown(at: f64) -> Option<String> {
    MATCH.iter().rev().find(|(_, start)| at >= *start).map(|(s, _)| s.to_string())
}

fn assert_found(rounds: &[ReplayRound]) {
    let stages: Vec<&str> = rounds.iter().map(|r| r.stage.as_str()).collect();
    assert_eq!(stages, MATCH.map(|(s, _)| s));
    for (round, (stage, start)) in rounds.iter().zip(MATCH) {
        let late = round.at_ms as f64 / 1000.0 - start;
        assert!((0.0..=PRECISION).contains(&late), "{stage} is {late}s off");
    }
}

#[test]
fn finds_every_round_start() {
    let mut last = 0.0;
    let rounds = find_rounds(330.0, &mut [shown, shown], |p| {
        assert!(p >= last && p <= 1.0);
        last = p;
    });
    assert_found(&rounds);
    assert_eq!(last, 1.0);
}

#[test]
fn does_not_read_inside_a_round() {
    // One round for 20 minutes: 240 steps
    let reads = AtomicUsize::new(0);
    let read = |_| {
        reads.fetch_add(1, Ordering::Relaxed);
        Some("2-1".to_string())
    };
    assert_eq!(find_rounds(1200.0, &mut [read], |_| {}).len(), 1);
    assert!(reads.into_inner() <= 61);
}

#[test]
fn ignores_misread_frames() {
    let read = |at: f64| match at as i64 {
        80 => Some("7-2".into()),  // far ahead, then back
        280 => Some("1-2".into()), // behind
        320 => Some("9-9".into()), // no such round
        325 => Some("8-1".into()), // the last frame: nothing after it proves it wrong
        200..=210 => None,
        _ => shown(at),
    };
    let rounds = find_rounds(330.0, &mut [read, read], |_| {});
    assert_found(&rounds);
}

#[test]
fn a_round_whose_start_is_unreadable_begins_at_its_first_reading() {
    let rounds = find_rounds(330.0, &mut [|at| if (171.0..184.0).contains(&at) { None } else { shown(at) }], |_| {});
    let start = rounds.iter().find(|r| r.stage == "2-1").unwrap().at_ms;
    assert!((184_000..=184_500).contains(&start), "{start}");
}

#[test]
fn a_video_without_a_match_has_no_rounds() {
    assert!(find_rounds(60.0, &mut [|_| None], |_| {}).is_empty());
    assert!(find_rounds(0.0, &mut [|_| None], |_| {}).is_empty());
}

#[test]
fn scanning_again_keeps_the_users_rounds() {
    let round = |stage: &str, at_ms, manual| ReplayRound { stage: stage.into(), at_ms, manual };
    let merged = merge_manual(
        vec![round("1-1", 10, false), round("1-2", 20, false)],
        vec![round("1-1", 5, false), round("1-2", 25, true), round("1-4", 40, true)],
    );
    assert_eq!(merged, vec![round("1-1", 10, false), round("1-2", 25, true), round("1-4", 40, true)]);
}

/// Reads a real recording: REPLAY=/path/to/match.mp4 cargo test --lib real_replay -- --ignored --nocapture
/// Set APP=/path/to/target/debug/hexforge-companion to read text in a helper, as the app does.
#[test]
#[ignore = "needs a recorded match"]
fn real_replay() {
    let path = std::env::var("REPLAY").expect("set REPLAY to a recorded match");
    if let Some(app) = std::env::var_os("APP") {
        crate::ocr_helper::enable(Some(app.into()), &std::env::temp_dir().join("ocr-stuck.txt"));
    }
    let begun = std::time::Instant::now();
    let rounds = scan_video(path.as_ref(), |_| {}).unwrap();
    for r in &rounds {
        println!("{} {:.2}", r.stage, r.at_ms as f64 / 1000.0);
    }
    println!("{} rounds in {:?}", rounds.len(), begun.elapsed());
    assert!(!rounds.is_empty());
}
