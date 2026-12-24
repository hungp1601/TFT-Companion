# HexForge Companion

A Teamfight Tactics companion for macOS: meta rankings, a team builder, match history, and an overlay that works over fullscreen TFT. It does not need Overwolf.

**English** | [Tiếng Việt](README.vi.md) · **[Download for macOS (.dmg)](https://github.com/hungp1601/TFT-Companion/releases/latest)** · [All releases](https://github.com/hungp1601/TFT-Companion/releases) · [Install guide](#quick-start-macos)

## Contents

- [In a match](#in-a-match)
- [Rankings](#rankings)
- [Team Builder](#team-builder)
- [Match history and replays](#match-history-and-replays)
- [Quick start (macOS)](#quick-start-macos)
- [Controls](#controls)
- [Privacy and Riot's rules](#privacy-and-riots-rules)
- [How it works](#how-it-works)
- [Data sources](#data-sources)
- [Performance](#performance)
- [Buy Me a Coffee](#buy-me-a-coffee)
- [License](#license)

![Meta comps ranking with tier, traits, average placement and games played](docs/images/dashboard-comps.jpg)

## In a match

The overlay appears when TFT has focus and hides when you switch away. Clicks outside its panels go to the game.

- **Augment and armory tiers.** HexForge reads the choices on screen, in English or Vietnamese, and shows a tier under each one. This covers augments and the craftable, Artifact and Radiant armories. Press `⌥A` to scan right away.
- **Pinned comp.** Pin a comp from the rankings and it stays on the overlay between sessions. Its guide has level timings, positioning, item recipes, three-star targets and your own notes. Timings are typical ones from MetaTFT data.
- **Shop marks and reminders.** Shop cards with a champion from your pinned comp get a gold border. The overlay also reminds you when to level, and when to roll on a win or loss streak at 2-6 and 3-6. You can turn each of these off in **Settings**.
- **Glass amount.** Panels can be solid, see-through or anything between, so you can still see the board behind them.

![Overlay with a pinned comp and its level guide over the board](docs/images/overlay-guide.jpg)

![Overlay comps drawer over the board](docs/images/overlay-comps.jpg)

![Augment tiers under each augment choice](docs/images/overlay-augments.jpg)

*The first two images show the overlay placed over a frame from a recorded match. The augment image is from an earlier version, so its top bar looks different. Opponent names are blurred in all screenshots.*

## Rankings

Comps, items, augments, champions and traits, from MetaTFT statistics, or ranked by TFT Academy's tier lists. The source picker in the header (MetaTFT by default) applies to every ranking, the overlay and team builder scores. Pick a minimum rank and the last 1, 3 or 7 days; comps, items, champions and traits all use that choice (it does not apply to TFT Academy's tiers).

Open a comp to see its boards by level, positioning, item priority and suggested augments. In **Items**, pick one or two components to see what they build.

![Comp details with boards by level, positioning, level timings, item priority and augments](docs/images/comp-guide.jpg)

![Champion rankings with average placement, Top 4, win rate, play rate and best items](docs/images/champion-rankings.jpg)

## Team Builder

Suggests Set 19 boards for your level, from the units you own, the carry you want, the units you refuse to play and the emblems you hold. There are four modes: Unlock Smeech, Trait Ladder, Collab Builder and Emblem Flex.

It can read your board from the screen or take a Team Planner code, and any result can be copied back as a code. It is also in the overlay. More in [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md).

![Team Builder in Unlock Smeech mode with suggested level 9 boards](docs/images/team-builder.jpg)

## Match history and replays

HexForge finds the account logged in to your Riot or League client, or you can search any Riot ID. Match history shows all 8 players' boards, items and augments, and refreshes when a game ends. The rank graph shows your LP change for each day.

![Rank graph grouped by day with daily LP change](docs/images/rank-graph.jpg)

**Round tracker.** While you play, HexForge records each round: result, opponent, HP, gold, level, rerolls, augments and damage by champion.

![Round tracker with result, HP and rerolls for each round](docs/images/round-tracker.jpg)

**Match video (macOS).** Press the record button on the overlay, or turn on automatic recording in **Settings** (off by default). The match then gets a **Video** tab with a mark at the start of each round, so you can jump straight to 4-2. You can correct the marks by hand.

| Quality | Size for 30 minutes |
|---------|---------------------|
| Lite, 720p 15 fps (default) | ~110 MB |
| Balanced, 720p 24 fps | ~200 MB |
| High, 900p 30 fps | ~330 MB |

![Recorded match playing in the app next to its list of rounds](docs/images/match-replay.jpg)

The app is in English and Vietnamese, with light and dark themes.

## Quick start (macOS)

Needs macOS 12 or later. The download is for Apple Silicon and is about 11 MB.

**From Terminal** (recommended, no Gatekeeper warning):

```bash
curl -fsSL https://raw.githubusercontent.com/hungp1601/TFT-Companion/main/install-macos.sh | bash
```

**From the `.dmg`:**

1. Download the latest `HexForge.Companion_<version>_aarch64.dmg` from [GitHub Releases](https://github.com/hungp1601/TFT-Companion/releases/latest), open the `.dmg`, and drag **HexForge Companion** to `/Applications`.
2. The app is not notarized by Apple, so remove the quarantine flag once before opening it:
   ```bash
   xattr -cr "/Applications/HexForge Companion.app"
   ```

Either way, allow HexForge in **System Settings → Privacy & Security → Screen Recording**. It needs this to read the game screen and to record matches. Rankings, Team Builder and match history work without it.

See [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md) for Homebrew Cask setup and troubleshooting.

### Use your own Riot API key (optional)

Create `~/Library/Application Support/HexForge/.env`:

```env
RGAPI_KEY=RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
RIOT_REGION=auto
RIOT_PLATFORM=auto
```

Then restart the app. For offline testing without a key, there is a Mock mode; see [docs/API.md](docs/API.md).

### Build from source

You need Xcode Command Line Tools, stable Rust and Node.js 18 or later.

```bash
git clone https://github.com/hungp1601/TFT-Companion.git
cd TFT-Companion

npm install
npm run tauri dev      # Development
npm run tauri build    # Release .app and .dmg in src-tauri/target/release/bundle/
```

## Controls

| Action | Trigger |
|--------|---------|
| Scan augments or armory now | `Option + A` (`⌥A`), while a TFT game is open |
| Record the match | Record button on the left of the overlay bar |
| Replay player | `Space` play/pause, `P` / `N` previous/next round, `←` / `→` 5 s, `J` / `L` 10 s, `<` / `>` speed, `F` full screen |
| Return to Dashboard | Home button on the overlay bar, or the menu bar icon |
| Move the overlay bar | Drag it |
| Switch language | `VI` / `EN` menu at the top right of the Dashboard |

## Privacy and Riot's rules

- Opponent boards and items are never read. The optional lobby overlay shows the 8 players' public ranks and results.
- Augments show a tier only, never win rate or average placement.
- HexForge looks at the game window through standard macOS APIs. It does not read game memory or change game files.
- There is no telemetry. Player lookups go to Riot (through the HexForge proxy) and MetaTFT.
- Your data stays on your Mac. **Settings → Your Data** deletes the profile, matches, rating history, recorded rounds and logs. Videos are deleted from the replay list.

Details, including features still to be cleared with Riot: [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

## How it works

The backend is Rust with Tauri v2, the interface is React 18, and screen reading is Swift with Apple's `Vision` and `ScreenCaptureKit`.

- The overlay is a non-activating `NSPanel`, which is what lets it sit above native fullscreen TFT without taking focus.
- Text is read on your Mac. The scanner checks the screen every 400 ms and skips frames that have not changed. While choices are open, and on rounds about to offer augments, it checks every 180 ms, so cards and rerolls show up quickly.
- Meta data syncs every 30 minutes into a local SQLite database. Icons are cached on disk and served through `hexasset://`.
- The round tracker uses the Live Client API when it answers, and the screen alone when it does not.
- Videos use hardware HEVC, or H.264 on Macs without an HEVC encoder.

```mermaid
flowchart LR
    UI["React 18 + TS\nDashboard & Overlay"] <-->|74 IPC commands & events| Rust["Rust Backend (Tauri v2)"]
    UI -->|hexasset://| Cache["Local PNG cache"]
    Rust --> Watcher["process_watcher.rs\nNSWorkspace + CGWindowList"]
    Rust --> Panel["overlay.rs\nNSPanel FullScreenAuxiliary"]
    Rust --> OCR["augment_scanner.rs\nSwift Vision C FFI"]
    Rust --> Meta["meta_data.rs\nMetaTFT + Data Dragon"]
    Rust --> Riot["api.rs\nMock / Direct / Proxy"]
    Meta --> DB[("SQLite WAL")]
    Riot --> DB
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md), [docs/API.md](docs/API.md), and [docs/RELEASE.md](docs/RELEASE.md) (release notes).

## Data sources

Rankings, ladder and profile data come from public MetaTFT endpoints:

| Data | MetaTFT Endpoint |
|------|------------------|
| Meta Comps | `GET https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100` |
| Meta Items | `GET https://api-hc.metatft.com/tft-stat-api/items?queue=1100` |
| Item Popular Holders | `GET https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={name}&queue=1100` |
| Augment Tiers | `GET https://api-hc.metatft.com/tft-stat-api/augments_tiers` |
| Player Profile & Matches | `GET https://api.metatft.com/public/profile/lookup_by_riotid/{platform}/{gameName}/{tagLine}` |
| Server Cutoffs & Leaderboard | `GET https://api.metatft.com/tft-leaderboard/v2/{platform}?offset=0&limit=100` |

Curated tiers for comps, items and augments come from TFT Academy: `GET https://tftacademy.com/api/tierlist/{comps,items,augments}?set={set}`.

English and Vietnamese names and icons come from Riot Data Dragon.

## Performance

Measured on macOS (`aarch64`). Sizes and build are from v1.5.0; memory, CPU and cache size are from an earlier release and have not been measured again. Details in [BENCHMARKS.md](BENCHMARKS.md).

| Metric | Measured | Method |
|--------|----------|--------|
| macOS installer (`.dmg`) | 11.5 MB | v1.5.0 release asset |
| macOS app bundle (`.app`) | 26 MB | `du -sh` on v1.4.0 (includes bundled SQLite + Swift OCR) |
| Frontend build (`vite build`) | 1.2 s (`994` modules) | `npx vite build` |
| Frontend bundle (`dist/`) | ~260 KB gzip (`912 KB` raw) | `npx vite build` |
| Idle memory (Dashboard open) | 76 MB phys (`136 MB` RSS) | `top -pid` / `ps` on running `.app` |
| Idle CPU (Dashboard open) | 0.9% | `top -l 2 -pid` |
| Local SQLite cache (`storage.db`) | 268 KB | `ls -lh` after meta sync |

CPU use during a match and cold-start time have not been measured.

## Buy Me a Coffee

HexForge is free and has no ads. If it helps you climb, you can buy me a coffee:

- PayPal: [paypal.me/eddypahm](https://paypal.me/eddypahm)
- MoMo / VietQR (Vietnam), `PHAM VIET HUNG`:

<p align="center">
  <img src="docs/images/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" width="240" />
</p>

## License

MIT, see [LICENSE](LICENSE).

---

*HexForge Companion isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.*
