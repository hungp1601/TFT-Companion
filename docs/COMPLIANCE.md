# HexForge Companion — Riot Games Compliance Notes

Describes what the app does as of v1.5.4 (December 2026), next to the Riot policy area each feature touches. Update it together with the feature.

It is **not** a statement that Riot has approved the app. Section 1 lists the features that need a decision before this document goes into a Production API key application.

---

## 1. Open points to settle before a key application

Check each against the current [Riot policies](https://developer.riotgames.com/policies.html) and, where unclear, ask Riot.

| Feature | What it does | Why it needs a decision |
|---|---|---|
| Lobby overlay (`LobbyOverlayPanel.tsx`, `get_lobby_players`) | During a match, lists the 8 players with current rank, average placement, win and top 4 rates, and last season's rank | Shows information about live opponents (scouting) |
| Shop highlights (`ShopMarkers.tsx`) | Outlines shop cards that hold a champion of the comp the user pinned | Reacts to the live shop, so it may count as directing a purchase |
| Comp guide tips (`guideUtils.ts`) | With a pinned comp, reminds the user to level or roll, from the stage, level, HP and streak read on screen | Advice based on live match state |
| Augment choice overlay (`AugmentTierOverlay.tsx`) | Shows a qualitative S to D tier and a playstyle label for each offered augment | Advice on a live choice, though without statistics |
| Armory choice overlay (same component) | Shows the average placement of each offered item | Statistics on a live choice |
| Round tracker (`round_tracker/`) | Records opponent name, lobby HP, gold, level and augment picks of each round, from the screen | Collects opponent data during the match, stored locally |

Turning off: shop highlights and stage tips have switches in **Guide → Levels**, and the augment scanner has one in **Settings**. The lobby overlay appears only when the user opens it. The round tracker has no switch.

---

## 2. Augment and legend statistics

- No augment win rate, pick rate or average placement is computed or displayed. Augments carry qualitative tiers only (curated starter list, user import, MetaTFT's or TFT Academy's published tier lists).
- `get_player_stats` aggregates placements only.
- Item, unit, trait and comp statistics are shown. They come from MetaTFT's public data.

---

## 3. Live match data

- Opponents' boards, benches and items are not read or displayed. Lobby HP and opponent names are (see section 1).
- `get_active_game_status` calls TFT-SPECTATOR-V5 for the linked player and passes only `in_game`, `game_id` and `game_start_time` to the UI.
- Leaderboards show the public Challenger, Grandmaster, Master and rated ladder standings.
- The app never sends input to the game.

---

## 4. Access to the game and client

- **Windows and processes**: standard OS calls only (`CGWindowList` and `NSWorkspace` on macOS, window enumeration on Windows). No memory reading, no injection, no change to game files.
- **Screen**: ScreenCaptureKit captures of the game window, read on the device with Apple Vision. Needs the user's Screen Recording permission. Match recording is off by default.
- **Local files and APIs, read only**: `TFT.log`, the League and Riot Client lockfiles, the local League Client API (LCU), and the Live Client Data API on port 2999. They provide the signed-in Riot ID, the match state and the lobby's player list.

---

## 5. Data and privacy

**Stored on the user's computer only**: SQLite database (players, matches, rating history, recorded rounds with lobby names), log files, cached game assets, and replay videos. There is no analytics and no HexForge account or cloud storage.

**Sent over the network**

| To | What |
|---|---|
| HexForge Worker, which forwards to the Riot API | Riot IDs, PUUIDs and match IDs being looked up |
| MetaTFT | Riot IDs of looked-up players, and of **all lobby players** when the lobby overlay is open. Statistics requests carry no player data |
| TFT Academy | Tier list requests, with no player data |
| Data Dragon, CommunityDragon | Asset requests |
| GitHub | Update checks |

Some requests are automatic: statistics sync every 30 minutes, game status every 30 seconds while a player is linked, rank lookup at game start, and update checks.

**Deletion**: **Settings → Your Data → Delete Data** (`request_account_deletion`) removes the linked player's profile, matches, rating history, recorded rounds and followed profile, and empties the log files. Replay videos stay in the user's Movies folder and can be deleted from the replay list.

---

## 6. API key handling

| Mode | Key |
|---|---|
| Mock | None |
| Direct (development) | Read from `.env`, never compiled in. Redacted from logs |
| Proxy (default in releases) | Held as a secret by the Cloudflare Worker, never in the app |

The Worker accepts only the endpoints the app uses and limits requests per client IP. The app waits out Riot's `Retry-After` on HTTP 429.

---

## 7. Branding

- The name contains neither "Riot" nor "TFT". `LegalFooter.tsx` shows Riot's disclaimer.

---

## 8. Application checklist

- [ ] Every point in section 1 decided, with the app and this document matching
- [ ] Screenshots of all screens, including the in-game overlays
- [ ] Privacy policy matching section 5
- [ ] Terms of service
- [ ] `riot.txt` at the domain root
