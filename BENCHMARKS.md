# HexForge Companion v0.6.1 — Benchmarks (macOS)

Measured on **macOS Apple Silicon (`aarch64`)** using release artifacts and the running `.app` bundle.

## 1. Build & Disk Footprint (Measured)

| Artifact / Metric | Measured | Command / Source |
|-------------------|----------|------------------|
| Frontend production build | **368 ms** (`62` modules) | `npx vite build` |
| Frontend bundle (raw) | **260.5 KB** (`225.3 KB` JS, `34.5 KB` CSS, `0.7 KB` HTML) | `npx vite build` |
| Frontend bundle (gzipped) | **76.6 KB** | `npx vite build` |
| macOS installer (`.dmg`, `aarch64`) | **9.7 MB** | `ls -lh src-tauri/target/release/bundle/dmg/` |
| macOS app bundle (`.app`) | **24 MB** (`23 MB` main binary) | `du -sh` (includes bundled SQLite + statically linked Swift Vision OCR) |
| SQLite cache (`storage.db`) | **268 KB** | `ls -lh ~/Library/Application Support/HexForge/db/storage.db` |

## 2. Live Runtime Snapshot (Measured)

Captured on the running `/Applications/HexForge Companion.app` (Dashboard visible, TFT not running):

| Metric | Measured | Command |
|--------|----------|---------|
| CPU usage (idle) | **0.9%** | `top -l 2 -pid <pid> -stats pid,command,cpu,mem` |
| Physical memory footprint | **76 MB** | `top -l 2 -pid <pid>` |
| Resident set size (RSS) | **136 MB** (`139,376 KB`) | `ps -axo pid,rss,%cpu,comm` |

## 3. Not Yet Profiled

The following metrics are architectural characteristics from source code and have **not** been formally benchmarked under load yet:

- **In-game OCR CPU & latency** (`augment_scanner.rs` + `AugmentScannerLib.swift`): polls every `1200 ms` during normal play with perceptual header-hash skip (`skipped_unchanged`), switching to `600 ms` while selection cards are open.
- **Cold-start time to first interactive paint**: not timed with a stopwatch/trace.
- **Overlay hidden thread idle CPU**: `overlay.rs` guards hit-test and focus loops with an `OVERLAY_VISIBLE` `AtomicBool`, not individually profiled with Instruments.
- **Direct Riot API latency**: depends on region and network conditions.

## 4. Platform Positioning on macOS

| Approach | Examples | macOS Native | Fullscreen Overlay | Bundled Runtime |
|----------|----------|--------------|--------------------|-----------------|
| Overwolf | MetaTFT, Mobalytics, TFTactics | No (Windows-only) | No | Overwolf + Chromium |
| Electron | DAK.GG, LoLCHESS | Partial | Breaks on macOS Spaces | Bundled Chromium + Node.js |
| Web-only | Tactics.tools | Browser tab | No (Alt-Tab) | None |
| **HexForge Companion** | **This repo** | **Yes (`aarch64` / `x86_64`)** | **Yes (`NSPanel` `FullScreenAuxiliary`)** | **None (system WebKit)** |
