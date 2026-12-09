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
    count_truly_new_tokens, extract_gold, extract_level, extract_lobby_hp_for_stage,
    extract_opponent, extract_shop_tokens, extract_stage, extract_xp, is_carousel_stage,
    is_pve_stage, norm_name, parse_stage_parts, short_name, stage_to_seq,
};
use sanitize::{
    detect_real_roll, is_stage_start_free_refresh, resolve_round_hp_and_result_inner,
    sanitize_self_gold, sanitize_self_hp, sanitize_self_level, RetroactiveRoundPatch,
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
    stage_start_hp: Option<i64>,
    stage_start_lobby_hp: HashMap<String, i64>,
    stage_entered_at_ms: i64,
    stage_jumped_from_gap: bool,
    prev_stage: Option<String>,
    prev_stage_start_hp: Option<i64>,
    prev_stage_start_lobby_hp: HashMap<String, i64>,
    last_self_hp: Option<i64>,
    pending_hp_drop: Option<(i64, i64)>,
    pending_hp_heal: Option<(i64, i64)>,
    pending_hp_jump: Option<(i64, i64)>,
    last_self_gold: Option<i64>,
    pending_gold_spike: Option<(i64, i64)>,
    last_self_level: Option<i64>,
    pending_level_jump: Option<(i64, u8)>,
    stage_roll_count: i64,
    last_roll_at_ms: i64,
    last_gold_drop_at_ms: i64,
    stage_free_refresh_absorbed: bool,
    stage_leveled_up: bool,
    last_shop_tokens: Vec<String>,
    prev_shop_tokens: Vec<String>,
    last_lobby_hp: HashMap<String, i64>,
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

fn confirm_stage_candidate(st: &mut ActiveTrackerState, candidate: &str) -> bool {
    let Some(cand_seq) = stage_to_seq(candidate) else {
        return false;
    };
    let needs_confirm = match st.last_stage.as_deref().and_then(stage_to_seq) {
        None => {
            // Early game (Stage 1 or 2) is accepted immediately; mid/late game start (Stage 3+)
            // requires 2 consecutive matching ticks to reject 1-frame OCR noise like "6-6".
            parse_stage_parts(candidate).map(|(s, _)| s >= 3).unwrap_or(true)
        }
        Some(prev_seq) => {
            let delta = cand_seq - prev_seq;
            // Same stage or normal forward progress (+1 or +2 across carousel) is immediate;
            // backward jump or >2-round skip requires 2 consecutive ticks to confirm.
            delta < 0 || delta > 2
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
    }

    if st.pending_stage_hits >= 2 {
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

    let live_snap = match live {
        Some(snap) => snap,
        None => {
            if !in_match {
                // TFT game window closed — finalize any active session
                let ended_info = {
                    let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(st) = guard.as_mut() {
                        st.missed_live_ticks += 1;
                        if st.missed_live_ticks >= 2 {
                            let sid = st.session_id.clone();
                            let placement = compute_placement(&st.last_lobby_hp, &st.self_short_name);
                            *guard = None;
                            sid.map(|id| (id, placement))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                };
                if let Some((sid, placement)) = ended_info {
                    if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
                        *guard = None;
                    }
                    let state = app.state::<AppState>();
                    if let Ok(conn) = state.db.lock() {
                        let _ = db::finish_round_session(&conn, &sid, now_ms(), placement);
                    };
                    hlog!("RoundTracker: session {} ended (est. placement {:?})", sid, placement);
                    let _ = app.emit("round-tracker-updated", &sid);
                }
                return Ok(None);
            }

            // TFT game window IS open, but Live Client API (127.0.0.1:2999) is unavailable.
            // Fall back to active linked player + standalone macOS TFT.log lobby discovery (cached <1ms).
            let active_self = app
                .state::<AppState>()
                .active_player_info
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|p| format!("{}#{}", p.game_name, p.tag_line)))
                .unwrap_or_default();

            let need_tft_log_poll = ACTIVE_STATE
                .lock()
                .ok()
                .map(|g| match g.as_ref() {
                    None => true,
                    Some(st) => st.lobby_players.len() < 8 && now.saturating_sub(st.last_tft_log_poll_ms) >= 5_000,
                })
                .unwrap_or(true);

            let (fallback_lobby, detected_self) = if need_tft_log_poll {
                if let Ok(mut guard) = ACTIVE_STATE.lock() {
                    if let Some(st) = guard.as_mut() {
                        st.last_tft_log_poll_ms = now;
                    }
                }
                let self_owned = if active_self.is_empty() {
                    None
                } else {
                    Some(active_self.clone())
                };
                tokio::task::spawn_blocking(move || {
                    crate::lobby::detect_tft_log_lobby_riot_ids(self_owned.as_deref())
                })
                .await
                .unwrap_or_else(|_| (Vec::new(), None))
            } else {
                (Vec::new(), None)
            };

            // Prefer the actual local player from TFT.log over whichever profile is open in the dashboard.
            let resolved_self = detected_self.unwrap_or(active_self);

            LiveClientSnapshot {
                self_riot_id: resolved_self,
                lobby_players: fallback_lobby,
                self_hp: None,
                gold: None,
                level: None,
            }
        }
    };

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

    let (stage_opt, opponent, ocr_gold, ocr_level, xp_text, shop_tokens, lobby_hp, combat_patches, combat_lines) = match ocr_payload {
        Some(p) if p.ok => {
            let st = extract_stage(&p.lines);
            let opp = extract_opponent(&p.lines, &lobby_players, &self_short).unwrap_or_default();
            let g = extract_gold(&p.lines);
            let lv = extract_level(&p.lines);
            let xp = extract_xp(&p.lines);
            let shop = extract_shop_tokens(&p.lines);
            let lhp = extract_lobby_hp_for_stage(&p.lines, &lobby_players, &self_short, &prev_lobby, st.as_deref());
            (st, opp, g, lv, xp, shop, lhp, p.portrait_patches, p.lines)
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
            (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new())
        }
        None => (None, String::new(), None, None, String::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new()),
    };

    let stage = match stage_opt {
        Some(s) => {
            let accepted = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    g.as_mut().map(|st| {
                        st.consecutive_stage_misses = 0;
                        confirm_stage_candidate(st, &s)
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
            // Detect a new match starting without closing the game window (e.g. Stage >= 3 -> Stage 1)
            // so we finalize the old session instead of overwriting its Stage 1 rounds.
            let rematch_old = ACTIVE_STATE
                .lock()
                .ok()
                .and_then(|mut g| {
                    let st = g.as_mut()?;
                    let prev_s = st.last_stage.as_deref().and_then(parse_stage_parts).map(|(p, _)| p)?;
                    let new_s = parse_stage_parts(&s).map(|(n, _)| n)?;
                    if prev_s >= 3 && new_s == 1 {
                        let old_sid = st.session_id.clone();
                        let old_placement = compute_placement(&st.last_lobby_hp, &st.self_short_name);
                        let new_sid = format!("sess_{}", now);
                        let self_riot = st.self_riot_id.clone();
                        let self_sh = st.self_short_name.clone();
                        *st = ActiveTrackerState {
                            session_id: Some(new_sid.clone()),
                            session_persisted: false,
                            started_at: now,
                            self_riot_id: self_riot,
                            self_short_name: self_sh,
                            last_tft_log_poll_ms: 0,
                            ..Default::default()
                        };
                        Some((old_sid, old_placement, new_sid))
                    } else {
                        None
                    }
                });
            if let Some((old_sid, old_placement, new_sid)) = rematch_old {
                if let Ok(mut guard) = LAST_COMBAT_BOARD.lock() {
                    *guard = None;
                }
                let state = app.state::<AppState>();
                let persisted_ok = if let Ok(conn) = state.db.lock() {
                    if let Some(ref oid) = old_sid {
                        let _ = db::finish_round_session(&conn, oid, now, old_placement);
                    }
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
            // Both paths produce a pre-confirmed HP (Live API is exact; sanitize_self_hp already
            // enforces >= 1300ms independent confirmation past Swift's 1.2s Strip 4 cache).
            eff_self_hp = if live_snap.self_hp.is_some() {
                raw_self_hp
            } else {
                sanitize_self_hp(st, &stage, tick_now, raw_self_hp)
            };
            eff_gold = if live_snap.gold.is_some() {
                raw_gold
            } else {
                sanitize_self_gold(st, &stage, tick_now, raw_gold)
            };

            if let Some(hp) = eff_self_hp {
                if let Some(self_entry) = lobby_hp.iter_mut().find(|x| x.is_self) {
                    self_entry.hp = hp;
                    self_entry.eliminated = hp <= 0;
                }
            }

            let (delta, res, retro) = resolve_round_hp_and_result_inner(
                st,
                &stage,
                stage_changed,
                tick_now,
                eff_self_hp,
                &mut lobby_hp,
                true,
            );
            cur_hp_delta = delta;
            cur_result = res;
            cur_retro = retro;

            // If sanitize_self_gold is holding a >25g fast roll-down drop, still let detect_real_roll
            // and burst_mode see the gold drop so we don't miss rolls at the start of a roll-down.
            let roll_gold = if st.pending_gold_spike.is_some()
                && raw_gold
                    .zip(st.last_self_gold)
                    .map(|(r, p)| p - r >= 2)
                    .unwrap_or(false)
            {
                raw_gold
            } else {
                eff_gold
            };
            if roll_gold
                .zip(st.last_self_gold)
                .map(|(c, p)| p - c >= 2)
                .unwrap_or(false)
            {
                st.last_gold_drop_at_ms = tick_now;
            }

            let modal_covering_shop = augment_scanner::is_overlay_cards_shown();
            if stage_changed {
                st.last_stage = Some(stage.clone());
                st.stage_roll_count = 0;
                st.stage_free_refresh_absorbed = false;
                st.stage_leveled_up = false;
                st.prev_shop_tokens.clear();
                st.last_shop_tokens = if modal_covering_shop {
                    Vec::new()
                } else {
                    shop_tokens.clone()
                };
            } else if modal_covering_shop {
                // Skip roll detection while an Augment or Item Anvil/Armory modal covers the shop bar
            } else if !st.stage_free_refresh_absorbed
                && is_stage_start_free_refresh(
                    tick_now.saturating_sub(st.stage_entered_at_ms),
                    roll_gold,
                    st.last_self_gold,
                )
                && shop_tokens.len() >= 3
                && count_truly_new_tokens(&shop_tokens, &st.last_shop_tokens) >= 2
            {
                // Absorb at most ONE automatic round-start shop refresh into baseline without counting a roll
                st.stage_free_refresh_absorbed = true;
                st.last_shop_tokens = shop_tokens.clone();
            } else if detect_real_roll(
                &shop_tokens,
                &st.last_shop_tokens,
                &st.prev_shop_tokens,
                roll_gold,
                st.last_self_gold,
                tick_now,
                st.last_roll_at_ms,
                is_carousel,
            ) {
                st.stage_roll_count += 1;
                st.last_roll_at_ms = tick_now;
                st.prev_shop_tokens = std::mem::replace(&mut st.last_shop_tokens, shop_tokens.clone());
            } else if st.last_shop_tokens.is_empty() && shop_tokens.len() >= 3 {
                st.last_shop_tokens = shop_tokens.clone();
            }

            if let Some(g) = eff_gold {
                st.last_self_gold = Some(g);
            }

            eff_level = if live_snap.level.is_some() {
                level
            } else {
                sanitize_self_level(st, level)
            };
            if let Some(lv) = eff_level {
                if let Some(prev_lv) = st.last_self_level {
                    if lv > prev_lv {
                        st.stage_leveled_up = true;
                    }
                }
                st.last_self_level = Some(lv);
            }

            // Do not overwrite `last_self_hp` if an early-stage drop is still being held for confirmation
            if let Some(hp) = eff_self_hp {
                let held_drop = st.pending_hp_drop.is_some()
                    && st.stage_start_hp.map(|s| hp < s).unwrap_or(false);
                if !held_drop {
                    st.last_self_hp = Some(hp);
                }
            }
            for entry in &lobby_hp {
                if entry.is_self && st.pending_hp_drop.is_some() {
                    continue;
                }
                st.last_lobby_hp.insert(entry.name.clone(), entry.hp);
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
            "RoundTracker: retroactive LOSS on {} (hp={}, delta={})",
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
                "LOSS",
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

fn compute_placement(lobby_hp: &HashMap<String, i64>, self_short: &str) -> Option<i64> {
    if lobby_hp.is_empty() || self_short.is_empty() {
        return None;
    }
    let self_norm = norm_name(self_short);
    let self_hp = lobby_hp
        .iter()
        .find(|(k, _)| norm_name(k) == self_norm)
        .map(|(_, v)| *v)?;
    let higher = lobby_hp.values().filter(|&&hp| hp > self_hp).count();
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

/// Spawn background round tracker that automatically records round telemetry while TFT is running.
pub fn spawn_round_tracker(app: AppHandle, running: Arc<AtomicBool>) {
    tauri::async_runtime::spawn(async move {
        hlog!("RoundTracker: background service started");
        while running.load(Ordering::Relaxed) {
            #[cfg(target_os = "macos")]
            let in_match = process_watcher::get_tft_game_window_id().is_some();
            #[cfg(not(target_os = "macos"))]
            let in_match = process_watcher::is_tft_process_running();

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
