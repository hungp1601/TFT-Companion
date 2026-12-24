# HexForge Companion — API & IPC Reference

## 1. Environment Configuration (`.env`)

Loaded on startup from the project root (dev) or macOS Application Support directory (`~/Library/Application Support/HexForge/.env`):

```env
# Direct Mode (live Riot API)
RGAPI_KEY=RGAPI-xxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx

# Regional routing for TFT-MATCH-V1 (americas | asia | europe | sea)
RIOT_REGION=sea

# Platform routing (vn2 | kr | na1 | euw1 | sg2 | oc1 | tw2 | jp1 | etc.)
RIOT_PLATFORM=vn2

# Optional: Force offline Mock Mode (no Riot API calls)
USE_MOCK=true

# Optional: Production Proxy Mode (keeps API key off client binaries)
RIOT_PROXY_URL=https://api.example.com

# Optional (dev/testing): Force TFT attached state without running game
TFT_FORCE_ATTACH=1
```

---

## 2. External Data Sources

### Riot Games API (`src-tauri/src/api.rs`)
Accessed via `RiotApiClient` in **Mock**, **Direct**, or **Proxy** mode:

| Category | Endpoint | Routing |
|----------|----------|---------|
| **Account** | `GET /riot/account/v1/accounts/by-riot-id/{gameName}/{tagLine}` | `americas`, `europe`, `asia` |
| **Active Shard** | `GET /riot/account/v1/active-shards/by-game/tft/by-puuid/{puuid}` | `americas`, `europe`, `asia` |
| **Summoner** | `GET /tft/summoner/v1/summoners/by-puuid/{puuid}` | Platform (`vn2`, `kr`, `na1`, …) |
| **Matches** | `GET /tft/match/v1/matches/by-puuid/{puuid}/ids?count={n}` | `americas`, `europe`, `asia`, `sea` |
| **Match Detail** | `GET /tft/match/v1/matches/{match_id}` | `americas`, `europe`, `asia`, `sea` |
| **Ranked Entries** | `GET /tft/league/v1/entries/by-puuid/{puuid}` | Platform |
| **Leaderboards** | `GET /tft/league/v1/{challenger\|grandmaster\|master}` | Platform |
| **Active Game** | `GET /tft/spectator/v5/active-games/by-puuid/{puuid}` *(returns `in_game` & `game_start_time` only)* | Platform |
| **Platform Status** | `GET /tft/status/v1/platform-data` | Platform |

### MetaTFT API (`src-tauri/src/meta_data.rs` & `src-tauri/src/commands.rs`)
Auto lazy-synced on startup (if empty or > 30 min old) and every 30 minutes for meta tables, plus on-demand for profile/leaderboard lookups:

| Purpose | Endpoint |
|---------|----------|
| **Meta Comps** | `GET https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100` |
| **Meta Items** | `GET https://api-hc.metatft.com/tft-stat-api/items?queue=1100` |
| **Item Detail (Popular Holders)** | `GET https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={name}&queue=1100` |
| **Augment Tiers** | `GET https://api-hc.metatft.com/tft-stat-api/augments_tiers` |
| **TFT Academy tier lists** | `GET https://tftacademy.com/api/tierlist/{comps,items,augments}?set={set}` |
| **Profile & Match Lookup by Riot ID** | `GET https://api.metatft.com/public/profile/lookup_by_riotid/{platform}/{gameName}/{tagLine}` |
| **Regional Leaderboard & Cutoffs** | `GET https://api.metatft.com/tft-leaderboard/v2/{platform}?offset=0&limit=100` |

### Static Game Data (Data Dragon)
- **Versions & EN/VI Dictionaries**: `https://ddragon.leagueoflegends.com/api/versions.json`

### Custom Local Asset Protocol (`hexasset://`)
Registered in `lib.rs` via `register_asynchronous_uri_scheme_protocol("hexasset", ...)`:
- Maps `hexasset://<ddragon-relative-path>` → local disk cache (`<AppData>/HexForge/assets/<path>`).
- On cache miss, downloads once from `https://ddragon.leagueoflegends.com/cdn/<path>`, writes to disk, and responds with `Cache-Control: public, max-age=31536000, immutable`.
- Rejects empty paths and `..` path traversal attempts (`400 Bad Request`).

---

## 3. Tauri IPC Commands (32 Registered)

All frontend-to-backend calls use `invoke(command, args)` from `@tauri-apps/api/core`.

### Player, Rank & Match History (13)

| Command | Description |
|---------|-------------|
| `resolve_player` | Resolves `gameName#tagLine` + `platform` → `PlayerInfo` and persists active player |
| `get_active_player` | Restores currently active `PlayerInfo` across windows |
| `get_player_region` | Fetches player's active TFT shard/region |
| `get_player_rank` | Returns ranked TFT entries (`tier`, `rank`, `league_points`, `wins`, `losses`, `peak_rating`) |
| `get_server_cutoffs` | Computes Grandmaster & Challenger LP cutoffs and LP needed for current platform |
| `get_player_stats` | Computes aggregate placement stats (`total_games`, `avg_placement`, `wins`, `top4`) |
| `get_match_history` | Returns cached match summaries from SQLite |
| `get_detailed_matches` | Returns full match cards (`placement`, `lp_delta`, `level`, `last_round`, `units`, `items`) |
| `refresh_matches` | Fetches latest `count` matches from Riot API and caches into SQLite |
| `get_challenger_standings` | Public Challenger leaderboard for active platform |
| `get_grandmaster_standings` | Public Grandmaster leaderboard for active platform |
| `get_master_standings` | Public Master leaderboard for active platform |
| `get_active_game_status` | Compliance-safe live status (`in_game`, `game_id`, `game_start_time` only) |

### Meta Comps, Items & Augments (7)

| Command | Description |
|---------|-------------|
| `sync_meta_data` | Manually triggers MetaTFT + Data Dragon sync; returns `SyncMetaResult` |
| `get_meta_comps` | Queries cached meta comps (supports filtering/search) |
| `get_meta_items` | Queries cached item tiers (`Craftable`, `Radiant`, `Artifact`, `Emblem`) |
| `get_meta_augments` | Queries merged Data Dragon dictionary (EN/VI) + curated tier ratings |
| `get_meta_sources` | Tier sources available, whether each has data, and the selected one |
| `set_meta_source` | Selects `metatft` (default) or a source id; re-ranks the cache and emits `meta-source-changed` |
| `import_augment_tiers` | Imports custom JSON augment tier ratings into SQLite |

### Augment & Armory OCR Scanner (5)

| Command | Description |
|---------|-------------|
| `scan_augments_now` | Triggers an immediate on-device Vision OCR scan (live TFT window or test image path) |
| `check_macos_permissions` | Checks `CGPreflightScreenCaptureAccess()` and in-process helper availability |
| `request_macos_screen_permission` | Triggers macOS Screen Recording permission prompt via `CGRequestScreenCaptureAccess()` |
| `set_auto_scan` | Enables or disables the background adaptive auto-scanner loop |
| `set_scan_calibration` | Adjusts vertical crop Y-offset (`-0.15` to `+0.15`) for non-standard aspect ratios |

### Overlay & Window Control (4)

| Command | Description |
|---------|-------------|
| `get_stage_context` | Returns the confirmed stage and optional player level from the active round tracker, or null when unavailable. |
| `is_tft_attached` | Returns whether the watcher has a game window, including a window on another Space. The lobby alone returns false. |
| `show_dashboard` | Hides overlay, restores macOS `Regular` policy, focuses dashboard window |
| `resize_overlay` | Updates overlay window dimensions |
| `set_panel_size` | Updates Rust hit-test click-through rectangle (`PANEL_HIT_RECT`) for active overlay UI |

### System, Diagnostics & Privacy (5)

| Command | Description |
|---------|-------------|
| `get_platform_status` | Fetches Riot platform maintenance & incident banners |
| `get_api_mode` | Returns active mode string (`Mock`, `Direct`, or `Proxy`) |
| `get_db_path` | Returns local SQLite database file path |
| `log_error` | Appends frontend IPC errors to the backend log file |
| `request_account_deletion` | **GDPR one-click wipe** — deletes all locally cached player & match data |

---

## 4. Reactive Tauri Events

| Event Name | Emitter | Payload / Behavior |
|------------|---------|--------------------|
| `shop-visible` | `round_tracker/mod.rs` | Normalized shop names sent only to the overlay during OCR updates. An empty array clears the highlights. |
| `tft-attached` | `process_watcher.rs` | `{ state: { Attached: { x, y, width, height } } }` — game window attached or resized |
| `tft-detached` | `process_watcher.rs` | `{ state: "Detached" }` — game closed, dashboard restored |
| `clear-puuid` | `process_watcher.rs` | `{ reason }` — clears active player state after detach timeout |
| `augments-detected` | `augment_scanner.rs` / `lib.rs` | `AugmentScanPayload` — renders floating tier badges above the 3 cards |
| `augments-cleared` | `augment_scanner.rs` / `lib.rs` | `()` — dismisses floating OCR badges when selection closes |
| `meta-data-synced` | `lib.rs` | `SyncMetaResult` — refreshes Dashboard & Overlay meta panels |
| `player-updated` | `commands.rs` | `PlayerInfo` — syncs resolved player across Dashboard & Overlay |
