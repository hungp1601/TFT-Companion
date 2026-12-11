//! Ledger of the linked player's own ranked rating over time.
//!
//! Riot's match data carries no LP. Each match's LP gain or loss is the rating read after it
//! minus the rating read before it, so the app records the rating whenever it reads it.

use rusqlite::{params, Connection};
use std::collections::HashMap;

/// Snapshots older than this are pruned on insert: match history only reaches back ~20 games.
const KEEP_MS: i64 = 120 * 24 * 3600 * 1000;
/// LP the league lookup may still report as the old value right after a game ends.
const SETTLE_MS: i64 = 30_000;
/// With no earlier ranked game in the list, a "before" reading this old may predate an unseen game.
const MAX_LEAD_MS: i64 = 2 * 3600 * 1000;
/// Larger swings are a season reset or a tier display change, not one game.
const MAX_GAME_SWING: i64 = 150;
const RANKED_QUEUE: i64 = 1100;

pub fn insert_rank_snapshot(
    conn: &Connection,
    puuid: &str,
    taken_at: i64,
    rating: i64,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO rank_snapshots (puuid, taken_at, rating) VALUES (?1, ?2, ?3)",
        params![puuid, taken_at, rating],
    )?;
    conn.execute(
        "DELETE FROM rank_snapshots WHERE taken_at < ?1",
        params![taken_at - KEEP_MS],
    )?;
    Ok(())
}

/// Every snapshot of `puuid`, oldest first.
pub fn load_rank_snapshots(conn: &Connection, puuid: &str) -> Result<Vec<(i64, i64)>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT taken_at, rating FROM rank_snapshots WHERE puuid = ?1 ORDER BY taken_at ASC",
    )?;
    let rows = stmt.query_map(params![puuid], |r| Ok((r.get(0)?, r.get(1)?)))?;
    rows.collect()
}

/// A finished game as the ledger needs it: Riot's `game_datetime` is when it ended.
pub struct LedgerGame<'a> {
    pub match_id: &'a str,
    pub ended_at: i64,
    pub length_secs: i64,
    pub queue_id: i64,
}

/// LP won or lost in each ranked game, from the ratings read around it.
///
/// "Before" is the latest reading between the previous ranked game's end and this game's start;
/// "after" is the latest reading between this game's end (plus a settle delay) and the next ranked
/// game's start. The rating cannot change outside a ranked game, so both readings bracket exactly
/// this game. A game without a reading on either side gets no entry.
pub fn lp_deltas_from_snapshots(games: &[LedgerGame], snaps: &[(i64, i64)]) -> HashMap<String, i64> {
    let mut ranked: Vec<&LedgerGame> = games.iter().filter(|g| g.queue_id == RANKED_QUEUE).collect();
    ranked.sort_by_key(|g| g.ended_at);
    let start_of = |g: &LedgerGame| g.ended_at - g.length_secs.max(0) * 1000;
    let latest_in = |from: i64, to: i64| {
        snaps
            .iter()
            .filter(|(ts, _)| *ts > from && *ts < to)
            .max_by_key(|(ts, _)| *ts)
            .map(|(_, r)| *r)
    };

    let mut out = HashMap::new();
    for (i, g) in ranked.iter().enumerate() {
        let start = start_of(g);
        let prev_end = if i > 0 { ranked[i - 1].ended_at } else { start - MAX_LEAD_MS };
        let next_start = ranked.get(i + 1).map(|n| start_of(n)).unwrap_or(i64::MAX);
        let (Some(before), Some(after)) = (
            latest_in(prev_end, start),
            latest_in(g.ended_at + SETTLE_MS, next_start),
        ) else {
            continue;
        };
        let delta = after - before;
        if delta.abs() <= MAX_GAME_SWING {
            out.insert(g.match_id.to_string(), delta);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;

    fn game(id: &str, ended_at: i64, queue_id: i64) -> LedgerGame<'_> {
        LedgerGame { match_id: id, ended_at, length_secs: 30 * 60, queue_id }
    }

    #[test]
    fn delta_is_reading_after_minus_reading_before() {
        // Game A: 0..30 min, game B: 40..70 min.
        let games = [game("A", 30 * MIN, 1100), game("B", 70 * MIN, 1100)];
        let snaps = [(-1 * MIN, 2050), (35 * MIN, 2090), (75 * MIN, 2070)];
        let d = lp_deltas_from_snapshots(&games, &snaps);
        assert_eq!(d.get("A"), Some(&40));
        assert_eq!(d.get("B"), Some(&-20));
    }

    #[test]
    fn latest_reading_wins_over_a_stale_one_right_after_the_game() {
        let games = [game("A", 30 * MIN, 1100)];
        // 31 min still shows the pre-game value; 33 min has the update.
        let snaps = [(-1 * MIN, 2050), (31 * MIN, 2050), (33 * MIN, 2085)];
        assert_eq!(lp_deltas_from_snapshots(&games, &snaps).get("A"), Some(&35));
    }

    #[test]
    fn reading_after_the_next_ranked_game_is_not_used() {
        // Only readings around B exist: A has no "after" before B starts.
        let games = [game("A", 30 * MIN, 1100), game("B", 70 * MIN, 1100)];
        let snaps = [(-1 * MIN, 2050), (75 * MIN, 2070)];
        let d = lp_deltas_from_snapshots(&games, &snaps);
        assert!(d.get("A").is_none());
        assert!(d.get("B").is_none());
    }

    #[test]
    fn normal_games_do_not_split_the_window_and_get_no_lp() {
        let games = [game("A", 30 * MIN, 1100), game("N", 70 * MIN, 1090)];
        let snaps = [(-1 * MIN, 2050), (75 * MIN, 2060)];
        let d = lp_deltas_from_snapshots(&games, &snaps);
        assert_eq!(d.get("A"), Some(&10));
        assert!(d.get("N").is_none());
    }

    #[test]
    fn oldest_game_needs_a_recent_before_reading() {
        let games = [game("A", 30 * MIN, 1100)];
        // Taken 3 h before the game: an unseen ranked game may sit in between.
        let snaps = [(-180 * MIN, 2050), (35 * MIN, 2090)];
        assert!(lp_deltas_from_snapshots(&games, &snaps).is_empty());
    }

    #[test]
    fn season_reset_sized_jump_is_dropped() {
        let games = [game("A", 30 * MIN, 1100)];
        let snaps = [(-1 * MIN, 2400), (35 * MIN, 1200)];
        assert!(lp_deltas_from_snapshots(&games, &snaps).is_empty());
    }
}
