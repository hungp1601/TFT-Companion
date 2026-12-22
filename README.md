# HexForge Companion

Native macOS companion and fullscreen overlay for Teamfight Tactics, built with Rust, Tauri v2, Swift (`Vision` + `ScreenCaptureKit`), and React 18.

**English** | [Tiếng Việt](README.vi.md) · **[Download Latest macOS (.dmg)](https://github.com/hungp1601/TFT-Companion/releases/latest)** · [All Releases](https://github.com/hungp1601/TFT-Companion/releases/latest) · [Quick Start](#quick-start-macos)

---

## What it does

Most TFT overlays depend on Overwolf and do not run natively on macOS. HexForge Companion is a standalone Mac app with two windows:

1. **Dashboard** (`1200x800`) — Meta comps, items, augments, player profile/match history, and settings.
2. **In-game overlay** — Transparent, click-through `NSPanel` that floats over macOS Fullscreen TFT (`TFTClient-Mac-Shipping`) without stealing focus.

### Key capabilities

- **macOS Fullscreen Space overlay**: Converts the overlay `NSWindow` to a non-activating `NSPanel` (`FullScreenAuxiliary`, `CanJoinAllSpaces`, `NSScreenSaverWindowLevel`, `ActivationPolicy::Accessory`) so it stays visible above native fullscreen TFT.
- **Click-through with selective input**: Clicks outside active overlay panels pass through to the game. Opening a search field inside an overlay drawer temporarily enables keyboard focus and returns it to TFT when closed.
- **On-device Augment & 5-Slot Item/Radiant Armory OCR**: `AugmentScannerLib.swift` is statically linked via C FFI (no subprocess spawning). Uses `ScreenCaptureKit` and Apple `Vision` to detect Augment selections and 4/5-slot Artifact, Radiant, and Craftable Item Armories in English and Vietnamese.
  - Polls every `400 ms` during normal play with header-hash skipping (`skipped_unchanged`), tightening to `180 ms` while selection cards are open so rerolls update quickly.
  - Global shortcut `Option + A` (`⌥A`) triggers an immediate scan.
- **Pin a comp** from Rankings → Comps or the in-game Comps drawer. The pin moves a matching comp to the top and keeps its champions and items on the overlay between sessions. Drag the header to move it, click × to unpin, or pin another comp to replace it.
- **Pinned guide** — Open **Guide** on the pinned lineup to follow the current level or preview another one. See positioning and item recipes, mark three-star targets and keep notes on this Mac. Collapse the lineup without removing the pin. The level schedule uses MetaTFT data and shows typical timings.
- **Shop and choice highlights** — With screen recording allowed, green outlines mark pinned units read in the shop. Pin badges on augment or armory choices show a matching trait or item holder. Turn off shop highlights or stage tips in **Guide → Levels**.
- **Item recipes** — Select one or two components in **Items** to filter the rankings. Pick the same component twice for a double recipe. The reset arrow clears the pair.
- **Lightweight Auto Match Recorder (macOS)**: Automatically detects match start/end (`TFTClient-Mac-Shipping`, ignoring lobby) and records hardware-encoded H.264 MP4 replays to `~/Movies/HexForge Replays/` (`Lite 720p 10fps ~150 MB/30m` default, or Balanced/High in Settings).
- **Local meta cache & icon cache**: Syncs MetaTFT comps/items/augment tiers and Riot Data Dragon (EN + VI) into SQLite (WAL mode) every 30 minutes, with an in-memory `RwLock` snapshot. Icons are cached on disk via a custom `hexasset://` URI scheme.
- **Interactive Team Builder & Live Board Capture**: Plan Set 19 comps on a full hex board in both Dashboard and Overlay with live trait synergies, item slots, star levels, Riot Team Code (`02...TFTSet19`) import/export, and 1-click combat board capture. See [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md).
- **Automatic Round-by-Round Match Tracker**: Records each round's stage, W/L/PVE result, opponent, HP, gold, level, XP, reroll count, and lobby HP into SQLite (with OCR-only fallback when Live Client API is unavailable) and automatically pairs sessions with Riot match history.
- **8-Player Match Scoreboard & Rank Progression Graph**: Inspect all 8 players' boards, traits, augments, and items in Match History with 1-click team code copy, plus an interactive LP/tier progression chart (`RankGraph`) in Profile.
- **Bilingual UI (VI / EN) & Synced Theme Switcher**: Switches between Vietnamese and English, and between System, Light, and Dark themes, synced across Dashboard and Overlay windows.
- **Global Riot API & Local Client Auto-Detection**:
  - Auto-detects the logged-in account from the local **Riot Client** or **LoL/TFT Client (LCU)** lockfile on startup (or via the **Detect** button in Profile).
  - Global routing across `americas`, `europe`, `asia`, and `sea` (`Auto` server search automatically detects the player's active TFT platform).
  - Automatically refreshes match history when a live game ends (`spectator-tft-v5`), and includes Challenger, Grandmaster, Master, and **Hyper Roll** (`tft-league-v1`) leaderboards.
- **Offline Mock mode & privacy**: Works without a Riot API key for testing. Sends no telemetry; includes one-click local data deletion (`request_account_deletion`).

---

## Measured performance (Apple Silicon)

Measured locally on macOS (`aarch64`). Detailed breakdown in [BENCHMARKS.md](BENCHMARKS.md).

| Metric | Measured | Method |
|--------|----------|--------|
| macOS installer (`.dmg`) | **9.7 MB** | `ls -lh` on release bundle |
| macOS app bundle (`.app`) | **24 MB** (`23 MB` binary) | `du -sh` (includes bundled SQLite + Swift OCR) |
| Frontend build (`vite build`) | **368 ms** (`62` modules) | `npx vite build` |
| Frontend bundle (`dist/`) | **76.6 KB gzip** (`260.5 KB` raw) | `npx vite build` |
| Idle memory (Dashboard open) | **76 MB** phys (`136 MB` RSS) | `top -pid` / `ps` on running `.app` |
| Idle CPU (Dashboard open) | **0.9%** | `top -l 2 -pid` |
| Local SQLite cache (`storage.db`) | **268 KB** | `ls -lh` after meta sync |

*In-game OCR CPU load during an active TFT match and cold-start latency have not been formally profiled yet.*

---

## Screenshots

### Dashboard — Meta Comps
![HexForge Companion — Meta Comps Dashboard](docs/images/dashboard-comps.jpg)

### In-Game Overlay — Floating Pill & Comps Drawer
![HexForge Companion — Overlay Comps Drawer](docs/images/overlay-comps.jpg)

### In-Game Overlay — Live Augment Tier OCR
![HexForge Companion — Live Augment Tier Overlay](docs/images/overlay-augments.jpg)

---

## Data Sources (MetaTFT API)

Meta, ladder, and profile data is fetched from public **MetaTFT** endpoints and cached locally in SQLite (WAL mode) with an automatic 30-minute background sync:

| Data | MetaTFT Endpoint |
|------|------------------|
| **Meta Comps** | `GET https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100` |
| **Meta Items** | `GET https://api-hc.metatft.com/tft-stat-api/items?queue=1100` |
| **Item Popular Holders** | `GET https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={name}&queue=1100` |
| **Augment Tiers** | `GET https://api-hc.metatft.com/tft-stat-api/augments_tiers` |
| **Player Profile & Matches** | `GET https://api.metatft.com/public/profile/lookup_by_riotid/{platform}/{gameName}/{tagLine}` |
| **Server Cutoffs & Leaderboard** | `GET https://api.metatft.com/tft-leaderboard/v2/{platform}?offset=0&limit=100` |

Localized names (EN/VI) and icons come from **Riot Data Dragon** (`ddragon.leagueoflegends.com`) and are cached on disk via `hexasset://`. Optional Riot Official API (`RGAPI_KEY`) is supported for direct account/match queries.

---

## Quick start (macOS)

### Download

| Platform | File | Size | Link |
|----------|------|------|------|
| macOS (Apple Silicon `aarch64`) | `HexForge.Companion_<version>_aarch64.dmg` | `~10 MB` | [Latest Release `.dmg`](https://github.com/hungp1601/TFT-Companion/releases/latest) |

### Install

**Option 1 — One-line Terminal install (recommended, no Gatekeeper warning):**

```bash
curl -fsSL https://raw.githubusercontent.com/hungp1601/TFT-Companion/main/install-macos.sh | bash
```

**Option 2 — Manual `.dmg` download:**

1. Download the latest `HexForge.Companion_<version>_aarch64.dmg` from [GitHub Releases](https://github.com/hungp1601/TFT-Companion/releases/latest), open the `.dmg`, and drag **HexForge Companion** to `/Applications`.
2. Because this open-source build is ad-hoc signed (not Apple notarized), remove the browser quarantine flag once before opening:
   ```bash
   xattr -cr "/Applications/HexForge Companion.app"
   ```
3. Open the app and grant **Screen Recording** permission in **System Settings → Privacy & Security → Screen Recording** for on-device Augment/Armory OCR.

See [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md) for Homebrew Cask setup and troubleshooting.

### Live Riot API (optional)

Create `~/Library/Application Support/HexForge/.env`:

```env
RGAPI_KEY=RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
RIOT_REGION=auto
RIOT_PLATFORM=auto
```

Restart the app to switch from Mock mode to Direct mode.

### Build from source

Requires macOS 12+, Xcode Command Line Tools (Swift), Rust (stable), and Node.js 18+.

```bash
git clone https://github.com/hungp1601/TFT-Companion.git
cd TFT-Companion

npm install
npm run tauri dev      # Development
npm run tauri build    # Release .app and .dmg in src-tauri/target/release/bundle/
```

---

## Controls

| Action | Trigger |
|--------|---------|
| Scan Augments / Item Armory now | `Option + A` (`⌥A`) |
| In-game overlay | Keep HexForge running. The overlay appears when TFT has focus, hides when you switch away, and returns when you switch back. The dashboard returns when the game closes. |
| Return to Dashboard | **Dashboard** button in overlay pill or Menu Bar menu |
| Move overlay pill | Drag the floating pill bar |
| Switch language | `VI / EN` toggle in Dashboard header |

---

## Architecture

```mermaid
flowchart LR
    UI["React 18 + TS\nDashboard & Overlay"] <-->|32 IPC commands & events| Rust["Rust Backend (Tauri v2)"]
    UI -->|hexasset://| Cache["Local PNG cache"]
    Rust --> Watcher["process_watcher.rs\nNSWorkspace + CGWindowList"]
    Rust --> Panel["overlay.rs\nNSPanel FullScreenAuxiliary"]
    Rust --> OCR["augment_scanner.rs\nSwift Vision C FFI"]
    Rust --> Meta["meta_data.rs\nMetaTFT + Data Dragon"]
    Rust --> Riot["api.rs\nMock / Direct / Proxy"]
    Meta --> DB[("SQLite WAL")]
    Riot --> DB
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md), [docs/API.md](docs/API.md), and [docs/RELEASE.md](docs/RELEASE.md) (release notes & SHA-256 checksums).

---

## Riot Games compliance

- Opponent boards and items are never read. The optional lobby overlay shows the 8 players' public ranks and results.
- Augments show qualitative tiers only, never win rates or average placement.
- Read-only window inspection via standard macOS APIs (`NSWorkspace`, `CGWindowList`, `ScreenCaptureKit`); no memory reading or game file modification.
- Data is stored locally in SQLite; delete it in **Settings → Your Data**. Player lookups go to Riot (through the HexForge proxy) and MetaTFT.

Details, including features still to be cleared with Riot: [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

---

## Requirements

- **macOS 12.0+** (Apple Silicon recommended; Intel 64-bit supported)
- **Screen Recording permission** (only required for on-device OCR)

## Buy Me a Coffee

HexForge Companion is free and open-source with zero ads or telemetry. If it helps you climb, you can buy me a coffee via:

- **PayPal (International):** [paypal.me/eddypahm](https://paypal.me/eddypahm)
- **MoMo / VietQR (Vietnam — `PHAM VIET HUNG`):**

<p align="center">
  <img src="docs/images/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" width="240" />
</p>

## License

MIT — see [LICENSE](LICENSE).

---

*HexForge Companion isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.*
