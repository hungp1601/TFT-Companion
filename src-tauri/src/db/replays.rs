use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// Where a round starts in a replay video.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ReplayRound {
    pub stage: String,
    pub at_ms: i64,
    /// Placed by the user: scanning the video again keeps it.
    #[serde(default)]
    pub manual: bool,
}

/// `None` when nothing was ever saved for this video, so it still has to be scanned.
pub fn get_replay_rounds(conn: &Connection, file_name: &str) -> Result<Option<Vec<ReplayRound>>, rusqlite::Error> {
    let json: Option<String> = conn
        .query_row("SELECT rounds_json FROM replay_rounds WHERE file_name = ?1", params![file_name], |r| r.get(0))
        .optional()?;
    Ok(json.and_then(|j| serde_json::from_str(&j).ok()))
}

pub fn set_replay_rounds(conn: &Connection, file_name: &str, rounds: &[ReplayRound]) -> Result<(), rusqlite::Error> {
    let json = serde_json::to_string(rounds).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "INSERT INTO replay_rounds (file_name, rounds_json) VALUES (?1, ?2)
         ON CONFLICT(file_name) DO UPDATE SET rounds_json = excluded.rounds_json",
        params![file_name, json],
    )?;
    Ok(())
}

pub fn delete_replay_rounds(conn: &Connection, file_name: &str) -> Result<(), rusqlite::Error> {
    conn.execute("DELETE FROM replay_rounds WHERE file_name = ?1", params![file_name])?;
    Ok(())
}
