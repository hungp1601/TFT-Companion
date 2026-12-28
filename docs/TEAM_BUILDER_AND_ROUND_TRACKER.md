# Set 19 Team Builder & Live Round Tracker

Documentation for the Set 19 multi-trait Team Builder, in-game Overlay capture, and round-by-round match telemetry added to HexForge Companion.

---

## 1. Set 19 Team Builder (`src/components/TeamBuilderPanel.tsx`)

Runs 100% client-side in both the **Dashboard** (`Ghép bài` / `Team Builder` tab) and the **In-Game Overlay** (hexagon icon in `OverlayQuickBar`).

### Modes

| Mode | Default Level | Objective | Mode-Specific Behavior |
|---|---|---|---|
| **Mở khóa Smeech** (`smeech`) | Lv.9 (Lv.5–10) | Activate ≥ 9 non-unique traits (stepper 1–14) | Excludes 1-unit unique traits, `Mystical Instrument`, and `Collab`. Pre-excludes 7 niche unlockable units (`Kobuko`, `Lulu`, `Tristana`, `Teemo`, `Janna`, `Akali K/DA`, `Akali True Damage`). |
| **Thứ Hạng Tộc Hệ** (`ladder`) | Lv.8 (Lv.4–10) | Hit Trait Ladder milestone (`2, 3, 4, 5, 6, 7, 8, 9, 13`) | Supports `+1` Tactician slot toggle, clamps 3/4/5-cost counts to realistic level odds, and includes an expandable **Lv.3 → Lv.10 transition roadmap** on each card. |
| **Ghép Collab** (`collab`) | Lv.8 (Lv.5–10) | Maximize board strength + unit tier score with 3 or 5 Collab | Searchable picker over all 40 Set 19 Collab ensembles (e.g. type `jinx gnar`). Enforces at least one 4-cost+ Tank at Lv.8+ (falls back cleanly if impossible). |

### Champion Tier Scoring

- Fetches live ranked unit placement stats from `GET https://api-hc.metatft.com/tft-stat-api/units?queue=1100` alongside Riot Data Dragon (`vi_VN` names/icons) and `https://data.metatft.com/lookups/TFTSet19_latest_en_us.json` (traits, costs, roles, unlock conditions, planner codes).
- Assigns each champion a live ranked tier (`S / A / B / C / D`) and normalized `tierScore` (`20–100`).
- Each solved comp is scored on a `0–100` scale (`Hạng S / A / B / C`): **70% weighted champion tier score** (Carries `1.35×`, 4–5 cost `1.15×`) + **30% trait/frontline/carry synergy score**, then adjusted for tank/damage balance, emblem holders, trait breakpoints that win, and how close the board is to a strong comp of the platform picked in the ranking dropdown (up to ±6). The same platform fit steers the search in all four modes, so another platform finds other boards. A board that is at least 70% of a reroll comp counts that comp's cheap carries at 3 stars (from level 8 only with **Đã lên 3 sao** on) (marked 3★; see `reroll.ts`). Champions above 5 gold (Smeech, Rakan, Sona, Baron) are suggested by Flex only from their unlock level and on boards close to a meta comp that fields them; the other modes use them when the player adds them. At levels 7 to 9 Flex adds up to 3 points to a board that is a whole meta comp. Flex also searches from every meta comp and every champion, and shows varied teams (different champions and carries) before variants of the top one. A variant one champion away from a whole meta comp has to beat it by more than 2 points to be shown instead. In every mode an emblem that opens no breakpoint costs points, so boards use the emblems held. Flex gives an emblem past the breakpoint reached little credit, and one whose trait stays inactive neither credit nor a holder. K/DA counts total star level in every mode (Flex assumes 2 stars, 3 for a reroll carry, 1 for a champion above the roll-down). Traits past the target add little: Smeech and Ladder only need the target. Results can be sorted by total score, champion tier score, or active trait count.
- **Team Planner Codes (`02...TFTSet19`)**: paste directly to populate `Bắt buộc có` and solve immediately, or click **Copy mã** on any result card.

### Seasonal Feature Flag (`src/config/features.ts`)

Because Set 19 mechanics (Smeech, Collab, Trait Ladder) change on Set rotation, the Team Builder can be disabled without touching component code:

- **Hide entirely (Dashboard + Overlay)**: set `VITE_ENABLE_TEAM_BUILDER=false` in `.env` (or `FEATURES.teamBuilder.enabled = false` in `src/config/features.ts`). Overlay idle hit-test width automatically shrinks back from `216px` to `180px`.
- **Disable individual modes**: toggle `FEATURES.teamBuilder.modes.smeech`, `.ladder`, or `.collab`.

---

## 2. In-Game Board Capture

All capture paths are read-only and Riot-compliant (no memory reading or DLL injection):

1. **Auto Damage Meter Portrait Matching (macOS)** — `BoardOcr.swift` (`extractDamageMeterPortraitPatches`) + `src/utils/portraitMatcher.ts`:
   - During active PvP combat (when the top-center opponent banner is visible), Swift crops up to 10 right-side Damage Meter portrait slots (`cropUiCentered` 16:9 safe-frame) and downscales each non-empty slot to `8×8` RGB (`192` bytes); `round_tracker/combat_board.rs` caches the snapshot (`get_last_combat_board`) and drops it when the match ends.
   - On the frontend, `matchPortraitPatches` compares those patches against cached `8×8` RGB fingerprints of all 90 Set 19 DDragon portraits in `< 0.2 ms`. A slot counts only if its best champion beats the runner-up by a clear margin, and the 1-click **Nạp & Ghép** bar appears only with ≥ 3 matched units.
   - In **Ghép Collab**, a capture auto-picks the Collab preset sharing ≥ 3 fielded units, and only when no other preset ties it.
2. **Auto-Clipboard Watcher (`read_from_clipboard`)**:
   - While `TeamBuilderPanel` is mounted and visible in Tauri, polls the OS clipboard every `2.2s` (`pbpaste` / `Get-Clipboard` / `xclip`) and ignores codes copied by HexForge itself.
   - When a new `02...TFTSet19` Team Planner code appears, shows an inline 1-click **Nhập & Ghép ngay** prompt.
3. **On-Demand Screen OCR (`capture_tft_board_ocr`)**:
   - Runs Apple Vision `.accurate` OCR (`vi-VN` + `en-US`) on the TFT window to extract Team Planner/board names, Shop units, level, and left-sidebar traits (with trait-based board inference when 3D board models have no text labels).

---

## 3. Live Round Telemetry & Profile Match History

- **Storage (`src-tauri/src/db.rs`)**: SQLite tables `match_round_sessions` and `match_rounds` (WAL mode, cascade delete).
- **Background Tracker (`src-tauri/src/round_tracker.rs`)**:
  - Polls every `3s` while `TFTClient-Mac-Shipping` is running (`6s` idle sleep when closed).
  - Reads the 8 lobby player names (plus gold/level when exposed) from Riot's local Live Client Data API (`https://127.0.0.1:2999/liveclientdata/*`) using a single reused `OnceLock<reqwest::Client>`.
  - Runs downscaled (`1280px` max) Apple Vision `.fast` OCR on macOS to capture **Stage-Round** (`2-1`–`7-6`), **PvP Opponent**, **Win / Loss / PvE** (from HP delta), **Self HP**, **Gold**, **Level + XP** (`8/10`), **Level-up rounds**, **Roll count per round** (shop refresh detection), and **all 8 Lobby players' HP** (including the player's own nameless bold-HP row).
  - Uses signature dirty-checking so SQLite writes and `"round-tracker-updated"` IPC events fire only when round data actually changes.
  - **Per-unit damage** (`round_tracker/unit_damage.rs`): while the expanded Damage Meter shows *your* board on the "Sát Thương Gây Ra" / "Damage Dealt" tab, each row's number and an 8x8 fingerprint of the portrait beside it are kept per round (`match_rounds.unit_damage_json`, highest reading wins). Readings in a round's first 20s (planning) or on a carousel belong to the previous fight; a reading with a skipped or out-of-order row is dropped. Writes are spaced 3s apart and flushed when the match ends. Needs a ≥1080p window (720p text is too small for Vision).
- **Profile Integration (`src/components/MatchHistory.tsx`, `src/components/MatchRoundDetail.tsx`)**:
  - Automatically links local round sessions to Riot `DetailedMatch` rows by `match_id` or timestamp proximity (`±55 min`).
  - Expands inline per match to show Win/Loss summary, total rolls, level-up stages, clickable round strip, pure-SVG HP/Gold/Lobby-Avg chart, and an 8-player Lobby HP table for the selected round.
  - "Sát thương theo tướng" panel: champion icon (matched against DDragon `image.icon` art), damage bar and share for the round, or summed per champion over the match.
  - Unmatched/just-finished local sessions appear above the match list until Riot syncs the game.

### New Tauri IPC Commands

| Command | Purpose |
|---|---|
| `read_from_clipboard` | Read OS clipboard without requiring overlay WebView focus |
| `capture_tft_board_ocr` | On-demand TFT window OCR + Damage Meter portrait patch extraction |
| `get_last_combat_board` | Return the latest PvP combat snapshot cached by `round_tracker` |
| `get_round_sessions` | List recent SQLite round-tracking sessions with all rounds |
| `get_active_round_session` | Return the currently recording live match session |
| `capture_round_now` | Trigger an immediate round snapshot from Overlay Lobby (`●` button) |
| `delete_round_session` | Delete a local round-tracking session (cascades to `match_rounds`) |

---

## 4. Measured Performance (macOS Apple Silicon)

Measured locally on 2026-12-08.

| Operation | Measured | Conditions |
|---|---:|---|
| Solver — Mở khóa Smeech (Lv.9, 12 cards) | **202.1 ms** | Chrome `performance.now()` + `MutationObserver` (includes 25ms frame yield + DOM render) |
| Solver — Thứ Hạng Tộc Hệ (Lv.8, 12 cards) | **95.9 ms** | Chrome live measurement (`FastEvalCtx` + reusable `Int32Array`) |
| Solver — Lộ trình Lv.3 → 10 (8 levels) | **46.8 ms** | Chrome live measurement (70 portrait images, 0 broken) |
| Solver — Ghép Collab (`jinx gnar`, 12 cards) | **87.3 ms** | Chrome live measurement (40 presets filtered) |
| Swift Vision OCR `.fast` (background tracker) | **12.5 ms** | Real `1024×571` TFT screenshot (avg of 2 runs after warmup) |
| Swift Vision OCR `.accurate` (manual capture) | **107.6 ms** | Real `1024×571` TFT screenshot (50 lines recognized) |
| Swift Damage Meter `10 × 8×8` RGB patches | **3.13 ms** | 10 cropped portrait slots via `CGContext` |
| Frontend build (`tsc && vite build`) | **475 ms** | `314.11 kB` JS (`97.03 kB` gzip) · `71.57 kB` CSS (`12.18 kB` gzip) |
| Rust + Swift FFI check (`cargo check`) | **1.08 s** | Incremental check, 0 errors |
| Responsive layout (`768×900` & `1280×900`) | **0 overflow** | `scrollWidth === innerWidth`, 0 broken images, 0 console errors |

---

## 5. Screenshots

### Mode 1 — Mở khóa Smeech (`1280×900`)
![Team Builder — Mở khóa Smeech](images/team-builder-smeech.png)

### Mode 2 — Thứ Hạng Tộc Hệ + Lộ trình Lv.3 → 10
![Team Builder — Thứ Hạng Tộc Hệ & Lộ trình](images/team-builder-ladder.png)

### Mode 3 — Ghép Collab (40 Set 19 Presets)
![Team Builder — Ghép Collab](images/team-builder-collab.png)

### Responsive Layout (`768×900`)
![Team Builder — Responsive 768px](images/team-builder-responsive.png)
