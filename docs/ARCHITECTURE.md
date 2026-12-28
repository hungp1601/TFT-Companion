# HexForge Companion — Architecture

## Overview

HexForge Companion is a **Rust + Tauri v2** native desktop application for Teamfight Tactics (TFT). It uses a **dual-window architecture**:

1. **Dashboard Window (`dashboard`)** — A full desktop companion (`1200x800`) with 5 tabs (`Comps`, `Items`, `Augments`, `Profile`, `Settings`), bilingual `VI / EN` support, and auto-updater integration.
2. **In-Game Overlay Window (`overlay`)** — A frameless, transparent, click-through overlay that automatically snaps to the TFT game window geometry and floats above native **macOS Fullscreen Spaces** (`NSPanel` + `NonactivatingPanel` + `FullScreenAuxiliary`) without stealing keyboard/mouse focus.

---

## Core Engineering Principles

1. **Zero-Bloat Native macOS Core** — Rust backend + native macOS WebKit; no Overwolf, no Electron.
2. **Native Vision OCR (macOS)** — `AugmentScannerLib.swift` is statically linked via C FFI (`hexforge_scan_augments`), using perceptual header hashing to skip unchanged frames. Vision itself runs in one long-lived helper, the app started again with `--ocr-helper` (`OcrWorker.swift`): a Vision read can hang for good, so a helper that stops answering is killed and replaced, and its threads are saved to `logs/ocr-stuck.txt`.
3. **Zero-Latency Local Assets (`hexasset://`)** — Custom async Tauri URI scheme protocol fetches Data Dragon PNGs once and serves them from local disk with immutable caching.
4. **Offline-First Storage** — SQLite in **WAL mode** (`rusqlite` bundled) + in-memory `RwLock` snapshot cache for sub-millisecond meta lookups.
5. **Riot Policy Compliance** — Zero live opponent scouting, zero decision dictation, one-click GDPR local data wipe, and legal boilerplate on every view.

---

## System Architecture

```mermaid
flowchart TB
    subgraph Frontend["React 18 + TypeScript Frontend (76.6 KB gzip)"]
        Dash["Dashboard Window\n(Comps • Items • Augments • Profile • Settings)"]
        Ovl["Transparent Overlay Window\n(Floating Pill • Drawers • AugmentTierOverlay • PinnedWidget)"]
        I18n["i18n Context (VI / EN / KO)\ncross-window localStorage sync"]
        Hooks["Hooks: useTftWatcher • useAppUpdater • useDraggable • useApi"]
    end

    subgraph IPC["Tauri v2 Bridge"]
        Cmds["32 IPC Commands (invoke)"]
        Events["Reactive Events\n(tft-attached, augments-detected, meta-data-synced, player-updated)"]
        Proto["Custom URI Scheme\nhexasset:// (Local Icon Cache)"]
    end

    subgraph Backend["Rust Native Backend (src-tauri)"]
        Lib["lib.rs\nAppState • Menu Bar Tray • Global Shortcut (⌥A) • Single Instance"]
        Watcher["process_watcher.rs\nNSWorkspace + CGWindowList\n300 ms in game, 1 s idle"]
        OverlayCtl["overlay.rs\nNSPanel Fullscreen Auxiliary (macOS)\nClick-through and focus handling"]
        Scanner["augment_scanner.rs\nAdaptive 400ms/180ms Auto-Scan\nFuzzy Match (strsim) + Meta Enrichment"]
        SwiftOCR["AugmentScannerLib.swift (C FFI)\nScreenCaptureKit + Apple Vision OCR\nHeader Hash Fast-Gate (EN + VI)"]
        Meta["meta_data.rs\nAuto Lazy-Sync (30m)\nMetaTFT Comps/Items + Data Dragon"]
        RiotAPI["api.rs\nRiot API Client (Mock / Direct / Proxy)"]
        DB["db.rs\nSQLite (WAL Mode) + In-Memory Cache"]
    end

    Dash <--> Cmds
    Ovl <--> Cmds
    Dash <--> Events
    Ovl <--> Events
    Dash --> Proto
    Ovl --> Proto

    Cmds --> Lib
    Lib --> Watcher
    Lib --> OverlayCtl
    Lib --> Scanner
    Scanner <--> SwiftOCR
    Lib --> Meta
    Lib --> RiotAPI
    Meta <--> DB
    RiotAPI <--> DB
    Scanner --> Meta
```

---

## Module Breakdown

### Rust Backend (`src-tauri/src/`)

| Module | Responsibility |
|--------|----------------|
| `main.rs` | Binary entrypoint, invokes `lib::run()` |
| `lib.rs` | `AppState`, `hexasset://` async asset cache protocol, menu bar tray, single-instance lock, auto-updater, 30-min meta lazy-sync loop, registers 32 IPC commands |
| `commands.rs` | 32 `#[tauri::command]` handlers covering Riot Account/Match/League APIs, overlay control, meta data queries, OCR trigger/calibration, and GDPR deletion |
| `overlay.rs` | Converts macOS `NSWindow` to non-activating `NSPanel` (`level=1000`, `FullScreenAuxiliary`, `CanJoinAllSpaces`), manages `ActivationPolicy::Accessory`, hit-test click-through loop, and dynamic keyboard focus for overlay search inputs |
| `process_watcher.rs` | Detects TFT process & window geometry via `NSWorkspace` + `CGWindowList`; emits `tft-attached` / `tft-detached` |
| `augment_scanner.rs` | Adaptive background OCR loop (`400 ms` in game / `180 ms` when cards are open or an augment is due), calls Swift Vision via C FFI, matches Augment & Item Armory names with `strsim`, enriches with Tier (`S–D`), Stage ratings (`2-1 / 3-2 / 4-2`), related comps, and popular units |
| `meta_data.rs` | Fetches and parses MetaTFT Comps/Items/Augment Tiers + Data Dragon (EN & VI), stores in SQLite and maintains an in-memory `RwLock` snapshot cache |
| `api.rs` | Rate-limited Riot API client supporting 3 runtime modes: `Mock` (offline), `Direct` (`.env` `RGAPI_KEY`), and `Proxy` (`RIOT_PROXY_URL`) |
| `db.rs` | SQLite initialization (WAL pragma), schema migrations, player/match/meta tables, and cascade GDPR wipe |
| `logger.rs` | Structured file logger (`hlog!`) writing to local app data directory |

### Native macOS Helper (`src-tauri/macos-helper/`)

| File | Responsibility |
|------|----------------|
| `AugmentScannerLib.swift` | Statically linked Swift library exposed via `@_cdecl("hexforge_scan_augments")`. Captures TFT window via `ScreenCaptureKit`, crops 16:9 HUD safe-frame regions, runs `VNRecognizeTextRequest` (EN + VI), computes perceptual header hashes for fast-gate skipping, and returns card anchor coordinates |

### React Frontend (`src/`)

| Component / Hook | Responsibility |
|------------------|----------------|
| `App.tsx` | Routes between `dashboard` and `overlay` windows, manages tabs, reactive Tauri event listeners, and player state |
| `MetaCompsPanel.tsx` | Searchable, tier-filtered MetaTFT comps with champion portraits, traits, carry builds, and levelling guides |
| `MetaItemsPanel.tsx` | Craftable, Radiant, Artifact, and Emblem item tier list with popular holders |
| `MetaAugmentsPanel.tsx` | Augment tier list (`S–D`), stage ratings (`2-1`, `3-2`, `4-2`), categories, and JSON tier import |
| `AugmentTierOverlay.tsx` | Renders floating tier badges & related comp tags anchored directly over the 3 in-game Augment / Item Armory cards |
| `PlayerSearch.tsx`, `RankDisplay.tsx`, `PlayerStats.tsx`, `MatchHistory.tsx` | Riot ID lookup, ranked tier & GM/Challenger server cutoffs, aggregate stats, and detailed match history (units, stars, items, LP delta) |
| `PinnedWidget.tsx` | Compact draggable rank + live game status pill |
| `MacOsSetupCard.tsx` | Screen Recording permission status & one-click macOS setup + OCR vertical offset calibration |
| `GameTooltip.tsx`, `LegalFooter.tsx`, `PlatformStatus.tsx` | Hover tooltips, Riot legal disclaimer, server status |
| `hooks/useTftWatcher.tsx` | Reads the current attachment state and updates the dashboard indicator from watcher events |
| `hooks/useAppUpdater.tsx` | Checks GitHub Releases via `tauri-plugin-updater` for silent/one-click updates |
| `hooks/useDraggable.ts` | Smooth pointer dragging for the floating overlay pill |
| `i18n/index.tsx` | Texts of the app (`locales/*.json`) synced across both WebViews |
| `i18n/languages.ts` | Table of the languages: names, date format, Data Dragon folder, which augment/item name to show |

---

## Adding a Language

What differs between languages sits in three tables, one for each part of the app. The rest of the code asks them. A test fails when they do not list the same languages.

| Table | Holds |
|-------|-------|
| `src/i18n/languages.ts` | Label, flag, date format, Data Dragon folder, order of names to show, how the level is written |
| `src-tauri/src/language.rs` | Data Dragon folder, level words, words near the shop that are no champion, whether scans must be told to read it |
| `src-tauri/macos-helper/Languages.swift` | Vision languages, titles of the augment and item choices, whether names can be one or two characters |

1. Add a row to each table, and raise `COUNT` in `language.rs`.
2. Add `src/i18n/locales/<code>.json` with every key of `en.json`, and list it in `DICT` in `i18n/index.tsx`.
3. Add the `name_<code>` and `desc_<code>` fields and columns: the structs in `meta_data/mod.rs`, the tables in `db/mod.rs` and the queries in `meta_data/storage.rs`. The compiler points at the other places that fill in names.
4. Texts written in the code as `tx("…", "…", "…")` show in English until they get one for the new language (`pickText` in `i18n/index.tsx`).
5. Get real screenshots of an augment choice, an item choice and the shop, and check what Vision reads. Set `quickMode` to false when its quick mode garbles the letters. Add drawn pictures like `*-ko-drawn.png` as tests, not screenshots of other people.

---

## Overlay & OCR Lifecycle

```mermaid
sequenceDiagram
    participant TFT as TFT Game Window
    participant PW as process_watcher.rs
    participant OV as overlay.rs (NSPanel)
    participant OCR as augment_scanner.rs + Swift Vision
    participant UI as Overlay WebView

    TFT->>PW: Game launches / enters Fullscreen Space
    PW->>OV: Focused game window and bounds
    OV->>OV: Switch to Accessory policy + NSPanel level 1000
    OV->>UI: Snap & show transparent click-through overlay

    TFT->>PW: Loses focus or leaves current Space
    PW->>OV: Hide HUD without opening Dashboard
    TFT->>PW: Visible and focused again
    PW->>OV: Restore HUD at current bounds

    loop Every 400ms (180ms when cards shown or an augment is due)
        OCR->>TFT: ScreenCaptureKit frame + header hash check
        alt Header unchanged
            OCR-->>OCR: Skip OCR (fast-gate)
        else Augment / Item Armory detected
            OCR->>UI: Emit augments-detected (tiers, stages, comps, anchors)
            UI->>UI: Render floating S/A/B/C/D badges above 3 cards
        else Selection closed
            OCR->>UI: Emit augments-cleared
        end
    end

    TFT->>PW: Game exits
    PW->>OV: No game window
    OV->>OV: Hide overlay, restore Regular policy & Dashboard
```

## Tier sources (`meta_data/sources`)

MetaTFT is the base: only it has placements, games and builds. Any other site is an adapter implementing `TierSource` (id, section URLs, `parse`; its name and logo come from `platforms.json`). Its lists are cached in `meta_source_tiers` and joined to MetaTFT's rows when they are read:

- **Comps** are paired with a site's guides by unit overlap and carry, one guide per comp. A curated tier is stored in `rank_avg` as the middle placement of that tier's band; `avg_placement` is never changed. Comps without a ranked guide go last.
- **Items and augments** join by id. A row the selected source does not rate keeps MetaTFT's tier.

To add a site: write `sources/<site>.rs`, add it to `SOURCES`, describe it in `src/config/platforms.json` with a logo in `public/sources/`, and cover its parser in `sources/tests.rs`. The picker, storage, sync and team builder scoring pick it up from there. `cargo test --lib live_sources -- --ignored --nocapture` checks the adapters against the live sites.

`src/config/platforms.json` switches platforms, their tabs and their filters on or off for both Rust and the UI (each switch is explained in `platforms.ts`). Rust sends it to the UI with the current selection, so user settings can later be merged in `sources/platforms.rs`.
