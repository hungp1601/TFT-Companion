//! Session lifecycle: roster, opening / persisting a session, rollover to a new match, and
//! closing it with elimination and placement.

use tauri::{AppHandle, Emitter, Manager};

use super::hidden_players::{known_roster_len, merge_roster};
use super::live_client::LiveClientSnapshot;
use super::ocr::{norm_name, short_name, stage_to_seq};
use super::sanitize::{looks_eliminated_while_spectating, opponent_presumed_alive, resolve_elimination};
use super::stage::{is_different_lobby, is_new_match_jump};
use super::{combat_board, now_ms, ActiveTrackerState, ACTIVE_STATE};
use crate::db;
use crate::{hlog, AppState};

/// Only expose the confirmed round and level to the pinned guide. Reading the
/// entire round history on every gold or HP update would hit SQLite mid-match.
#[derive(serde::Serialize)]
pub struct StageContext {
    stage: String,
    level: Option<i64>,
    /// Your accepted (sanitized) HP, for the loss-streak reminder.
    hp: Option<i64>,
    streak: Option<super::streak::Streak>,
}

pub fn stage_context() -> Option<StageContext> {
    let guard = ACTIVE_STATE.lock().ok()?;
    let state = guard.as_ref()?;
    if state.missed_live_ticks > 0 {
        return None;
    }
    Some(StageContext {
        stage: state.last_stage.clone()?,
        level: state.last_self_level,
        hp: state.last_self_hp,
        streak: super::streak::current_streak(&state.round_results, state.ocr_streak, now_ms()),
    })
}

/// The round an augment choice on screen now belongs to; `None` before a round has been read.
pub fn augment_offer_stage() -> Option<String> {
    let guard = ACTIVE_STATE.lock().ok()?;
    guard.as_ref()?.last_stage.as_deref().map(|s| super::augment::offer_stage_for(s).to_string())
}

/// An augment choice is about to open, or is open and not picked yet.
pub fn expects_augment_offer() -> bool {
    ACTIVE_STATE.lock().is_ok_and(|guard| guard.as_ref().is_some_and(awaits_augment))
}

pub(super) fn awaits_augment(st: &ActiveTrackerState) -> bool {
    let Some(last) = st.last_stage.as_deref() else { return false };
    if !matches!(last, "1-4" | "2-1" | "3-1" | "3-2" | "4-1" | "4-2") {
        return false;
    }
    let offer = super::augment::offer_stage_for(last);
    // Closing the cards to look at the board also finalizes, but without a pick.
    !st.last_finalized_augment
        .as_ref()
        .is_some_and(|(stage, choice)| stage == offer && choice.picked_api_name.is_some())
}

/// What one tick needs to know about the open session.
pub(super) struct SessionInfo {
    pub(super) id: String,
    pub(super) self_riot_id: String,
    pub(super) self_short: String,
    pub(super) lobby_players: Vec<String>,
    pub(super) prev_lobby: std::collections::HashMap<String, i64>,
}

/// The game window is gone: on the 2nd such tick in a row, finalize the open session.
pub(super) async fn end_after_window_closed(app: &AppHandle) {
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
        combat_board::clear(app);
        finish_session(app, old, now_ms()).await;
    }
}

/// Fill in the full 8-player roster through the same chain as Lobby Scout
/// (TFT.log -> LCU -> Live Client API).
pub(super) async fn sync_lobby_roster(live_snap: &mut LiveClientSnapshot, now: i64) {
    let need_lobby_poll = live_snap.lobby_players.len() < 8
        && ACTIVE_STATE
            .lock()
            .ok()
            .map(|g| match g.as_ref() {
                None => true,
                Some(st) => {
                    // Streamer-mode players are never named by the lobby sources: once they are
                    // adopted from the sidebar the roster is complete.
                    // Before the first round it may still be the last match's, on another account.
                    (st.lobby_players.len() < 8 || st.last_stage.is_none())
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
}

/// A different 8-player roster means a new match started while the old session was still open
/// (the game window never closed in between): close the old session before the new roster is
/// written into it.
pub(super) async fn close_on_roster_change(app: &AppHandle, live_snap: &LiveClientSnapshot, now: i64) {
    let roster_rollover = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        let switch = guard.as_ref().is_some_and(|st| {
            st.last_stage.is_some()
                && live_snap.lobby_players.len() > known_roster_len(&st.hidden_players, &st.lobby_players)
                && is_different_lobby(&st.lobby_players, &live_snap.lobby_players, &st.self_short_name)
        });
        if switch {
            guard.take()
        } else {
            None
        }
    };
    if let Some(old) = roster_rollover {
        combat_board::clear(app);
        let old_sid = old.session_id.clone();
        finish_session(app, old, now).await;
        hlog!(
            "RoundTracker: new match rollover {:?} (lobby roster changed to {} players)",
            old_sid,
            live_snap.lobby_players.len()
        );
    }
}

/// A session whose last round is this recent is picked up again when the app starts mid-match.
pub(super) const RESUME_WITHIN_MS: i64 = 10 * 60_000;

/// The app was closed or restarted mid-match: carry on with the session it was writing instead
/// of opening a new one. Each restart used to split the match into fragments that began without
/// the HP before, so their rounds were left UNKNOWN and the match got no placement.
fn load_resumable_session(app: &AppHandle, live_snap: &LiveClientSnapshot, now: i64) -> Option<ActiveTrackerState> {
    let state = app.state::<AppState>();
    let conn = state.db.lock().ok()?;
    let sid = db::latest_open_round_session_id(&conn, now - RESUME_WITHIN_MS).ok()??;
    let sess = db::get_round_session_by_id(&conn, &sid).ok()??;
    resume_state(&sess, &live_snap.lobby_players, &live_snap.self_riot_id)
}

/// Tracker state that continues `sess`, or `None` when it is not this match: another account,
/// another lobby, or nothing recorded yet.
pub(super) fn resume_state(
    sess: &db::MatchRoundSession,
    live_lobby: &[String],
    live_self: &str,
) -> Option<ActiveTrackerState> {
    let last = sess.rounds.last()?;
    let self_riot_id = if sess.self_riot_id.is_empty() { live_self.to_string() } else { sess.self_riot_id.clone() };
    let self_short = short_name(&self_riot_id);
    if !live_self.is_empty() && norm_name(&short_name(live_self)) != norm_name(&self_short) {
        return None;
    }
    if is_different_lobby(&sess.lobby_players, live_lobby, &self_short) {
        return None;
    }
    let latest = |f: fn(&db::MatchRoundRecord) -> Option<i64>| sess.rounds.iter().rev().find_map(f);
    let self_hp = latest(|r| r.self_hp);
    let lobby_hp: std::collections::HashMap<String, i64> =
        last.lobby_hp.iter().map(|p| (p.name.clone(), p.hp)).collect();
    let mut st = ActiveTrackerState {
        session_id: Some(sess.session_id.clone()),
        session_persisted: true,
        started_at: sess.started_at,
        self_riot_id,
        self_short_name: self_short,
        lobby_players: sess.lobby_players.clone(),
        last_stage: Some(last.stage.clone()),
        // A round's row is rewritten on every change until the next round starts, so the round
        // before it last changed about when this one began. Using this round's own last write
        // instead restarted the WIN timer at the restart and left the round UNKNOWN (seen live).
        stage_entered_at_ms: sess
            .rounds
            .len()
            .checked_sub(2)
            .map(|i| sess.rounds[i].recorded_at)
            .unwrap_or(sess.started_at),
        stage_start_hp: self_hp,
        last_self_hp: self_hp,
        last_alive_stage: sess
            .rounds
            .iter()
            .rev()
            .find(|r| r.self_hp.is_some_and(|hp| hp > 0))
            .map(|r| r.stage.clone()),
        last_self_gold: latest(|r| r.self_gold),
        last_self_level: latest(|r| r.self_level),
        stage_start_lobby_hp: lobby_hp.clone(),
        last_lobby_hp: lobby_hp,
        round_results: sess.rounds.iter().map(|r| (r.stage.clone(), r.result.clone())).collect(),
        ..Default::default()
    };
    for r in &sess.rounds {
        if let Some(choice) = &r.augment_choice {
            super::augment::record_own_augment(&mut st.augment_history, &r.stage, choice);
            st.last_finalized_augment = Some((r.stage.clone(), choice.clone()));
        }
    }
    Some(st)
}

/// A session opened in the menu starts with the lobby of the last match in TFT.log. When another
/// lobby shows up before any round was read, the session is that match's: take its players, and the
/// account playing it (you may have switched). Returns whether it did.
pub(super) fn replace_stale_lobby(st: &mut ActiveTrackerState, live_snap: &LiveClientSnapshot) -> bool {
    if st.last_stage.is_some() || !is_different_lobby(&st.lobby_players, &live_snap.lobby_players, &st.self_short_name) {
        return false;
    }
    st.lobby_players = live_snap.lobby_players.clone();
    st.hidden_players = Default::default();
    if !live_snap.self_riot_id.is_empty() {
        st.self_riot_id = live_snap.self_riot_id.clone();
        st.self_short_name = short_name(&live_snap.self_riot_id);
    }
    true
}

/// Open the session if there is none, and persist it when it is new or its roster / self changed.
pub(super) fn ensure_session(app: &AppHandle, live_snap: &LiveClientSnapshot, now: i64) -> SessionInfo {
    let resumed = if ACTIVE_STATE.lock().map(|g| g.is_none()).unwrap_or(false) {
        load_resumable_session(app, live_snap, now)
    } else {
        None
    };
    let (session_id, session_started_at, need_session_upsert, self_riot_id, self_short, lobby_players, prev_lobby) = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            if let Some(st) = resumed {
                hlog!(
                    "RoundTracker: resumed session {:?} at {:?} after a restart",
                    st.session_id,
                    st.last_stage
                );
                *guard = Some(st);
            }
        }
        if guard.is_none() {
            // Rating before this game: the "before" side of its LP change in match history.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                if let Err(e) = crate::commands::snapshot_rank(&state).await {
                    hlog!("RoundTracker: rank lookup at game start failed: {}", e);
                }
            });
        }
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
        dirty |= replace_stale_lobby(st, live_snap);
        if known_roster_len(&st.hidden_players, &st.lobby_players) < live_snap.lobby_players.len() {
            let merged = merge_roster(&st.hidden_players, &live_snap.lobby_players);
            if merged != st.lobby_players {
                st.lobby_players = merged;
                dirty = true;
            }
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
            mark_persisted(&session_id);
        }
    }
    SessionInfo {
        id: session_id,
        self_riot_id,
        self_short,
        lobby_players,
        prev_lobby,
    }
}

/// A confirmed `stage` that starts a new match (back to Stage 1, or far backwards) closes the old
/// session and opens a fresh one. Returns whether that happened.
pub(super) async fn rollover_if_new_match(app: &AppHandle, stage: &str, self_riot_id: &str, now: i64) -> bool {
    let rematch_old = ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|mut g| {
            let st = g.as_mut()?;
            let prev = st.last_stage.as_deref()?;
            if is_new_match_jump(prev, stage) {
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
        combat_board::clear(app);
        let old_sid = old.session_id.clone();
        finish_session(app, old, now).await;
        let state = app.state::<AppState>();
        let persisted_ok = if let Ok(conn) = state.db.lock() {
            db::upsert_round_session(&conn, &new_sid, &self_riot_id, now, &[]).is_ok()
        } else {
            false
        };
        if persisted_ok {
            mark_persisted(&new_sid);
        }
        hlog!("RoundTracker: new match rollover {:?} -> {}", old_sid, new_sid);
        let _ = app.emit("round-tracker-updated", &new_sid);
        return true;
    }
    false
}

fn mark_persisted(session_id: &str) {
    if let Ok(mut guard) = ACTIVE_STATE.lock() {
        if let Some(st) = guard.as_mut() {
            if st.session_id.as_deref() == Some(session_id) {
                st.session_persisted = true;
            }
        }
    }
}

/// Close a finished session: decide whether the local player was eliminated (left the match
/// early per macOS TFT.log, or last confirmed HP was 0), stamp the death round, store placement.
pub(super) async fn finish_session(app: &AppHandle, mut st: ActiveTrackerState, ended_at: i64) {
    let Some(sid) = st.session_id.clone() else {
        return;
    };
    // The last fight's damage may still be waiting out the write interval.
    if let Some(write) = super::unit_damage::take_pending(&mut st.unit_damage) {
        super::persist::store_unit_damage(app, &sid, &[write], ended_at);
    }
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
pub(super) fn lobby_hp_coverage_complete(st: &ActiveTrackerState) -> bool {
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
pub(super) fn compute_placement(st: &ActiveTrackerState) -> Option<i64> {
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
