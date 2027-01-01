mod augment;
mod augment_icon;
mod combat_board;
mod hidden_players;
mod live_client;
mod persist;
mod ocr;
mod sanitize;
mod session;
mod shop_watch;
mod stage;
mod streak;
mod tick;
mod unit_damage;

#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

use crate::augment_scanner;
use crate::db::{self, MatchRoundSession, RoundAugmentChoice};
use crate::{hlog, process_watcher, AppState};

use augment::PendingAugmentRound;
use ocr::{
    extract_gold, extract_level, extract_lobby_hp_reading,
    extract_opponent, extract_shop_slots, extract_stage, extract_streak, extract_xp, shop_tokens, is_carousel_stage,
    is_pve_stage,
};
use live_client::{poll_live_client_api, LiveClientSnapshot};
use stage::confirm_stage_candidate;

pub use combat_board::{get_last_combat_board, LastCombatBoardSnapshot};
pub use shop_watch::set_shop_watch;
#[cfg(test)]
pub(crate) use shop_watch::{ShopHold, ShopSent};
use shop_watch::{spawn_shop_watcher, SHOP_WATCH};
pub(crate) use ocr::stage_to_seq;
pub use session::{augment_offer_stage, expects_augment_offer, stage_context, StageContext};
pub use augment::{
    discard_pending_augment_selection, finalize_augment_selection, has_pending_augment_selection,
    mark_augment_focus_lost, record_augment_offer,
};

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
    /// Your HP was read and accepted at least once since this round started.
    stage_hp_seen: bool,
    prev_stage: Option<String>,
    prev_stage_start_hp: Option<i64>,
    prev_stage_start_lobby_hp: HashMap<String, i64>,
    last_self_hp: Option<i64>,
    pending_hp_jump: Option<(i64, i64)>,
    /// A loss bigger than one round can deal (misread or surrender) waiting for confirmation.
    pending_hp_drop: Option<sanitize::PendingHpDrop>,
    /// The last accepted drop to 0 HP, kept so a misread 0 can be undone.
    zero_hp: Option<sanitize::ZeroHpRecord>,
    /// (value, first read at ms) of a reading that would undo a misread 0.
    pending_hp_restore: Option<(i64, i64)>,
    /// Set once a misread 0 was undone: the stage it started on, for repairing recorded rounds.
    hp_restored_since: Option<String>,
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
    /// After an offer closes: the picked augment's icon is still to be read off the board.
    augment_icon_check: Option<augment::AugmentIconCheck>,
    /// Our augment rounds this match, in order: used to tell our board's icon strip from another
    /// player's while scouting.
    augment_history: Vec<augment::OwnAugment>,
    /// Best Damage Meter reading of this round and the previous one.
    unit_damage: unit_damage::UnitDamageTracker,
    /// Streamer-mode players read off the sidebar under their stand-in name.
    hidden_players: hidden_players::HiddenPlayerTracker,
    /// Each round's latest result this match (stage -> WIN/LOSS/PVE/...), for the streak.
    round_results: HashMap<String, String>,
    /// (streak counter next to the gold, read at ms).
    ocr_streak: Option<(u8, i64)>,
}

static ACTIVE_STATE: Mutex<Option<ActiveTrackerState>> = Mutex::new(None);

/// Roster short of 8: add streamer-mode players under the stand-in name the sidebar shows (see
/// `hidden_players`). The session is re-persisted on the next tick, and their HP read from then on.
fn adopt_hidden_players(lines: &[augment_scanner::BoardOcrLine], lobby_players: &[String], self_short: &str, stage: &str) {
    if lobby_players.len() >= 8 {
        return;
    }
    let names = hidden_players::unknown_sidebar_names(lines, lobby_players, self_short);
    if names.is_empty() {
        return;
    }
    let Ok(mut guard) = ACTIVE_STATE.lock() else { return };
    let Some(st) = guard.as_mut() else { return };
    let self_short = st.self_short_name.clone();
    let added = hidden_players::observe_hidden_names(
        &mut st.hidden_players,
        &mut st.lobby_players,
        &self_short,
        &names,
        stage,
    );
    if !added.is_empty() {
        st.session_persisted = false;
        hlog!(
            "RoundTracker: streamer-mode player(s) {:?} added from the sidebar (lobby={})",
            added,
            st.lobby_players.len()
        );
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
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
                // TFT game window closed: finalize any active session
                session::end_after_window_closed(app).await;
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

    session::sync_lobby_roster(&mut live_snap, now).await;
    session::close_on_roster_change(app, &live_snap, now).await;

    let session::SessionInfo {
        id: session_id,
        self_riot_id,
        self_short,
        lobby_players,
        prev_lobby,
    } = session::ensure_session(app, &live_snap, now);

    // Run macOS OCR snapshot on blocking thread (skip if TFT game window is off-screen during background ticks)
    let should_ocr = !fast_ocr || process_watcher::is_tft_game_window_on_screen();
    let include_augment_strip = !fast_ocr || augment::needs_augment_icon_check();
    let ocr_payload = if should_ocr {
        tokio::task::spawn_blocking(move || {
            augment_scanner::capture_tft_board_ocr_full(
                None,
                None,
                fast_ocr,
                burst_mode,
                include_augment_strip,
            )
        })
        .await
        .ok()
    } else {
        None
    };

    let augment_strip = ocr_payload
        .as_ref()
        .filter(|p| p.ok)
        .and_then(|p| p.augment_strip.clone());
    if let Some(strip) = augment_strip {
        augment::verify_pick_from_icon_strip(app, &strip, now).await;
    }

    let unit_damage_reading = ocr_payload
        .as_ref()
        .filter(|p| p.ok && !p.damage_rows.is_empty())
        .and_then(|p| unit_damage::extract_unit_damage(&p.lines, &p.damage_rows, &self_short));

    let ocr_ok = ocr_payload.as_ref().map(|p| p.ok).unwrap_or(false);
    let (stage_opt, opponent, ocr_gold, ocr_level, xp_text, shop_slots, ocr_streak, lobby_hp, ocr_self_hp_read, lobby_read_names, combat_patches) = match ocr_payload {
        Some(p) if p.ok => {
            let st = extract_stage(&p.lines);
            let opp = extract_opponent(&p.lines, &lobby_players, &self_short).unwrap_or_default();
            let g = extract_gold(&p.lines);
            let lv = extract_level(&p.lines);
            let xp = extract_xp(&p.lines);
            let shop = extract_shop_slots(&p.lines);
            let streak = extract_streak(&p.lines);
            if let Some(stage) = st.as_deref() {
                adopt_hidden_players(&p.lines, &lobby_players, &self_short, stage);
            }
            let (lhp, self_read, read_names) =
                extract_lobby_hp_reading(&p.lines, &lobby_players, &self_short, &prev_lobby, st.as_deref());
            (st, opp, g, lv, xp, shop, streak, lhp, self_read, read_names, p.portrait_patches)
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
            (None, String::new(), None, None, String::new(), Vec::new(), None, Vec::new(), false, Vec::new(), Vec::new())
        }
        None => (None, String::new(), None, None, String::new(), Vec::new(), None, Vec::new(), false, Vec::new(), Vec::new()),
    };
    let shop_tokens = shop_tokens(&shop_slots);

    // Reuse the existing OCR pass. An empty update clears stale matches on a reroll, hidden shop
    // or armory. A failed capture sends nothing: the overlay drops marks that go unconfirmed.
    // While the overlay marks the shop, the dedicated shop watcher sends these instead.
    if should_ocr && ocr_ok && !SHOP_WATCH.load(Ordering::Relaxed) {
        let visible = if augment_scanner::is_overlay_cards_shown() {
            &[][..]
        } else {
            shop_slots.as_slice()
        };
        let _ = app.emit_to("overlay", "shop-visible", visible);
    }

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
            // A new match started without the game window closing: finalize the old session
            // instead of overwriting its rounds.
            if session::rollover_if_new_match(app, &s, &self_riot_id, now).await {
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

    let unit_damage_writes = ACTIVE_STATE
        .lock()
        .ok()
        .and_then(|mut g| {
            g.as_mut().map(|st| {
                unit_damage::sync_stage(&mut st.unit_damage, &stage, now);
                let update = unit_damage_reading.and_then(|r| {
                    unit_damage::observe(&mut st.unit_damage, &stage, is_carousel, r, now)
                });
                unit_damage::take_due_writes(&mut st.unit_damage, update, now)
            })
        })
        .unwrap_or_default();
    if !unit_damage_writes.is_empty() {
        persist::store_unit_damage(app, &session_id, &unit_damage_writes, now);
    }

    // During active PvP combat (opponent banner visible), cache Damage Meter portrait patches
    // so Overlay Team Builder can auto-fill the fielded board in 1 click during planning phase.
    if !opponent.is_empty() && !combat_patches.is_empty() {
        combat_board::record(
            app,
            LastCombatBoardSnapshot {
                stage: stage.clone(),
                opponent: opponent.clone(),
                level: live_snap.level.or(ocr_level),
                portrait_patches: combat_patches,
                captured_at: now_ms(),
            },
        );
    }

    let raw_self_hp = live_snap
        .self_hp
        .or_else(|| lobby_hp.iter().find(|x| x.is_self).map(|x| x.hp));
    let raw_gold = live_snap.gold.or(ocr_gold);
    let level = live_snap.level.or(ocr_level);
    let tick_now = now_ms();

    let reading = tick::Reading {
        self_hp: raw_self_hp,
        self_hp_exact: live_snap.self_hp.is_some(),
        self_hp_read: live_snap.self_hp.is_some() || ocr_self_hp_read,
        gold: raw_gold,
        gold_exact: live_snap.gold.is_some(),
        level,
        level_exact: live_snap.level.is_some(),
        streak: ocr_streak,
        shop_tokens,
        modal_covering_shop: augment_scanner::is_overlay_cards_shown(),
        opponent: opponent.clone(),
        xp_text: xp_text.clone(),
        lobby_hp,
        lobby_read_names,
    };
    let tick::Outcome {
        self_hp,
        gold,
        level,
        hp_delta,
        result,
        retro_patch,
        migrated_augment: migrated_aug,
        roll_count,
        leveled_up,
        changed,
        is_new_stage,
        lobby_hp,
    } = {
        let mut guard = ACTIVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        match guard.as_mut() {
            Some(st) => tick::apply(st, &stage, tick_now, reading),
            None => tick::Outcome::untracked(&stage, reading),
        }
    };

    persist::repair_false_elimination(app, &session_id, self_hp);
    if let Some(migrated) = migrated_aug {
        persist::move_augment_offer(app, &session_id, migrated, tick_now);
    }
    if let Some(patch) = retro_patch {
        persist::settle_previous_round(app, &session_id, patch);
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
        spawn_shop_watcher(app.clone(), running.clone());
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
