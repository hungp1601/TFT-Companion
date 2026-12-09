use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LobbyHpSnapshot {
    pub name: String,
    pub hp: i64,
    pub hp_delta: Option<i64>,
    pub is_self: bool,
    pub eliminated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RoundAugmentOption {
    pub api_name: String,
    pub name_vi: String,
    pub name_en: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub rarity: String, // "Silver" | "Gold" | "Prismatic" | "Unknown"
    #[serde(default)]
    pub tier: String,   // "S" | "A" | "B" | "C" | "D" | "?"
    pub slot_index: usize,
    #[serde(default)]
    pub rerolled: bool,
    #[serde(default)]
    pub roll_step: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct RoundAugmentChoice {
    #[serde(default)]
    pub offered: Vec<RoundAugmentOption>,
    #[serde(default)]
    pub final_slots: Vec<String>,
    #[serde(default)]
    pub picked_api_name: Option<String>,
    #[serde(default)]
    pub picked_name_vi: Option<String>,
    #[serde(default)]
    pub picked_name_en: Option<String>,
    #[serde(default)]
    pub picked_source: Option<String>, // "cursor" | "riot_api" | "manual"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRoundRecord {
    pub id: i64,
    pub session_id: String,
    pub stage: String,
    pub result: String, // "WIN" | "LOSS" | "PVE" | "UNKNOWN"
    pub opponent: String,
    pub self_hp: Option<i64>,
    pub hp_delta: Option<i64>,
    pub self_gold: Option<i64>,
    pub self_level: Option<i64>,
    pub xp_text: String,
    pub roll_count: i64,
    pub leveled_up: bool,
    pub lobby_hp: Vec<LobbyHpSnapshot>,
    #[serde(default)]
    pub augment_choice: Option<RoundAugmentChoice>,
    pub recorded_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchRoundSession {
    pub session_id: String,
    pub matched_match_id: Option<String>,
    pub self_riot_id: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub final_placement: Option<i64>,
    pub lobby_players: Vec<String>,
    pub rounds: Vec<MatchRoundRecord>,
}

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
            match_id TEXT PRIMARY KEY,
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
            created_at TEXT DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_matches_puuid_datetime
            ON matches(puuid, game_datetime DESC);
        CREATE INDEX IF NOT EXISTS idx_matches_placement
            ON matches(puuid, placement);

        CREATE TABLE IF NOT EXISTS augments_dict (
            api_name TEXT PRIMARY KEY,
            name_en TEXT NOT NULL DEFAULT '',
            name_vi TEXT NOT NULL DEFAULT '',
            desc_en TEXT NOT NULL DEFAULT '',
            desc_vi TEXT NOT NULL DEFAULT '',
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

        CREATE TABLE IF NOT EXISTS meta_items (
            item_name TEXT PRIMARY KEY,
            name_en TEXT NOT NULL DEFAULT '',
            name_vi TEXT NOT NULL DEFAULT '',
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
    ")?;

    // Safe migration for existing DBs created before name_en/name_vi or round roll/xp/augment columns
    let _ = conn.execute("ALTER TABLE meta_items ADD COLUMN name_en TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE meta_items ADD COLUMN name_vi TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN xp_text TEXT NOT NULL DEFAULT ''", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN roll_count INTEGER NOT NULL DEFAULT 0", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN leveled_up INTEGER NOT NULL DEFAULT 0", []);
    let _ = conn.execute("ALTER TABLE match_rounds ADD COLUMN augment_choice_json TEXT NOT NULL DEFAULT ''", []);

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

/// Check if a match already exists in the local DB (for cache-check loop).
pub fn match_exists(conn: &Connection, match_id: &str) -> Result<bool, rusqlite::Error> {
    conn.query_row(
        "SELECT 1 FROM matches WHERE match_id = ?1 LIMIT 1",
        rusqlite::params![match_id],
        |_| Ok(true),
    ).or(Ok(false))
}

/// Delete a player and all associated records (GDPR cascade).
pub fn purge_player(conn: &Connection, puuid: &str) -> Result<(), rusqlite::Error> {
    conn.execute("PRAGMA foreign_keys = ON", [])?;
    conn.execute("DELETE FROM players WHERE puuid = ?1", params![puuid])?;
    Ok(())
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

/// Create or update a live TFT match round-tracking session.
pub fn upsert_round_session(
    conn: &Connection,
    session_id: &str,
    self_riot_id: &str,
    started_at: i64,
    lobby_players: &[String],
) -> Result<(), rusqlite::Error> {
    let lobby_json = serde_json::to_string(lobby_players).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO match_round_sessions (session_id, self_riot_id, started_at, lobby_players_json)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(session_id) DO UPDATE SET
           self_riot_id = CASE WHEN excluded.self_riot_id != '' THEN excluded.self_riot_id ELSE match_round_sessions.self_riot_id END,
           lobby_players_json = CASE WHEN excluded.lobby_players_json != '[]' THEN excluded.lobby_players_json ELSE match_round_sessions.lobby_players_json END",
        params![session_id, self_riot_id, started_at, lobby_json],
    )?;
    Ok(())
}

/// Mark a round-tracking session as ended (with optional final placement).
pub fn finish_round_session(
    conn: &Connection,
    session_id: &str,
    ended_at: i64,
    final_placement: Option<i64>,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "UPDATE match_round_sessions
         SET ended_at = ?2,
             final_placement = COALESCE(?3, final_placement)
         WHERE session_id = ?1",
        params![session_id, ended_at, final_placement],
    )?;
    Ok(())
}

/// Insert or update a single round snapshot inside a session.
#[allow(clippy::too_many_arguments)]
pub fn upsert_match_round(
    conn: &Connection,
    session_id: &str,
    stage: &str,
    result: &str,
    opponent: &str,
    self_hp: Option<i64>,
    hp_delta: Option<i64>,
    self_gold: Option<i64>,
    self_level: Option<i64>,
    xp_text: &str,
    roll_count: i64,
    leveled_up: bool,
    lobby_hp: &[LobbyHpSnapshot],
    recorded_at: i64,
) -> Result<(), rusqlite::Error> {
    let lobby_hp_json = serde_json::to_string(lobby_hp).unwrap_or_else(|_| "[]".to_string());
    let lv_up_int: i64 = if leveled_up { 1 } else { 0 };
    conn.execute(
        "INSERT INTO match_rounds
           (session_id, stage, result, opponent, self_hp, hp_delta, self_gold, self_level, xp_text, roll_count, leveled_up, lobby_hp_json, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT(session_id, stage) DO UPDATE SET
           result = CASE WHEN excluded.result != 'UNKNOWN' THEN excluded.result ELSE match_rounds.result END,
           opponent = CASE
             WHEN excluded.result IN ('PVE', 'CAROUSEL') THEN ''
             WHEN excluded.opponent != '' THEN excluded.opponent
             ELSE match_rounds.opponent
           END,
           self_hp = COALESCE(excluded.self_hp, match_rounds.self_hp),
           hp_delta = COALESCE(excluded.hp_delta, match_rounds.hp_delta),
           self_gold = COALESCE(excluded.self_gold, match_rounds.self_gold),
           self_level = COALESCE(excluded.self_level, match_rounds.self_level),
           xp_text = CASE WHEN excluded.xp_text != '' THEN excluded.xp_text ELSE match_rounds.xp_text END,
           roll_count = MAX(match_rounds.roll_count, excluded.roll_count),
           leveled_up = MAX(match_rounds.leveled_up, excluded.leveled_up),
           lobby_hp_json = CASE WHEN excluded.lobby_hp_json != '[]' THEN excluded.lobby_hp_json ELSE match_rounds.lobby_hp_json END,
           recorded_at = excluded.recorded_at",
        params![
            session_id,
            stage,
            result,
            opponent,
            self_hp,
            hp_delta,
            self_gold,
            self_level,
            xp_text,
            roll_count,
            lv_up_int,
            lobby_hp_json,
            recorded_at,
        ],
    )?;
    Ok(())
}

/// Retroactively update a recently completed PvP round's outcome & HP when late-arriving
/// combat damage or OCR strip cache refresh lands right after the stage counter rolls over.
pub fn patch_round_outcome(
    conn: &Connection,
    session_id: &str,
    stage: &str,
    result: &str,
    self_hp: Option<i64>,
    hp_delta: Option<i64>,
    lobby_hp: &[LobbyHpSnapshot],
) -> Result<(), rusqlite::Error> {
    let lobby_hp_json = serde_json::to_string(lobby_hp).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "UPDATE match_rounds
         SET result = CASE WHEN ?3 != 'UNKNOWN' THEN ?3 ELSE result END,
             self_hp = COALESCE(?4, self_hp),
             hp_delta = COALESCE(?5, hp_delta),
             lobby_hp_json = CASE WHEN ?6 != '[]' THEN ?6 ELSE lobby_hp_json END
         WHERE session_id = ?1 AND stage = ?2",
        params![session_id, stage, result, self_hp, hp_delta, lobby_hp_json],
    )?;
    Ok(())
}

/// Insert or update the augment offering/pick snapshot for a specific stage in a session.
/// Creates a placeholder round row if the augment screen appeared before the first round tick.
pub fn upsert_round_augment_choice(
    conn: &Connection,
    session_id: &str,
    stage: &str,
    choice: &RoundAugmentChoice,
    recorded_at: i64,
) -> Result<(), rusqlite::Error> {
    let choice_json = serde_json::to_string(choice).unwrap_or_default();
    conn.execute(
        "INSERT INTO match_rounds
           (session_id, stage, result, opponent, xp_text, roll_count, leveled_up, lobby_hp_json, augment_choice_json, recorded_at)
         VALUES (?1, ?2, 'UNKNOWN', '', '', 0, 0, '[]', ?3, ?4)
         ON CONFLICT(session_id, stage) DO UPDATE SET
           augment_choice_json = excluded.augment_choice_json",
        params![session_id, stage, choice_json, recorded_at],
    )?;
    Ok(())
}

/// Update the picked augment on an existing round (from manual user selection or Riot API reconciliation).
pub fn set_round_picked_augment(
    conn: &Connection,
    session_id: &str,
    stage: &str,
    picked_api_name: Option<&str>,
    picked_name_vi: Option<&str>,
    picked_name_en: Option<&str>,
    picked_source: Option<&str>,
) -> Result<bool, rusqlite::Error> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT augment_choice_json FROM match_rounds WHERE session_id = ?1 AND stage = ?2",
            params![session_id, stage],
            |row| row.get(0),
        )
        .ok();

    let Some(raw) = existing else {
        return Ok(false);
    };

    let mut choice: RoundAugmentChoice = if raw.trim().is_empty() {
        RoundAugmentChoice::default()
    } else {
        serde_json::from_str(&raw).unwrap_or_default()
    };

    choice.picked_api_name = picked_api_name.map(str::to_string);
    choice.picked_name_vi = picked_name_vi.map(str::to_string);
    choice.picked_name_en = picked_name_en.map(str::to_string);
    choice.picked_source = picked_source.map(str::to_string);

    let updated_json = serde_json::to_string(&choice).unwrap_or_default();
    conn.execute(
        "UPDATE match_rounds SET augment_choice_json = ?3 WHERE session_id = ?1 AND stage = ?2",
        params![session_id, stage, updated_json],
    )?;
    Ok(true)
}

fn parse_augment_choice(raw: &str) -> Option<RoundAugmentChoice> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    serde_json::from_str::<RoundAugmentChoice>(trimmed).ok()
}

/// Load a single round-tracking session and its rounds by `session_id`.
pub fn get_round_session_by_id(
    conn: &Connection,
    session_id: &str,
) -> Result<Option<MatchRoundSession>, rusqlite::Error> {
    let session_row: Option<(String, Option<String>, String, i64, Option<i64>, Option<i64>, String)> =
        conn.query_row(
            "SELECT session_id, matched_match_id, self_riot_id, started_at, ended_at, final_placement, lobby_players_json
             FROM match_round_sessions
             WHERE session_id = ?1",
            params![session_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                ))
            },
        )
        .ok();

    let Some((sid, matched_match_id, self_riot_id, started_at, ended_at, final_placement, lobby_json)) =
        session_row
    else {
        return Ok(None);
    };

    let mut round_stmt = conn.prepare(
        "SELECT id, session_id, stage, result, opponent, self_hp, hp_delta, self_gold, self_level, xp_text, roll_count, leveled_up, lobby_hp_json, augment_choice_json, recorded_at
         FROM match_rounds
         WHERE session_id = ?1
         ORDER BY recorded_at ASC, id ASC",
    )?;

    let rounds: Vec<MatchRoundRecord> = round_stmt
        .query_map(params![&sid], |r| {
            let lhp_json: String = r.get(12)?;
            let lobby_hp: Vec<LobbyHpSnapshot> =
                serde_json::from_str(&lhp_json).unwrap_or_default();
            let aug_json: String = r.get(13)?;
            let augment_choice = parse_augment_choice(&aug_json);
            let lv_up_int: i64 = r.get(11)?;
            Ok(MatchRoundRecord {
                id: r.get(0)?,
                session_id: r.get(1)?,
                stage: r.get(2)?,
                result: r.get(3)?,
                opponent: r.get(4)?,
                self_hp: r.get(5)?,
                hp_delta: r.get(6)?,
                self_gold: r.get(7)?,
                self_level: r.get(8)?,
                xp_text: r.get(9)?,
                roll_count: r.get(10)?,
                leveled_up: lv_up_int != 0,
                lobby_hp,
                augment_choice,
                recorded_at: r.get(14)?,
            })
        })?
        .filter_map(|r| r.ok())
        .collect();

    Ok(Some(MatchRoundSession {
        session_id: sid,
        matched_match_id,
        self_riot_id,
        started_at,
        ended_at,
        final_placement,
        lobby_players: serde_json::from_str(&lobby_json).unwrap_or_default(),
        rounds,
    }))
}

/// Load recent match round-tracking sessions with all their rounds (2 queries total, no N+1).
pub fn list_round_sessions(
    conn: &Connection,
    limit: i64,
) -> Result<Vec<MatchRoundSession>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT session_id, matched_match_id, self_riot_id, started_at, ended_at, final_placement, lobby_players_json
         FROM match_round_sessions
         ORDER BY started_at DESC
         LIMIT ?1",
    )?;

    let session_rows: Vec<(String, Option<String>, String, i64, Option<i64>, Option<i64>, String)> = stmt
        .query_map(params![limit.clamp(1, 50)], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
            ))
        })?
        .filter_map(|r| r.ok())
        .collect();

    if session_rows.is_empty() {
        return Ok(Vec::new());
    }

    let placeholders: String = (0..session_rows.len())
        .map(|i| format!("?{}", i + 1))
        .collect::<Vec<_>>()
        .join(",");
    let sql = format!(
        "SELECT id, session_id, stage, result, opponent, self_hp, hp_delta, self_gold, self_level, xp_text, roll_count, leveled_up, lobby_hp_json, augment_choice_json, recorded_at
         FROM match_rounds
         WHERE session_id IN ({})
         ORDER BY recorded_at ASC, id ASC",
        placeholders
    );
    let mut round_stmt = conn.prepare(&sql)?;
    let id_params: Vec<&dyn rusqlite::ToSql> = session_rows
        .iter()
        .map(|row| &row.0 as &dyn rusqlite::ToSql)
        .collect();

    let mut rounds_by_session: std::collections::HashMap<String, Vec<MatchRoundRecord>> =
        std::collections::HashMap::with_capacity(session_rows.len());

    let mapped = round_stmt.query_map(id_params.as_slice(), |r| {
        let lhp_json: String = r.get(12)?;
        let lobby_hp: Vec<LobbyHpSnapshot> =
            serde_json::from_str(&lhp_json).unwrap_or_default();
        let aug_json: String = r.get(13)?;
        let augment_choice = parse_augment_choice(&aug_json);
        let lv_up_int: i64 = r.get(11)?;
        Ok(MatchRoundRecord {
            id: r.get(0)?,
            session_id: r.get(1)?,
            stage: r.get(2)?,
            result: r.get(3)?,
            opponent: r.get(4)?,
            self_hp: r.get(5)?,
            hp_delta: r.get(6)?,
            self_gold: r.get(7)?,
            self_level: r.get(8)?,
            xp_text: r.get(9)?,
            roll_count: r.get(10)?,
            leveled_up: lv_up_int != 0,
            lobby_hp,
            augment_choice,
            recorded_at: r.get(14)?,
        })
    })?;

    for rec in mapped.flatten() {
        rounds_by_session
            .entry(rec.session_id.clone())
            .or_default()
            .push(rec);
    }

    let mut sessions = Vec::with_capacity(session_rows.len());
    for (session_id, matched_match_id, self_riot_id, started_at, ended_at, final_placement, lobby_json) in
        session_rows
    {
        let lobby_players: Vec<String> = serde_json::from_str(&lobby_json).unwrap_or_default();
        let rounds = rounds_by_session.remove(&session_id).unwrap_or_default();
        sessions.push(MatchRoundSession {
            session_id,
            matched_match_id,
            self_riot_id,
            started_at,
            ended_at,
            final_placement,
            lobby_players,
            rounds,
        });
    }

    Ok(sessions)
}

/// Delete a local round-tracking session (cascades to match_rounds).
pub fn delete_round_session(conn: &Connection, session_id: &str) -> Result<(), rusqlite::Error> {
    conn.execute("PRAGMA foreign_keys = ON", [])?;
    conn.execute(
        "DELETE FROM match_round_sessions WHERE session_id = ?1",
        params![session_id],
    )?;
    Ok(())
}