mod rank;
mod replays;
mod rounds;

use rusqlite::{params, Connection};

pub use rank::*;
pub use replays::*;
pub use rounds::*;

/// Initialize the HexForge SQLite database with WAL mode.
/// Path: %LOCALAPPDATA%/HexForge/db/storage.db
pub fn init_database(db_path: &str) -> Result<Connection, rusqlite::Error> {
    let conn = Connection::open(db_path)?;

    conn.execute_batch("
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA cache_size = -8192;
        PRAGMA busy_timeout = 5000;
        PRAGMA temp_store = MEMORY;
    ")?;

    conn.execute_batch("
        CREATE TABLE IF NOT EXISTS players (
            puuid TEXT PRIMARY KEY,
            game_name TEXT NOT NULL,
            tag_line TEXT NOT NULL,
            summoner_id TEXT,
            summoner_level INTEGER DEFAULT 0,
            profile_icon_id INTEGER DEFAULT 0,
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS matches (
            match_id TEXT NOT NULL,
            puuid TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
            game_datetime INTEGER NOT NULL,
            game_length REAL,
            placement INTEGER,
            game_version TEXT,
            tft_set_canonical TEXT,
            queue_id INTEGER,
            companion TEXT,
            traits TEXT,
            units TEXT,
            augments TEXT,
            total_damage_to_players INTEGER,
            last_round INTEGER,
            level INTEGER,
            player_level INTEGER,
            created_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (match_id, puuid)
        );

        CREATE INDEX IF NOT EXISTS idx_matches_puuid_datetime
            ON matches(puuid, game_datetime DESC);
        CREATE INDEX IF NOT EXISTS idx_matches_placement
            ON matches(puuid, placement);

        CREATE TABLE IF NOT EXISTS augments_dict (
            api_name TEXT PRIMARY KEY,
            name_en TEXT NOT NULL DEFAULT '',
            name_vi TEXT NOT NULL DEFAULT '',
            name_ko TEXT NOT NULL DEFAULT '',
            desc_en TEXT NOT NULL DEFAULT '',
            desc_vi TEXT NOT NULL DEFAULT '',
            desc_ko TEXT NOT NULL DEFAULT '',
            icon TEXT NOT NULL DEFAULT '',
            tier_type TEXT NOT NULL DEFAULT 'Unknown',
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS augment_tiers (
            api_name TEXT PRIMARY KEY,
            tier TEXT NOT NULL,
            stage_2_1 TEXT,
            stage_3_2 TEXT,
            stage_4_2 TEXT,
            category TEXT NOT NULL DEFAULT 'General',
            notes TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'curated',
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS meta_comps (
            cluster_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            tft_set TEXT NOT NULL DEFAULT '',
            units_json TEXT NOT NULL DEFAULT '[]',
            traits_json TEXT NOT NULL DEFAULT '[]',
            builds_json TEXT NOT NULL DEFAULT '[]',
            avg_placement REAL NOT NULL DEFAULT 4.5,
            pick_count INTEGER NOT NULL DEFAULT 0,
            levelling TEXT NOT NULL DEFAULT 'Standard',
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_meta_comps_avg
            ON meta_comps(avg_placement ASC);

        -- Tier lists from other sites (meta_data::sources), one JSON payload per source and section.
        CREATE TABLE IF NOT EXISTS meta_source_tiers (
            source TEXT NOT NULL,
            section TEXT NOT NULL,
            set_number INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            updated_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (source, section)
        );

        CREATE TABLE IF NOT EXISTS meta_items (
            item_name TEXT PRIMARY KEY,
            name_en TEXT NOT NULL DEFAULT '',
            name_vi TEXT NOT NULL DEFAULT '',
            name_ko TEXT NOT NULL DEFAULT '',
            tier TEXT NOT NULL,
            item_type TEXT NOT NULL DEFAULT 'Craftable',
            avg_placement REAL NOT NULL DEFAULT 4.5,
            win_rate REAL NOT NULL DEFAULT 0.0,
            top4_rate REAL NOT NULL DEFAULT 0.0,
            frequency INTEGER NOT NULL DEFAULT 0,
            popular_units_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_meta_items_avg
            ON meta_items(avg_placement ASC);

        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS match_round_sessions (
            session_id TEXT PRIMARY KEY,
            matched_match_id TEXT,
            self_riot_id TEXT NOT NULL DEFAULT '',
            started_at INTEGER NOT NULL,
            ended_at INTEGER,
            final_placement INTEGER,
            lobby_players_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_round_sessions_started
            ON match_round_sessions(started_at DESC);

        CREATE TABLE IF NOT EXISTS match_rounds (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL REFERENCES match_round_sessions(session_id) ON DELETE CASCADE,
            stage TEXT NOT NULL,
            result TEXT NOT NULL DEFAULT 'UNKNOWN',
            opponent TEXT NOT NULL DEFAULT '',
            self_hp INTEGER,
            hp_delta INTEGER,
            self_gold INTEGER,
            self_level INTEGER,
            xp_text TEXT NOT NULL DEFAULT '',
            roll_count INTEGER NOT NULL DEFAULT 0,
            leveled_up INTEGER NOT NULL DEFAULT 0,
            lobby_hp_json TEXT NOT NULL DEFAULT '[]',
            augment_choice_json TEXT NOT NULL DEFAULT '',
            recorded_at INTEGER NOT NULL,
            UNIQUE(session_id, stage)
        );

        CREATE INDEX IF NOT EXISTS idx_match_rounds_session
            ON match_rounds(session_id, recorded_at ASC);

        CREATE TABLE IF NOT EXISTS replay_rounds (
            file_name TEXT PRIMARY KEY,
            rounds_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS rank_snapshots (
            puuid TEXT NOT NULL,
            taken_at INTEGER NOT NULL,
            rating INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_rank_snapshots_puuid
            ON rank_snapshots(puuid, taken_at);
    ")?;

    // Safe migration for existing DBs created before name_en/name_vi/name_ko or round roll/xp/augment columns
    let _ = conn.execute("ALTER TABLE augments_dict ADD COLUMN name_ko TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE augments_dict ADD COLUMN desc_ko TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE meta_items ADD COLUMN name_en TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE meta_items ADD COLUMN name_vi TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE meta_items ADD COLUMN name_ko TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN xp_text TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN roll_count INTEGER NOT NULL DEFAULT 0", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN leveled_up INTEGER NOT NULL DEFAULT 0", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN augment_choice_json TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN unit_damage_json TEXT NOT NULL DEFAULT ''", []);

    // One-time migration: upgrade legacy `matches` single-column PK(match_id) to composite PK(match_id, puuid)
    let matches_pk_cols: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pragma_table_info('matches') WHERE pk > 0",
            [],
            |row| row.get(0),
        )
        .unwrap_or(2);
    if matches_pk_cols == 1 {
        conn.execute("PRAGMA foreign_keys = OFF", [])?;
        let mig_res = conn.execute_batch(
            "BEGIN IMMEDIATE;
             CREATE TABLE matches_v2 (
                 match_id TEXT NOT NULL,
                 puuid TEXT NOT NULL REFERENCES players(puuid) ON DELETE CASCADE,
                 game_datetime INTEGER NOT NULL,
                 game_length REAL,
                 placement INTEGER,
                 game_version TEXT,
                 tft_set_canonical TEXT,
                 queue_id INTEGER,
                 companion TEXT,
                 traits TEXT,
                 units TEXT,
                 augments TEXT,
                 total_damage_to_players INTEGER,
                 last_round INTEGER,
                 level INTEGER,
                 player_level INTEGER,
                 created_at TEXT DEFAULT (datetime('now')),
                 PRIMARY KEY (match_id, puuid)
             );
             INSERT OR IGNORE INTO matches_v2
                 (match_id, puuid, game_datetime, game_length, placement, game_version,
                  tft_set_canonical, queue_id, companion, traits, units, augments,
                  total_damage_to_players, last_round, level, player_level, created_at)
             SELECT match_id, puuid, game_datetime, game_length, placement, game_version,
                    tft_set_canonical, queue_id, companion, traits, units, augments,
                    total_damage_to_players, last_round, level, player_level, created_at
             FROM matches;
             DROP TABLE matches;
             ALTER TABLE matches_v2 RENAME TO matches;
             CREATE INDEX IF NOT EXISTS idx_matches_puuid_datetime ON matches(puuid, game_datetime DESC);
             CREATE INDEX IF NOT EXISTS idx_matches_placement ON matches(puuid, placement);
             COMMIT;",
        );
        if mig_res.is_err() {
            let _ = conn.execute("ROLLBACK", []);
        }
        let _ = conn.execute("PRAGMA foreign_keys = ON", []);
        mig_res?;
    }

    Ok(conn)
}

/// Insert or update a match participant record from TFT match data.
pub fn upsert_match_participant(
    conn: &Connection,
    match_id: &str,
    puuid: &str,
    placement: i64,
    _gold_left: i64,
    last_round: i64,
    level: i64,
    total_damage: i64,
    game_datetime: i64,
    game_length: f64,
    game_version: &str,
    tft_set: &str,
    queue_id: i64,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT OR REPLACE INTO matches
         (match_id, puuid, game_datetime, game_length, placement, game_version,
          tft_set_canonical, queue_id, total_damage_to_players, last_round, level, player_level)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        rusqlite::params![
            match_id, puuid, game_datetime, game_length, placement,
            game_version, tft_set, queue_id, total_damage, last_round, level, level,
        ],
    )?;
    Ok(())
}

/// Insert or update a player without triggering `ON DELETE CASCADE` on `matches`.
pub fn upsert_player(
    conn: &Connection,
    puuid: &str,
    game_name: &str,
    tag_line: &str,
    summoner_id: &str,
    summoner_level: i64,
    profile_icon_id: i64,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO players (puuid, game_name, tag_line, summoner_id, summoner_level, profile_icon_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(puuid) DO UPDATE SET
           game_name = excluded.game_name,
           tag_line = excluded.tag_line,
           summoner_id = CASE WHEN excluded.summoner_id != '' THEN excluded.summoner_id ELSE players.summoner_id END,
           summoner_level = CASE WHEN excluded.summoner_level > 0 THEN excluded.summoner_level ELSE players.summoner_level END,
           profile_icon_id = CASE WHEN excluded.profile_icon_id > 0 THEN excluded.profile_icon_id ELSE players.profile_icon_id END,
           updated_at = datetime('now')",
        rusqlite::params![puuid, game_name, tag_line, summoner_id, summoner_level, profile_icon_id],
    )?;
    Ok(())
}

/// Check if a match already exists in the local DB for a specific player (for cache-check loop).
pub fn match_exists(conn: &Connection, match_id: &str, puuid: &str) -> Result<bool, rusqlite::Error> {
    match conn.query_row(
        "SELECT 1 FROM matches WHERE match_id = ?1 AND puuid = ?2 LIMIT 1",
        rusqlite::params![match_id, puuid],
        |_| Ok(true),
    ) {
        Ok(exists) => Ok(exists),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(false),
        Err(e) => Err(e),
    }
}

/// Delete a player and all associated records: matches and rounds go by cascade.
///
/// `riot_id` (name, tag) also finds what the PUUID cannot: recorded round sessions, and the rows
/// of the same account under another PUUID (Riot and MetaTFT each have their own).
pub fn purge_player(
    conn: &Connection,
    puuid: &str,
    riot_id: Option<(&str, &str)>,
) -> Result<(), rusqlite::Error> {
    conn.execute("PRAGMA foreign_keys = ON", [])?;
    let tx = conn.unchecked_transaction()?;
    let mut puuids = vec![puuid.to_string()];
    if let Some((name, tag)) = riot_id {
        // Compared in Rust: SQLite's lower() only folds ASCII, and names are often Vietnamese.
        let wanted = format!("{}#{}", name, tag).to_lowercase();
        let find = |sql: &str| -> Result<Vec<String>, rusqlite::Error> {
            let mut stmt = tx.prepare(sql)?;
            let rows = stmt
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows
                .into_iter()
                .filter(|(_, id)| id.to_lowercase() == wanted)
                .map(|(key, _)| key)
                .collect())
        };
        puuids.extend(find("SELECT puuid, game_name || '#' || tag_line FROM players")?);
        for sid in find("SELECT session_id, self_riot_id FROM match_round_sessions")? {
            tx.execute("DELETE FROM match_round_sessions WHERE session_id = ?1", params![sid])?;
        }
    }
    for id in &puuids {
        tx.execute("DELETE FROM players WHERE puuid = ?1", params![id])?;
        tx.execute("DELETE FROM rank_snapshots WHERE puuid = ?1", params![id])?;
    }
    tx.commit()
}

/// Read a string setting from `app_settings`.
pub fn get_setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .ok()
}

/// Persist a string setting into `app_settings`.
pub fn set_setting(conn: &Connection, key: &str, value: &str) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, datetime('now'))",
        params![key, value],
    )?;
    Ok(())
}

/// Remove a setting from `app_settings`.
pub fn delete_setting(conn: &Connection, key: &str) -> Result<(), rusqlite::Error> {
    conn.execute("DELETE FROM app_settings WHERE key = ?1", params![key])?;
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_round_sessions_do_not_crowd_out_a_played_match() {
        let conn = init_database(":memory:").unwrap();
        for i in 0..5 {
            conn.execute("INSERT INTO match_round_sessions (session_id, started_at) VALUES (?1, ?2)", rusqlite::params![format!("s{i}"), i])
                .unwrap();
        }
        conn.execute("INSERT INTO match_rounds (session_id, stage, result, recorded_at) VALUES ('s0', '2-1', 'WIN', 1)", [])
            .unwrap();
        let ids: Vec<String> = list_round_sessions(&conn, 2).unwrap().into_iter().map(|s| s.session_id).collect();
        assert_eq!(ids, ["s0"]);
    }

    #[test]
    fn replay_rounds_tell_never_scanned_from_nothing_found() {
        let conn = init_database(":memory:").unwrap();
        assert_eq!(get_replay_rounds(&conn, "a.mp4").unwrap(), None);
        set_replay_rounds(&conn, "a.mp4", &[]).unwrap();
        assert_eq!(get_replay_rounds(&conn, "a.mp4").unwrap(), Some(vec![]));
        let rounds = vec![ReplayRound { stage: "2-1".into(), at_ms: 171_250, manual: true }];
        set_replay_rounds(&conn, "a.mp4", &rounds).unwrap();
        assert_eq!(get_replay_rounds(&conn, "a.mp4").unwrap(), Some(rounds));
        delete_replay_rounds(&conn, "a.mp4").unwrap();
        assert_eq!(get_replay_rounds(&conn, "a.mp4").unwrap(), None);
    }

    #[test]
    fn purge_removes_every_trace_of_one_player_only() {
        let conn = init_database(":memory:").unwrap();
        for (puuid, name) in [("riot-a", "Đạt"), ("meta-a", "đạt"), ("b", "Other")] {
            upsert_player(&conn, puuid, name, "VN2", "", 1, 1).unwrap();
            upsert_match_participant(&conn, "M1", puuid, 1, 0, 1, 1, 1, 1, 1.0, "", "", 1100).unwrap();
            insert_rank_snapshot(&conn, puuid, 1, 100).unwrap();
        }
        upsert_round_session(&conn, "s-a", "ĐẠT#vn2", 1, &[]).unwrap();
        upsert_match_round(&conn, "s-a", "2-1", "WIN", "", None, None, None, None, "", 0, false, &[], 1).unwrap();
        upsert_round_session(&conn, "s-b", "Other#VN2", 1, &[]).unwrap();

        purge_player(&conn, "riot-a", Some(("Đạt", "VN2"))).unwrap();

        let count = |table: &str| -> i64 {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
        };
        assert_eq!(count("players"), 1);
        assert_eq!(count("matches"), 1);
        assert_eq!(count("rank_snapshots"), 1);
        assert_eq!(count("match_round_sessions"), 1);
        assert_eq!(count("match_rounds"), 0);
    }
}
