use rusqlite::Connection;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::Manager;

mod api;
mod augment_scanner;
mod commands;
mod db;
mod lobby;
mod logger;
mod drag_ghost;
mod match_recorder;
mod meta_data;
mod overlay;
mod process_watcher;
mod round_tracker;

pub struct AppState {
    pub db: Mutex<Connection>,
    pub api_key: String,
    pub api_mode: api::ApiMode,
    pub active_puuid: Mutex<Option<String>>,
    pub active_platform: Mutex<String>,
    pub active_player_info: Mutex<Option<commands::PlayerInfo>>,
    pub cached_rank: Mutex<Option<commands::RankInfo>>,
    pub cached_matches: Mutex<Vec<commands::DetailedMatch>>,
    /// Shared flag that keeps the process-watcher thread alive.
    pub watcher_running: Arc<AtomicBool>,
}

/// Return the database path as a display string.
pub fn get_db_path_string() -> String {
    dirs_data_local()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("HexForge")
        .join("db")
        .join("storage.db")
        .display()
        .to_string()
}

/// Print a formatted startup banner with version, mode, and paths.
fn print_startup_banner(api_mode: &api::ApiMode, db_path: &std::path::Path) {
    let version = env!("CARGO_PKG_VERSION");
    let name = env!("CARGO_PKG_NAME");
    let separator = "=".repeat(52);

    eprintln!("\n{}", separator);
    eprintln!("  {} v{}", name, version);
    eprintln!("  PID: {}", std::process::id());
    eprintln!("  DB:  {}", db_path.display());
    eprintln!("{}", separator);

    match api_mode {
        api::ApiMode::Mock => {
            eprintln!("  MODE: Mock (offline) \u{2014} no API calls");
            eprintln!("  Set RGAPI_KEY in .env for live data");
        }
        api::ApiMode::Direct { region, platform, .. } => {
            eprintln!("  MODE: Direct \u{2014} live Riot API");
            eprintln!("     region:   {}", region);
            eprintln!("     platform: {}", platform);
        }
        api::ApiMode::Proxy { proxy_base } => {
            eprintln!("  MODE: Proxy \u{2014} routed through backend");
            eprintln!("     proxy: {}", proxy_base);
        }
    }
    eprintln!("{}\n", separator);
}

/// Warn when a release build has no API key configured.
fn warn_if_production_mock(api_mode: &api::ApiMode) {
    if *api_mode == api::ApiMode::Mock && !cfg!(debug_assertions) {
        eprintln!(
            "[HexForge] RELEASE BUILD running in MOCK mode \u{2014} no RGAPI_KEY configured.\n\
             [HexForge]    Create a .env file with RGAPI_KEY=*** for live data, or\n\
             [HexForge]    set USE_MOCK=true in .env to silence this warning."
        );
    }
}

/// Explicit requests (tray, second launch or the HUD home button) take focus.
/// Automatic restoration on game exit must not steal focus from another app.
pub fn show_dashboard(handle: &tauri::AppHandle) {
    let app = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        overlay::restore_dashboard(&app);
        if let Some(dashboard) = app.get_webview_window("dashboard") {
            let _ = dashboard.unminimize();
            let _ = dashboard.set_focus();
        }
    });
}

/// Keep dashboard access available while the game is in fullscreen.
fn setup_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::menu::{Menu, MenuItem};

    let icon_png = include_bytes!("../icons/128x128.png");
    let icon_img = image::load_from_memory(icon_png).expect("decode tray icon");
    let rgba = icon_img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let icon = tauri::image::Image::new_owned(rgba.into_raw(), w, h);

    let dashboard = MenuItem::with_id(app, "dashboard", "Show Dashboard", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit HexForge", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&dashboard, &quit])?;

    tauri::tray::TrayIconBuilder::new()
        .icon(icon)
        .tooltip("HexForge Companion")
        .menu(&menu)
        .on_menu_event(|handler, event| match event.id().as_ref() {
            "dashboard" => show_dashboard(handler),
            "quit" => handler.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(event, tauri::tray::TrayIconEvent::DoubleClick {
                button: tauri::tray::MouseButton::Left, ..
            }) {
                show_dashboard(tray.app_handle());
            }
        })
        .build(app)?;

    eprintln!("[HexForge] Tray icon registered");
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Load .env file from project root (dev) or app data dir (prod)
    dotenvy::dotenv().ok();
    dotenvy::from_path_override(
        dirs_data_local()
            .unwrap_or_else(|| std::path::PathBuf::from("."))
            .join("HexForge")
            .join(".env"),
    ).ok();

    let api_mode = api::ApiMode::from_env();
    let api_key = match &api_mode {
        api::ApiMode::Direct { api_key, .. } => api_key.clone(),
        api::ApiMode::Mock => String::from("MOCK_MODE"),
        api::ApiMode::Proxy { proxy_base } => format!("proxy:{}", proxy_base),
    };

    let db_path = dirs_data_local()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("HexForge")
        .join("db")
        .join("storage.db");

    // Ensure parent directory exists
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).expect("create HexForge db directory");
    }

    let conn = db::init_database(
        db_path.to_str().expect("valid db path"),
    ).expect("initialize SQLite database");
    let _ = meta_data::seed_default_tiers_if_empty(&conn);

    // Print startup banner
    print_startup_banner(&api_mode, &db_path);
    warn_if_production_mock(&api_mode);

    // Initialize file logger
    let app_data_dir = app_data_dir();
    logger::init_logger(&app_data_dir);
    hlog!("Startup — version {}, PID {}, mode {:?}", env!("CARGO_PKG_VERSION"), std::process::id(), api_mode);

    let asset_cache_root = app_data_dir.join("assets");
    let _ = std::fs::create_dir_all(&asset_cache_root);
    let asset_http_client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .pool_max_idle_per_host(8)
        .user_agent("HexForge-Companion")
        .build()
        .expect("build asset HTTP client");

    // Shared flag for all background watcher/worker threads
    let watcher_flag = Arc::new(AtomicBool::new(true));
    let watcher_flag_setup = watcher_flag.clone();
    let watcher_flag_exit = watcher_flag.clone();

    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("hexasset", move |_ctx, request, responder| {
            let cache_root = asset_cache_root.clone();
            let http_client = asset_http_client.clone();
            let rel_path = request.uri().path().trim_start_matches('/').to_string();
            tauri::async_runtime::spawn(async move {
                // Reject path traversal
                if rel_path.is_empty() || rel_path.contains("..") || rel_path.contains('\\') {
                    let resp = tauri::http::Response::builder()
                        .status(400)
                        .body(Vec::new())
                        .unwrap();
                    responder.respond(resp);
                    return;
                }

                let local_file = cache_root.join(&rel_path);
                let bytes = if let Ok(data) = tokio::fs::read(&local_file).await {
                    data
                } else {
                    let remote_url = format!("https://ddragon.leagueoflegends.com/cdn/{}", rel_path);
                    match http_client.get(&remote_url).send().await {
                        Ok(r) if r.status().is_success() => match r.bytes().await {
                            Ok(b) => {
                                let vec = b.to_vec();
                                if let Some(parent) = local_file.parent() {
                                    let _ = tokio::fs::create_dir_all(parent).await;
                                }
                                let tmp_name = format!(
                                    ".{}.{}.tmp",
                                    local_file
                                        .file_name()
                                        .and_then(|n| n.to_str())
                                        .unwrap_or("asset"),
                                    std::time::SystemTime::now()
                                        .duration_since(std::time::UNIX_EPOCH)
                                        .map(|d| d.as_nanos())
                                        .unwrap_or(0)
                                );
                                let tmp_path = local_file.with_file_name(tmp_name);
                                if tokio::fs::write(&tmp_path, &vec).await.is_ok() {
                                    if tokio::fs::rename(&tmp_path, &local_file).await.is_err() {
                                        let _ = tokio::fs::remove_file(&tmp_path).await;
                                    }
                                }
                                vec
                            }
                            Err(_) => Vec::new(),
                        },
                        _ => Vec::new(),
                    }
                };

                if bytes.is_empty() {
                    let resp = tauri::http::Response::builder()
                        .status(404)
                        .body(Vec::new())
                        .unwrap();
                    responder.respond(resp);
                } else {
                    let content_type = if rel_path.ends_with(".jpg") || rel_path.ends_with(".jpeg") {
                        "image/jpeg"
                    } else if rel_path.ends_with(".webp") {
                        "image/webp"
                    } else if rel_path.ends_with(".svg") {
                        "image/svg+xml"
                    } else {
                        "image/png"
                    };
                    let resp = tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", content_type)
                        .header("Cache-Control", "public, max-age=31536000, immutable")
                        // The page (tauri://localhost) is another origin: without this, an <img
                        // crossOrigin="anonymous"> fails to load, so the Damage Meter portrait
                        // matcher could not read any champion icon and recognized nothing.
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap();
                    responder.respond(resp);
                }
            });
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_single_instance::Builder::new()
            .callback(|app, _args, _cwd| show_dashboard(app))
            .build()
        )
        .setup(move |app| {
            let handle = app.handle().clone();
            process_watcher::spawn_watcher(handle.clone(), watcher_flag_setup.clone());

            // Start optional background augment auto-scanner
            augment_scanner::spawn_auto_scanner(handle.clone(), watcher_flag_setup.clone());

            // Start lightweight automatic match screen recorder
            match_recorder::spawn_auto_recorder(handle.clone(), watcher_flag_setup.clone());

            // Start automatic round-by-round telemetry tracker (Win/Loss, Opponent, HP, Gold, Lobby HP)
            round_tracker::spawn_round_tracker(handle.clone(), watcher_flag_setup);

            // On macOS, prompt for Screen Recording permission at most once on first launch
            // if not already granted (never nags on subsequent launches).
            #[cfg(target_os = "macos")]
            {
                let marker = app_data_dir.join(".screen_perm_prompted");
                std::thread::spawn(move || {
                    let perm = augment_scanner::check_macos_permissions();
                    if perm.helper_available && !perm.screen_recording && !marker.exists() {
                        hlog!("Startup — Screen Recording not granted, prompting once");
                        let _ = std::fs::write(&marker, "1");
                        let _ = augment_scanner::request_macos_screen_permission();
                    }
                });
            }

            // Auto lazy-sync MetaTFT comps, items & Data Dragon augments on startup (if empty or >30m old)
            // and keep them fresh every 30 minutes without requiring manual Sync clicks.
            {
                use tauri::Emitter;
                let h_sync = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    loop {
                        let needs_sync = {
                            let state = h_sync.state::<AppState>();
                            state
                                .db
                                .lock()
                                .map(|c| meta_data::is_meta_cache_stale(&c, 30))
                                .unwrap_or(true)
                        };
                        if needs_sync {
                            hlog!("Auto lazy-sync triggered (cache empty or >30m old)");
                            let state = h_sync.state::<AppState>();
                            let res = meta_data::sync_all_meta_data(&state.db).await;
                            let _ = h_sync.emit("meta-data-synced", &res);
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(30 * 60)).await;
                    }
                });
            }

            // Register global shortcut Option+A (Alt+A) for instant augment tier scan
            {
                use tauri::Emitter;
                use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
                let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyA);
                let app_for_hotkey = handle.clone();
                if let Err(e) = app.global_shortcut().on_shortcut(shortcut, move |_app, _sc, event| {
                    if event.state() == ShortcutState::Pressed {
                        let h = app_for_hotkey.clone();
                        std::thread::spawn(move || {
                            let state = h.state::<AppState>();
                            let payload = augment_scanner::run_augment_scan(&state.db, None, None);
                            let matched_count = payload
                                .slots
                                .iter()
                                .filter(|s| s.matched_api_name.is_some())
                                .count();
                            if payload.ok && matched_count >= 1 {
                                augment_scanner::mark_overlay_cards_shown(true);
                                if payload.kind == "augment" {
                                    round_tracker::record_augment_offer(&h, &payload);
                                }
                                let _ = h.emit("augments-detected", &payload);
                            } else {
                                augment_scanner::mark_overlay_cards_shown(false);
                                let _ = h.emit("augments-cleared", ());
                            }
                        });
                    }
                }) {
                    hlog!("Global shortcut Alt+A registration failed: {}", e);
                } else {
                    hlog!("Global shortcut Option+A / Alt+A registered for instant augment scan");
                }
            }

            // Register system tray
            #[cfg(desktop)]
            if let Err(e) = setup_tray(app) {
                eprintln!("[HexForge] Tray setup failed: {e}");
            }

            Ok(())
        })
        .manage(AppState {
            db: Mutex::new(conn),
            api_key,
            api_mode,
            active_puuid: Mutex::new(None),
            active_platform: Mutex::new(
                std::env::var("RIOT_PLATFORM")
                    .ok()
                    .filter(|p| !p.trim().is_empty() && !p.eq_ignore_ascii_case("auto"))
                    .unwrap_or_else(|| "vn2".into()),
            ),
            active_player_info: Mutex::new(None),
            cached_rank: Mutex::new(None),
            cached_matches: Mutex::new(Vec::new()),
            watcher_running: watcher_flag,
        })
        .invoke_handler(tauri::generate_handler![
            commands::resolve_player,
            commands::detect_client_player,
            commands::get_match_history,
            commands::get_detailed_matches,
            commands::get_rank_history,
            commands::load_more_matches,
            commands::get_match_scoreboard,
            commands::get_server_cutoffs,
            commands::get_player_stats,
            commands::get_player_rank,
            commands::get_player_region,
            commands::get_challenger_standings,
            commands::get_grandmaster_standings,
            commands::get_master_standings,
            commands::get_rated_ladder_standings,
            commands::get_tier_division_standings,
            commands::get_platform_status,
            commands::get_active_game_status,
            commands::refresh_matches,
            commands::is_tft_attached,
            commands::show_dashboard,
            commands::resize_overlay,
            commands::set_panel_size,
            commands::set_panel_rects,
            commands::focus_overlay_input,
            commands::get_followed_profile,
            commands::follow_profile,
            commands::unfollow_profile,
            commands::get_lobby_players,
            commands::get_api_mode,
            commands::get_db_path,
            commands::get_active_player,
            commands::log_error,
            commands::log_shop_marks,
            commands::request_account_deletion,
            commands::sync_meta_data,
            commands::get_meta_game_patch,
            commands::get_meta_sample_filter,
            commands::set_meta_sample_filter,
            commands::get_meta_comps,
            commands::get_meta_items,
            commands::get_meta_augments,
            commands::scan_augments_now,
            commands::check_macos_permissions,
            commands::request_macos_screen_permission,
            commands::set_auto_scan,
            commands::set_scan_calibration,
            commands::import_augment_tiers,
            commands::get_recording_status,
            commands::set_auto_record,
            commands::set_record_quality,
            commands::toggle_match_recording,
            drag_ghost::drag_ghost_begin,
            drag_ghost::drag_ghost_dismiss,
            commands::list_replays,
            commands::delete_replay,
            commands::open_replay,
            commands::copy_to_clipboard,
            commands::read_from_clipboard,
            commands::capture_tft_board_ocr,
            commands::get_round_sessions,
            commands::get_active_round_session,
            commands::get_stage_context,
            commands::set_shop_watch,
            commands::get_last_combat_board,
            commands::capture_round_now,
            commands::delete_round_session,
            commands::set_round_picked_augment,
            commands::get_app_version,
            commands::check_app_update,
            commands::open_external_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building HexForge Companion")
        .run(move |_app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                watcher_flag_exit.store(false, std::sync::atomic::Ordering::SeqCst);
                match_recorder::stop_recording_on_exit();
                logger::flush_logs();
            }
        });
}

/// HexForge's data folder (logs, cached game assets).
pub(crate) fn app_data_dir() -> std::path::PathBuf {
    dirs_data_local()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("HexForge")
}

fn dirs_data_local() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("LOCALAPPDATA").ok().map(std::path::PathBuf::from)
    }
    #[cfg(target_os = "macos")]
    {
        dirs::data_local_dir()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        dirs::data_local_dir()
    }
}
