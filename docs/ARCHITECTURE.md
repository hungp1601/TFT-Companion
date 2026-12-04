# HexForge Companion — Architecture (v0.6.1)

## Overview

HexForge Companion is a **Rust + Tauri v2** native desktop application for Teamfight Tactics (TFT). It uses a **dual-window architecture**:

1. **Dashboard Window (`dashboard`)** — A full desktop companion (`1200x800`) with 5 tabs (`Comps`, `Items`, `Augments`, `Profile`, `Settings`), bilingual `VI / EN` support, and auto-updater integration.
2. **In-Game Overlay Window (`overlay`)** — A frameless, transparent, click-through overlay that automatically snaps to the TFT game window geometry and floats above native **macOS Fullscreen Spaces** (`NSPanel` + `NonactivatingPanel` + `FullScreenAuxiliary`) without stealing keyboard/mouse focus.

---

## Core Engineering Principles

1. **Zero-Bloat Native macOS Core** — Rust backend + native macOS WebKit; no Overwolf, no Electron.
2. **In-Process Vision OCR (macOS)** — `AugmentScannerLib.swift` is statically linked via C FFI (`hexforge_scan_augments`), eliminating subprocess spawn latency and using perceptual header hashing to skip unchanged frames.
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
        I18n["i18n Context (VI / EN)\ncross-window localStorage sync"]
        Hooks["Hooks: useTftWatcher • useAppUpdater • useDraggable • useApi"]
    end

    subgraph IPC["Tauri v2 Bridge"]
        Cmds["32 IPC Commands (invoke)"]
        Events["Reactive Events\n(tft-attached, augments-detected, meta-data-synced, player-updated)"]
        Proto["Custom URI Scheme\nhexasset:// (Local Icon Cache)"]
    end

    subgraph Backend["Rust Native Backend (src-tauri)"]
        Lib["lib.rs\nAppState • Menu Bar Tray • Global Shortcut (⌥A) • Single Instance"]
        Watcher["process_watcher.rs\nNSWorkspace + CGWindowList\n2s poll + dual-monitor visibility"]
        OverlayCtl["overlay.rs\nNSPanel Fullscreen Auxiliary (macOS)\nHit-test Click-through & Focus Tracker"]
        Scanner["augment_scanner.rs\nAdaptive 1200ms/600ms Auto-Scan\nFuzzy Match (strsim) + Meta Enrichment"]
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
| `lib.rs` | `AppState`, `hexasset://` async asset cache protocol, menu bar tray, single-instance lock, auto-updater, 30-min meta lazy-sync loop, global shortcut (`Option+A`), registers 32 IPC commands |
| `commands.rs` | 32 `#[tauri::command]` handlers covering Riot Account/Match/League APIs, overlay control, meta data queries, OCR trigger/calibration, and GDPR deletion |
| `overlay.rs` | Converts macOS `NSWindow` to non-activating `NSPanel` (`level=1000`, `FullScreenAuxiliary`, `CanJoinAllSpaces`), manages `ActivationPolicy::Accessory`, hit-test click-through loop, and dynamic keyboard focus for overlay search inputs |
| `process_watcher.rs` | Detects TFT process & window geometry via `NSWorkspace` + `CGWindowList`; emits `tft-attached` / `tft-detached` |
| `augment_scanner.rs` | Adaptive background OCR loop (`1200 ms` idle / `600 ms` when cards open), calls Swift Vision via C FFI, matches Augment & Item Armory names with `strsim`, enriches with Tier (`S–D`), Stage ratings (`2-1 / 3-2 / 4-2`), related comps, and popular units |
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
| `hooks/useTftWatcher.tsx` | Listens for `tft-attached` / `tft-detached` and syncs overlay state |
| `hooks/useAppUpdater.tsx` | Checks GitHub Releases via `tauri-plugin-updater` for silent/one-click updates |
| `hooks/useDraggable.ts` | Smooth pointer dragging for the floating overlay pill |
| `i18n/index.tsx` | Vietnamese (`vi.json`) & English (`en.json`) localization synced across both WebViews |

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
    PW->>OV: tft-attached {x, y, width, height}
    OV->>OV: Switch to Accessory policy + NSPanel level 1000
    OV->>UI: Snap & show transparent click-through overlay

    loop Every 1200ms (600ms when cards shown)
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
    PW->>OV: tft-detached
    OV->>OV: Hide overlay, restore Regular policy & Dashboard
```
