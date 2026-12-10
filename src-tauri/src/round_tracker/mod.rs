mod augment;
mod ocr;
mod sanitize;

#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::augment_scanner::{self, BoardOcrLine};
use crate::db::{self, MatchRoundSession, RoundAugmentChoice};
use crate::{hlog, process_watcher, AppState};

use augment::{try_migrate_pending_augment, PendingAugmentRound};
use ocr::{
    extract_gold, extract_level, extract_lobby_hp_reading,
    extract_opponent, extract_shop_tokens, extract_stage, extract_xp, is_carousel_stage,
    is_pve_stage, norm_name, parse_stage_parts, short_name, stage_to_seq,
};
use sanitize::{
    apply_self_hp_tick, looks_eliminated_while_spectating, opponent_presumed_alive, resolve_elimination,
    sanitize_self_gold, sanitize_self_level, track_shop_rolls, RetroactiveRoundPatch,
};

pub use augment::{
    discard_pending_augment_selection, finalize_augment_selection, has_pending_augment_selection,
    mark_augment_focus_lost, record_augment_offer,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastCombatBoardSnapshot {
    pub stage: String,
    pub opponent: String,
    pub level: Option<i64>,
    pub portrait_patches: Vec<String>,
    pub lines: Vec<BoardOcrLine>,
    pub captured_at: i64,
}

static LAST_COMBAT_BOARD: Mutex<Option<LastCombatBoardSnapshot>> = Mutex::new(None);

pub fn get_last_combat_board() -> Option<LastCombatBoardSnapshot> {
    LAST_COMBAT_BOARD.lock().ok().and_then(|g| g.clone())
}

#[derive(Debug, Default)]
struct ActiveTrackerState {
    session_id: Option<String>,
    session_persisted: bool,
    started_at: i64,
    self_riot_id: String,
    self_short_name: String,
    lobby_players: Vec<String>,
    last_stage: Option<String>,
    pending_stage: Option<String>,
    pending_stage_hits: u8,
    /// When `pending_stage` was first read: confirmation is by elapsed time, not tick count, because
    /// the Swift stage strip reuses its last OCR result for 0.35s (two 250ms burst ticks can share it).
    pending_stage_first_ms: i64,
    stage_start_hp: Option<i64>,
    stage_start_lobby_hp: HashMap<String, i64>,
    stage_entered_at_ms: i64,
    stage_jumped_from_gap: bool,
    prev_stage: Option<String>,
    prev_stage_start_hp: Option<i64>,
    prev_stage_start_lobby_hp: HashMap<String, i64>,
    last_self_hp: Option<i64>,
    pending_hp_jump: Option<(i64, i64)>,
    pending_hp_rise: Option<(i64, i64)>,
    /// Last stage where OCR/Live API read YOUR real HP (> 0, matching the accepted value).
    /// A dead player's sidebar row has no HP digits, so this is the round you died in.
    last_alive_stage: Option<String>,
    last_self_gold: Option<i64>,
    pending_gold_spike: Option<(i64, i64)>,
    last_self_level: Option<i64>,
    /// (level, first read at ms) awaiting confirmation.
    pending_level_jump: Option<(i64, i64)>,
    stage_roll_count: i64,
    last_roll_at_ms: i64,
    last_gold_drop_at_ms: i64,
    stage_free_refresh_absorbed: bool,
    stage_leveled_up: bool,
    last_shop_tokens: Vec<String>,
    prev_shop_tokens: Vec<String>,
    last_lobby_hp: HashMap<String, i64>,
    /// When each lobby row's HP was last actually read (not carried over). A dead player's row
    /// loses its HP digits, so its `last_lobby_hp` value goes stale instead of reaching 0.
    lobby_last_read_ms: HashMap<String, i64>,
    /// Gold value the roll detector compared against last tick (raw while a big drop is pending).
    last_roll_gold: Option<i64>,
    last_persisted_sig: String,
    missed_live_ticks: u32,
    last_live_api_fail_ms: i64,
    last_tft_log_poll_ms: i64,
    consecutive_stage_misses: u32,
    last_ocr_err_logged_ms: i64,
    active_augment_round: Option<PendingAugmentRound>,
    last_finalized_augment: Option<(String, RoundAugmentChoice)>,
}

static ACTIVE_STATE: Mutex<Option<ActiveTrackerState>> = Mutex::new(None);
static LIVE_CLIENT: OnceLock<Option<reqwest::Client>> = OnceLock::new();

fn shared_live_client() -> Option<&'static reqwest::Client> {
    LIVE_CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .timeout(Duration::from_secs(2))
                .pool_max_idle_per_host(2)
                .build()
                .ok()
        })
        .as_ref()
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

struct LiveClientSnapshot {
    self_riot_id: String,
    lobby_players: Vec<String>,
    self_hp: Option<i64>,
    gold: Option<i64>,
    level: Option<i64>,
}

async fn poll_live_client_api() -> Option<LiveClientSnapshot> {
    let client = shared_live_client()?;

    let resp = client
        .get("https://127.0.0.1:2999/liveclientdata/playerlist")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let arr = resp.json::<serde_json::Value>().await.ok()?;
    let list = arr.as_array()?;
    if list.is_empty() {
        return None;
    }

    let mut lobby_players = Vec::new();
    for item in list {
        let g = item.get("riotIdGameName").and_then(|v| v.as_str()).unwrap_or("").trim();
        let t = item.get("riotIdTagLine").and_then(|v| v.as_str()).unwrap_or("").trim();
        let full = if !g.is_empty() && !t.is_empty() {
            format!("{}#{}", g, t)
        } else if !g.is_empty() {
            g.to_string()
        } else {
            item.get("riotId")
                .or_else(|| item.get("summonerName"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string()
        };
        if !full.is_empty() {
            lobby_players.push(full);
        }
    }

    let (name_res, active_res) = tokio::join!(
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayername").send(),
        client.get("https://127.0.0.1:2999/liveclientdata/activeplayer").send(),
    );

    let active_name = match name_res {
        Ok(r) if r.status().is_success() => r.json::<String>().await.unwrap_or_default(),
        _ => String::new(),
    };

    let (self_hp, gold, level) = match active_res {
        Ok(r) if r.status().is_success() => {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                let hp = v
                    .get("championStats")
                    .and_then(|cs| cs.get("currentHealth"))
                    .and_then(|x| x.as_f64())
                    .map(|x| x.round() as i64)
                    .filter(|&x| (0..=135).contains(&x));
                let g = v.get("currentGold").and_then(|x| x.as_f64()).map(|x| x.round() as i64);
                let l = v.get("level").and_then(|x| x.as_i64());
                (hp, g, l)
            } else {
                (None, None, None)
            }
        }
        _ => (None, None, None),
    };

    Some(LiveClientSnapshot {
        self_riot_id: active_name,
        lobby_players,
        self_hp,
        gold,
        level,
    })
}

/// A suspicious stage reading must hold this long (and on >= 2 ticks) before it is accepted:
/// past the Swift stage strip's 0.35s result reuse, so the 2nd reading is a fresh OCR.
pub(super) const STAGE_CONFIRM_MS: i64 = 1_500;
/// Going back to Stage 1 from Stage 2+ ends the match and starts a new session, so it needs longer.
pub(super) const STAGE_ROLLOVER_CONFIRM_MS: i64 = 4_000;
/// No real round is shorter than this (planning alone is ~30s): advancing sooner is more likely a
/// misread (e.g. "3-5" read as "3-6") than a new round, so it needs confirmation too.
pub(super) const MIN_STAGE_DWELL_MS: i64 = 12_000;
/// Going back this many rounds or more (e.g. 3-2 -> 2-4) cannot happen inside one match: the
/// previous match ended and a new one is already past Stage 1 (its Stage 1 was never read).
pub(super) const NEW_MATCH_BACKWARD_ROUNDS: i32 = 3;
/// A mid-game backward jump is a riskier signal than a jump to Stage 1 (a "3" misread as "2"
/// looks the same), so it must hold even longer without a single real reading in between.
pub(super) const STAGE_BACKWARD_ROLLOVER_CONFIRM_MS: i64 = 8_000;

/// Moving from `prev` to `cand` means a new match started: back to Stage 1 from Stage 2+, or
/// back at least `NEW_MATCH_BACKWARD_ROUNDS` rounds.
pub(super) fn is_new_match_jump(prev: &str, cand: &str) -> bool {
    let (Some((prev_s, _)), Some((cand_s, _))) = (parse_stage_parts(prev), parse_stage_parts(cand)) else {
        return false;
    };
    if prev_s >= 2 && cand_s == 1 {
        return true;
    }
    match (stage_to_seq(prev), stage_to_seq(cand)) {
        (Some(p), Some(c)) => prev_s >= 2 && p - c >= NEW_MATCH_BACKWARD_ROUNDS,
        _ => false,
    }
}

/// The lobby roster changed to a different match: both rosters know at least 3 opponents and
/// fewer than half of them are shared (ignoring yourself).
pub(super) fn is_different_lobby(old: &[String], new: &[String], self_short: &str) -> bool {
    let self_norm = norm_name(self_short);
    let opponents = |list: &[String]| -> Vec<String> {
        list.iter()
            .map(|p| norm_name(&short_name(p)))
            .filter(|n| !n.is_empty() && *n != self_norm)
            .collect()
    };
    let old_opp = opponents(old);
    let new_opp = opponents(new);
    if old_opp.len() < 3 || new_opp.len() < 3 {
        return false;
    }
    let shared = new_opp.iter().filter(|n| old_opp.contains(n)).count();
    shared * 2 < old_opp.len().min(new_opp.len())
}

fn confirm_stage_candidate(st: &mut ActiveTrackerState, candidate: &str, now_ms_val: i64) -> bool {
    let Some(cand_seq) = stage_to_seq(candidate) else {
        return false;
    };
    let cand_stage_num = parse_stage_parts(candidate).map(|(s, _)| s);
    let is_rollover = st
        .last_stage
        .as_deref()
        .map(|prev| is_new_match_jump(prev, candidate))
        .unwrap_or(false);
    let to_stage_one = is_rollover && cand_stage_num == Some(1);
    let needs_confirm = match st.last_stage.as_deref().and_then(stage_to_seq) {
        None => {
            // Early game (Stage 1 or 2) is accepted immediately; mid/late game start (Stage 3+)
            // requires confirmation to reject 1-frame OCR noise like "6-6".
            cand_stage_num.map(|s| s >= 3).unwrap_or(true)
        }
        Some(prev_seq) => {
            let delta = cand_seq - prev_seq;
            let dwell_ms = now_ms_val.saturating_sub(st.stage_entered_at_ms);
            // Same stage, or normal forward progress (+1 / +2 across carousel) after a plausible
            // round length, is immediate; anything else (backward, > 2-round skip, too early) waits.
            !(0..=2).contains(&delta) || (delta > 0 && dwell_ms < MIN_STAGE_DWELL_MS)
        }
    };

    if !needs_confirm {
        st.pending_stage = None;
        st.pending_stage_hits = 0;
        return true;
    }

    if st.pending_stage.as_deref() == Some(candidate) {
        st.pending_stage_hits = st.pending_stage_hits.saturating_add(1);
    } else {
        st.pending_stage = Some(candidate.to_string());
        st.pending_stage_hits = 1;
        st.pending_stage_first_ms = now_ms_val;
    }

    let need_ms = if to_stage_one {
        STAGE_ROLLOVER_CONFIRM_MS
    } else if is_rollover {
        STAGE_BACKWARD_ROLLOVER_CONFIRM_MS
    } else {
        STAGE_CONFIRM_MS
    };
    if st.pending_stage_hits >= 2 && now_ms_val.saturating_sub(st.pending_stage_first_ms) >= need_ms {
        st.pending_stage = None;
        st.pending_stage_hits = 0;
        true
    } else {
        false
    }
}

/// Perform a single round-tracking tick (also called on-demand via `capture_round_now`).
pub async fn capture_round_tick(app: &AppHandle) -> Result<Option<MatchRoundSession>, String> {
    capture_round_tick_internal(app, false, false, true, true).await
}

static CAPTURE_TICK_LOCK: std::sync::OnceLock<tokio::sync::Mutex<()>> = std::sync::OnceLock::new();

async fn capture_round_tick_internal(
    app: &AppHandle,
    fast_ocr: bool,
    burst_mode: bool,
    return_session: bool,
    in_match: bool,
) -> Result<Option<MatchRoundSession>, String> {
    let lock = CAPTURE_TICK_LOCK.get_or_init(|| tokio::sync::Mutex::new(()));
    let _tick_guard = if fast_ocr && !return_session {
        match lock.try_lock() {
            Ok(g) => g,
            Err(_) => return Ok(None),
        }
    } else {
        lock.lock().await
    };
    let now = now_ms();
    let should_poll_live = if in_match {
        let last_fail = ACTIVE_STATE
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.last_live_api_fail_ms))
            .unwrap_or(0);
        // Back off unreachable 127.0.0.1:2999 polling to once per 10s (zero wasted TCP connects on macOS TFT)
        last_fail == 0 || now.saturating_sub(last_fail) >= 10_000
    } else {
        false
    };

    let live = if should_poll_live {
        let res = poll_live_client_api().await;
        if res.is_none() {
            if let Ok(mut guard) = ACTIVE_STATE.lock() {
                if let Some(st) = guard.as_mut() {
                    st.last_live_api_fail_ms = now;
                }
            }
        }
        res
    } else {
        None
    };

    let mut live_snap = match live {
        Some(snap) => snap,
        None => {
            if !in_match {
                // TFT game window closed — finalize any active session
                let ended_state = {
                    let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
                    match guard.as_mut() {
                        Some(st) => {
                            st.missed_live_ticks += 1;
                            if st.missed_live_ticks >= 2 {
                                guard.take()
                            } else {
                                None
                            }
                        }
                        None => None,
                    }
                };
                if let Some(old) = ended_state {
                    if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
                        *guard = None;
                    }
                    finish_session(app, old, now_ms()).await;
                }
                return Ok(None);
            }

            let active_self = app
                .state::<AppState>()
                .active_player_info
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|p| format!("{}#{}", p.game_name, p.tag_line)))
                .unwrap_or_default();

            LiveClientSnapshot {
                self_riot_id: active_self,
                lobby_players: Vec::new(),
                self_hp: None,
                gold: None,
                level: None,
            }
        }
    };

    // Always ensure we have the full 8-player lobby roster using the exact same authoritative
    // detection chain as Lobby Scout (TFT.log -> LCU -> Live Client API).
    let need_lobby_poll = live_snap.lobby_players.len() < 8
        && ACTIVE_STATE
            .lock()
            .ok()
            .map(|g| match g.as_ref() {
                None => true,
                Some(st) => {
                    st.lobby_players.len() < 8
                        && now.saturating_sub(st.last_tft_log_poll_ms) >= 5_000
                }
            })
            .unwrap_or(true);

    if need_lobby_poll {
        if let Ok(mut guard) = ACTIVE_STATE.lock() {
            if let Some(st) = guard.as_mut() {
                st.last_tft_log_poll_ms = now;
            }
        }
        let self_hint = if live_snap.self_riot_id.is_empty() {
            None
        } else {
            Some(live_snap.self_riot_id.as_str())
        };
        let (detected_lobby, detected_self) =
            crate::lobby::detect_current_lobby_riot_ids(self_hint).await;
        if detected_lobby.len() > live_snap.lobby_players.len() {
            live_snap.lobby_players = detected_lobby;
        }
        if let Some(self_id) = detected_self {
            live_snap.self_riot_id = self_id;
        }
    }

    // A different 8-player roster means a new match started while the old session was still open
    // (the game window never closed in between): close the old session before the new roster is
    // written into it.
    let roster_rollover = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let switch = guard.as_ref().is_some_and(|st| {
            st.last_stage.is_some()
                && live_snap.lobby_players.len() > st.lobby_players.len()
                && is_different_lobby(&st.lobby_players, &live_snap.lobby_players, &st.self_short_name)
        });
        if switch {
            guard.take()
        } else {
            None
        }
    };
    if let Some(old) = roster_rollover {
        if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
            *guard = None;
        }
        let old_sid = old.session_id.clone();
        finish_session(app, old, now).await;
        hlog!(
            "RoundTracker: new match rollover {:?} (lobby roster changed to {} players)",
            old_sid,
            live_snap.lobby_players.len()
        );
    }

    // Ensure session exists & detect if session metadata needs persisting
    let (session_id, session_started_at, need_session_upsert, self_riot_id, self_short, lobby_players, prev_lobby) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let st = guard.get_or_insert_with(|| ActiveTrackerState {
            session_id: Some(format!("sess_{}", now)),
            started_at: now,
            self_riot_id: live_snap.self_riot_id.clone(),
            self_short_name: short_name(&live_snap.self_riot_id),
            lobby_players: live_snap.lobby_players.clone(),
            last_tft_log_poll_ms: now,
            ..Default::default()
        });
        st.missed_live_ticks = 0;
        let mut dirty = !st.session_persisted;
        if st.lobby_players.len() < live_snap.lobby_players.len() {
            st.lobby_players = live_snap.lobby_players.clone();
            dirty = true;
        }
        // If `live_snap.self_riot_id` is in the lobby while current `st.self_riot_id` is empty or not in the lobby,
        // update `self_riot_id` so the real logged-in account is tracked as `Bạn`.
        let cur_self_in_lobby = !st.self_short_name.is_empty()
            && st.lobby_players.iter().any(|p| norm_name(&short_name(p)) == norm_name(&st.self_short_name));
        let new_self_in_lobby = !live_snap.self_riot_id.is_empty()
            && (st.lobby_players.is_empty()
                || st.lobby_players.iter().any(|p| norm_name(&short_name(p)) == norm_name(&short_name(&live_snap.self_riot_id))));
        if (st.self_riot_id.is_empty() || (!cur_self_in_lobby && new_self_in_lobby))
            && !live_snap.self_riot_id.is_empty()
            && live_snap.self_riot_id != st.self_riot_id
        {
            st.self_riot_id = live_snap.self_riot_id.clone();
            st.self_short_name = short_name(&live_snap.self_riot_id);
            dirty = true;
        }
        (
            st.session_id.clone().unwrap_or_else(|| format!("sess_{}", now)),
            st.started_at,
            dirty,
            st.self_riot_id.clone(),
            st.self_short_name.clone(),
            st.lobby_players.clone(),
            st.last_lobby_hp.clone(),
        )
    };

    // Only upsert session record when created or lobby players/self name updated
    if need_session_upsert {
        hlog!(
            "RoundTracker: session {} started/updated (self='{}', lobby={})",
            session_id,
            self_riot_id,
            lobby_players.len()
        );
        let state = app.state::<AppState>();
        let persisted_ok = if let Ok(conn) = state.db.lock() {
            db::upsert_round_session(
                &conn,
                &session_id,
                &self_riot_id,
                session_started_at,
                &lobby_players,
            )
            .is_ok()
        } else {
            false
        };
        if persisted_ok {
            if let Ok(mut guard) = ACTIVE_STATE.lock() {
                if let Some(st) = guard.as_mut() {
                    if st.session_id.as_deref() == Some(session_id.as_str()) {
                        st.session_persisted = true;
                    }
                }
            }
        }
    }

    // Run macOS OCR snapshot on blocking thread (skip if TFT game window is off-screen during background ticks)
    let should_ocr = !fast_ocr || process_watcher::is_tft_game_window_on_screen();
    let ocr_payload = if should_ocr {
        tokio::task::spawn_blocking(move || {
            augment_scanner::capture_tft_board_ocr_with_opts(None, None, fast_ocr, burst_mode)
        })
        .await
        .ok()
    } else {
        None
    };

    let (stage_opt, opponent, ocr_gold, ocr_level, xp_text, shop_tokens, lobby_hp, ocr_self_hp_read, lobby_read_names, combat_patches, combat_lines) = match ocr_payload {
        Some(p) if p.ok => {
            let st = extract_stage(&p.lines);
            let opp = extract_opponent(&p.lines, &lobby_players, &self_short).unwrap_or_default();
            let g = extract_gold(&p.lines);
            let lv = extract_level(&p.lines);
            let xp = extract_xp(&p.lines);
            let shop = extract_shop_tokens(&p.lines);
            let (lhp, self_read, read_names) =
                extract_lobby_hp_reading(&p.lines, &lobby_players, &self_short, &prev_lobby, st.as_deref());
            (st, opp, g, lv, xp, shop, lhp, self_read, read_names, p.portrait_patches, p.lines)
        }
        Some(p) => {
            let should_log = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    g.as_mut().map(|st| {
                        let ok = now.saturating_sub(st.last_ocr_err_logged_ms) >= 30_000;
                        if ok {
                            st.last_ocr_err_logged_ms = now;
                        }
                        ok
                    })
                })
                .unwrap_or(false);
            if should_log {
                hlog!("RoundTracker: board OCR error: {:?}", p.error);
            }
            (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), false, Vec::new(), Vec::new(), Vec::new())
        }
        None => (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), false, Vec::new(), Vec::new(), Vec::new()),
    };

    let stage = match stage_opt {
        Some(s) => {
            let accepted = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    g.as_mut().map(|st| {
                        st.consecutive_stage_misses = 0;
                        confirm_stage_candidate(st, &s, now)
                    })
                })
                .unwrap_or(true);
            if !accepted {
                return Ok(if return_session {
                    get_active_session_from_db(app, &session_id)
                } else {
                    None
                });
            }
            // Detect a new match starting without closing the game window (Stage >= 2 -> Stage 1,
            // or 3+ rounds backwards when the new match's Stage 1 was never read; only accepted
            // after confirmation) so we finalize the old session instead of overwriting its rounds.
            let rematch_old = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    let st = g.as_mut()?;
                    let prev = st.last_stage.as_deref()?;
                    if is_new_match_jump(prev, &s) {
                        let new_sid = format!("sess_{}", now);
                        let self_riot = st.self_riot_id.clone();
                        let self_sh = st.self_short_name.clone();
                        let old = std::mem::replace(
                            st,
                            ActiveTrackerState {
                                session_id: Some(new_sid.clone()),
                                session_persisted: false,
                                started_at: now,
                                self_riot_id: self_riot,
                                self_short_name: self_sh,
                                last_tft_log_poll_ms: 0,
                                ..Default::default()
                            },
                        );
                        Some((old, new_sid))
                    } else {
                        None
                    }
                });
            if let Some((old, new_sid)) = rematch_old {
                if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
                    *guard = None;
                }
                let old_sid = old.session_id.clone();
                finish_session(app, old, now).await;
                let state = app.state::<AppState>();
                let persisted_ok = if let Ok(conn) = state.db.lock() {
                    db::upsert_round_session(&conn, &new_sid, &self_riot_id, now, &[]).is_ok()
                } else {
                    false
                };
                if persisted_ok {
                    if let Ok(mut g) = ACTIVE_STATE.lock() {
                        if let Some(st) = g.as_mut() {
                            if st.session_id.as_deref() == Some(new_sid.as_str()) {
                                st.session_persisted = true;
                            }
                        }
                    }
                }
                hlog!("RoundTracker: new match rollover {:?} -> {}", old_sid, new_sid);
                let _ = app.emit("round-tracker-updated", &new_sid);
                return Ok(None);
            }
            s
        }
        None => {
            if should_ocr {
                let misses = ACTIVE_STATE
                    .lock()
                    .ok()
                    .and_then(|mut g| {
                        g.as_mut().map(|st| {
                            st.consecutive_stage_misses = st.consecutive_stage_misses.saturating_add(1);
                            st.consecutive_stage_misses
                        })
                    })
                    .unwrap_or(0);
                if misses == 30 || (misses > 30 && misses % 120 == 0) {
                    hlog!("RoundTracker: no stage detected for {} consecutive on-screen ticks", misses);
                }
            }
            return Ok(if return_session {
                get_active_session_from_db(app, &session_id)
            } else {
                None
            });
        }
    };

    let is_pve = is_pve_stage(&stage);
    let is_carousel = is_carousel_stage(&stage);
    let opponent = if is_pve || is_carousel {
        String::new()
    } else {
        opponent
    };

    // During active PvP combat (opponent banner visible), cache Damage Meter portrait patches
    // so Overlay Team Builder can auto-fill the fielded board in 1 click during planning phase.
    if !opponent.is_empty() && !combat_patches.is_empty() {
        let snap = LastCombatBoardSnapshot {
            stage: stage.clone(),
            opponent: opponent.clone(),
            level: live_snap.level.or(ocr_level),
            portrait_patches: combat_patches,
            lines: combat_lines,
            captured_at: now_ms(),
        };
        if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
            let should_emit = guard
                .as_ref()
                .map(|prev| prev.stage != snap.stage || prev.portrait_patches.len() < snap.portrait_patches.len())
                .unwrap_or(true);
            *guard = Some(snap);
            if should_emit {
                let _ = app.emit("combat-board-captured", &stage);
            }
        }
    }

    let mut lobby_hp = lobby_hp;
    let raw_self_hp = live_snap
        .self_hp
        .or_else(|| lobby_hp.iter().find(|x| x.is_self).map(|x| x.hp));
    let raw_gold = live_snap.gold.or(ocr_gold);
    let level = live_snap.level.or(ocr_level);
    let tick_now = now_ms();

    // Update in-memory state: sanitize HP/gold/level glitches, track stage transitions, level-ups, and rerolls
    let (self_hp, gold, level, hp_delta, result, retro_patch, migrated_aug, roll_count, leveled_up, changed, is_new_stage) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let mut eff_self_hp = raw_self_hp;
        let mut eff_gold = raw_gold;
        let mut eff_level = level;
        let mut cur_hp_delta: Option<i64> = None;
        let mut cur_result = if is_pve {
            "PVE".to_string()
        } else if is_carousel {
            "CAROUSEL".to_string()
        } else {
            "UNKNOWN".to_string()
        };
        let mut cur_retro: Option<RetroactiveRoundPatch> = None;
        let mut cur_migrated_aug: Option<(String, String, RoundAugmentChoice)> = None;
        let mut cur_rolls = 0;
        let mut cur_lv_up = false;
        let mut is_dirty = true;
        let mut new_stage = false;
        if let Some(st) = guard.as_mut() {
            let stage_changed = st.last_stage.as_deref() != Some(&stage);
            new_stage = stage_changed;

            // If an augment modal opened just before stage rollover (<= 5s ago, e.g. recorded on
            // 1-4/3-1/4-1 while 2-1/3-2/4-2 had just started), migrate the active offer cleanly to
            // the new stage. Older modals (e.g. Alt-Tabbed on 2-1 until 2-2) stay on their stage.
            if stage_changed {
                let prev_s = st.last_stage.clone();
                cur_migrated_aug =
                    try_migrate_pending_augment(st, prev_s.as_deref(), &stage, tick_now);
            }

            // Only sanitize OCR-sourced values (Live Client API is already exact).
            // sanitize_self_hp enforces >= 1300ms independent confirmation past Swift's 1.2s Strip 4 cache.
            let hp_tick = apply_self_hp_tick(
                st,
                &stage,
                stage_changed,
                tick_now,
                raw_self_hp,
                live_snap.self_hp.is_some(),
                live_snap.self_hp.is_some() || ocr_self_hp_read,
                &mut lobby_hp,
            );
            eff_self_hp = hp_tick.self_hp;
            cur_hp_delta = hp_tick.hp_delta;
            cur_result = hp_tick.result;
            cur_retro = hp_tick.retro;

            eff_gold = if live_snap.gold.is_some() {
                raw_gold
            } else {
                sanitize_self_gold(st, &stage, tick_now, raw_gold)
            };

            let modal_covering_shop = augment_scanner::is_overlay_cards_shown();
            track_shop_rolls(
                st,
                &stage,
                stage_changed,
                tick_now,
                raw_gold,
                eff_gold,
                &shop_tokens,
                modal_covering_shop,
                is_carousel,
            );

            eff_level = if live_snap.level.is_some() {
                level
            } else {
                sanitize_self_level(st, tick_now, level)
            };
            if let Some(lv) = eff_level {
                if let Some(prev_lv) = st.last_self_level {
                    if lv > prev_lv {
                        st.stage_leveled_up = true;
                    } else if lv < prev_lv {
                        // Sanitizer corrected an earlier misread level: that "level-up" never happened
                        st.stage_leveled_up = false;
                    }
                }
                st.last_self_level = Some(lv);
            }

            for entry in &lobby_hp {
                st.last_lobby_hp.insert(entry.name.clone(), entry.hp);
            }
            for name in &lobby_read_names {
                st.lobby_last_read_ms.insert(name.clone(), tick_now);
            }
            cur_rolls = st.stage_roll_count;
            cur_lv_up = st.stage_leveled_up;

            // Build compact change signature so unchanged ticks skip SQLite writes & frontend IPC events
            let lobby_sig: String = lobby_hp
                .iter()
                .map(|p| format!("{}:{}:{:?}", p.name, p.hp, p.hp_delta))
                .collect::<Vec<_>>()
                .join(",");
            let sig = format!(
                "{}|{}|{}|{:?}|{:?}|{:?}|{:?}|{}|{}|{}|{}",
                stage, cur_result, opponent, eff_self_hp, cur_hp_delta, eff_gold, eff_level, xp_text, cur_rolls, cur_lv_up, lobby_sig
            );
            is_dirty = st.last_persisted_sig != sig;
            if is_dirty {
                st.last_persisted_sig = sig;
            }
        }
        (eff_self_hp, eff_gold, eff_level, cur_hp_delta, cur_result, cur_retro, cur_migrated_aug, cur_rolls, cur_lv_up, is_dirty, new_stage)
    };

    // Migrate active augment offer if it appeared right before stage rollover
    if let Some((from_stage, to_stage, choice)) = migrated_aug {
        hlog!(
            "RoundTracker: migrated active augment offer {} -> {} ({} seen)",
            from_stage,
            to_stage,
            choice.offered.len()
        );
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::clear_round_augment_choice(&conn, &session_id, &from_stage);
            let _ = db::upsert_round_augment_choice(&conn, &session_id, &to_stage, &choice, tick_now);
        };
        let _ = app.emit("round-tracker-updated", &session_id);
    }

    // Retroactively settle previous PvP round if late combat damage landed right after stage rollover
    if let Some(patch) = retro_patch {
        hlog!(
            "RoundTracker: retroactive {} on {} (hp={}, delta={})",
            patch.result,
            patch.stage,
            patch.self_hp,
            patch.hp_delta
        );
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::patch_round_outcome(
                &conn,
                &session_id,
                &patch.stage,
                patch.result,
                Some(patch.self_hp),
                Some(patch.hp_delta),
                &patch.lobby_hp,
            );
        };
        let _ = app.emit("round-tracker-updated", &session_id);
    }

    // Only write to SQLite and notify WebViews when round telemetry actually changed
    if changed {
        if is_new_stage {
            hlog!(
                "RoundTracker: stage {} (result={}, hp={:?}, delta={:?}, gold={:?}, lv={:?}, opp='{}', lobby_hp={})",
                stage,
                result,
                self_hp,
                hp_delta,
                gold,
                level,
                opponent,
                lobby_hp.len()
            );
        }
        let state = app.state::<AppState>();
        if let Ok(conn) = state.db.lock() {
            let _ = db::upsert_match_round(
                &conn,
                &session_id,
                &stage,
                &result,
                &opponent,
                self_hp,
                hp_delta,
                gold,
                level,
                &xp_text,
                roll_count,
                leveled_up,
                &lobby_hp,
                tick_now,
            );
        };
        let _ = app.emit("round-tracker-updated", &session_id);
    }

    Ok(if return_session {
        get_active_session_from_db(app, &session_id)
    } else {
        None
    })
}

/// Close a finished session: decide whether the local player was eliminated (left the match
/// early per macOS TFT.log, or last confirmed HP was 0), stamp the death round, store placement.
async fn finish_session(app: &AppHandle, st: ActiveTrackerState, ended_at: i64) {
    let Some(sid) = st.session_id.clone() else {
        return;
    };
    let since = st.started_at;
    let left_game = tokio::task::spawn_blocking(move || crate::lobby::tft_log_left_game_since(since))
        .await
        .ok()
        .flatten()
        .unwrap_or(false);
    // Hard evidence of elimination: TFT.log says you left the match, or 0 HP was confirmed.
    let confirmed_out = left_game || st.last_self_hp == Some(0);
    // Inferred only from your HP no longer being read: good enough for the placement, but not
    // for rewriting recorded rounds (an occluded / misread row looks exactly the same).
    let inferred_out = !confirmed_out && looks_eliminated_while_spectating(&st);
    let eliminated = confirmed_out || inferred_out;

    let (placement, death_patch) = if eliminated {
        let (p, patch) = resolve_elimination(&st);
        (
            p.or_else(|| compute_placement(&st)),
            if confirmed_out { patch } else { None },
        )
    } else {
        (compute_placement(&st), None)
    };
    // Counting only the opponents whose HP was read would place you too high (e.g. 2nd out of
    // 4 read rows in an 8-player lobby): leave it unknown rather than wrong.
    let placement = if lobby_hp_coverage_complete(&st) { placement } else { None };

    // Round the player died in: the patched one, or (0 HP already recorded live) the last round
    // their own HP was still read.
    let death_stage = match death_patch {
        Some(ref patch) => Some(patch.stage.clone()),
        None if confirmed_out => st.last_alive_stage.clone(),
        None => None,
    };

    let state = app.state::<AppState>();
    if let Ok(conn) = state.db.lock() {
        // Rounds you only spectated after dying: no HP, no result of yours.
        if let Some(death_seq) = death_stage.as_deref().and_then(stage_to_seq) {
            let later: Vec<String> = db::list_round_stages(&conn, &sid)
                .unwrap_or_default()
                .into_iter()
                .filter(|s| stage_to_seq(s).map(|q| q > death_seq).unwrap_or(false))
                .collect();
            let _ = db::mark_rounds_eliminated(&conn, &sid, &later);
        }
        if let Some(ref patch) = death_patch {
            let _ = db::patch_round_outcome(
                &conn,
                &sid,
                &patch.stage,
                patch.result,
                Some(patch.self_hp),
                Some(patch.hp_delta),
                &patch.lobby_hp,
            );
        }
        let _ = db::finish_round_session(&conn, &sid, ended_at, placement);
    };
    if let Some(ref patch) = death_patch {
        hlog!(
            "RoundTracker: self eliminated on {} (left_game={}, delta={})",
            patch.stage,
            left_game,
            patch.hp_delta
        );
    }
    hlog!(
        "RoundTracker: session {} ended (eliminated={}, est. placement {:?})",
        sid,
        eliminated,
        placement
    );
    let _ = app.emit("round-tracker-updated", &sid);
}

/// Every opponent of the known roster has had an HP reading (always true when the roster is unknown).
fn lobby_hp_coverage_complete(st: &ActiveTrackerState) -> bool {
    let self_norm = norm_name(&st.self_short_name);
    let roster_opponents = st
        .lobby_players
        .iter()
        .filter(|p| norm_name(&short_name(p)) != self_norm)
        .count();
    if roster_opponents == 0 {
        return true;
    }
    let read_opponents = st
        .last_lobby_hp
        .keys()
        .filter(|name| norm_name(name) != self_norm)
        .count();
    read_opponents >= roster_opponents
}

/// Placement of a player who was still in the game at the end: 1 + opponents still standing with
/// more HP. Opponents whose rows stopped being read are already out (their last HP is stale).
fn compute_placement(st: &ActiveTrackerState) -> Option<i64> {
    if st.last_lobby_hp.is_empty() || st.self_short_name.is_empty() {
        return None;
    }
    let self_norm = norm_name(&st.self_short_name);
    let self_hp = st
        .last_lobby_hp
        .iter()
        .find(|(k, _)| norm_name(k) == self_norm)
        .map(|(_, v)| *v)?;
    let higher = st
        .last_lobby_hp
        .iter()
        .filter(|(name, &hp)| norm_name(name) != self_norm && hp > self_hp)
        .filter(|(name, &hp)| opponent_presumed_alive(st, name, hp))
        .count();
    Some((higher as i64) + 1)
}

fn get_active_session_from_db(app: &AppHandle, session_id: &str) -> Option<MatchRoundSession> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().ok()?;
    db::get_round_session_by_id(&conn, session_id).ok().flatten()
}

pub fn get_active_session_id() -> Option<String> {
    ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|g| g.as_ref().and_then(|s| s.session_id.clone()))
}

/// A TFT match is running: the game window exists (macOS) or the game process runs (elsewhere).
pub(crate) fn is_tft_in_match() -> bool {
    #[cfg(target_os = "macos")]
    {
        process_watcher::get_tft_game_window_id().is_some()
    }
    #[cfg(not(target_os = "macos"))]
    {
        process_watcher::is_tft_process_running()
    }
}

/// Spawn background round tracker that automatically records round telemetry while TFT is running.
pub fn spawn_round_tracker(app: AppHandle, running: Arc<AtomicBool>) {
    tauri::async_runtime::spawn(async move {
        hlog!("RoundTracker: background service started");
        while running.load(Ordering::Relaxed) {
            let in_match = is_tft_in_match();

            if in_match {
                let prev_burst = ACTIVE_STATE
                    .lock()
                    .ok()
                    .and_then(|g| {
                        g.as_ref().map(|s| {
                            let n = now_ms();
                            n.saturating_sub(s.last_roll_at_ms) < 6_000
                                || n.saturating_sub(s.last_gold_drop_at_ms) < 3_000
                        })
                    })
                    .unwrap_or(false);
                let _ = capture_round_tick_internal(&app, true, prev_burst, false, true).await;
                let burst_mode = ACTIVE_STATE
                    .lock()
                    .ok()
                    .and_then(|g| {
                        g.as_ref().map(|s| {
                            let n = now_ms();
                            n.saturating_sub(s.last_roll_at_ms) < 6_000
                                || n.saturating_sub(s.last_gold_drop_at_ms) < 3_000
                        })
                    })
                    .unwrap_or(false);
                // 1000ms normal (reuses 0.75s frame cache with augment_scanner),
                // 250ms during roll-down / gold-spend burst (only .fast shop strip ~6ms runs on change).
                let sleep_ms = if burst_mode { 250 } else { 1000 };
                tokio::time::sleep(Duration::from_millis(sleep_ms)).await;
            } else {
                // If TFT match ended while a session was active, finalize it
                let active_sid = get_active_session_id();
                if active_sid.is_some() {
                    let _ = capture_round_tick_internal(&app, true, false, false, false).await;
                }
                tokio::time::sleep(Duration::from_secs(6)).await;
            }
        }
    });
}
