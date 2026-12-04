# HexForge Companion — Release Checklist (macOS)

## 1. Preflight

- [ ] **Version sync**: `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` all match target `<version>`
- [ ] **Frontend typecheck & build**: `npm run build` (`tsc && vite build`) exits `0`
- [ ] **Rust check**: `cd src-tauri && cargo check` exits `0`
- [ ] **Updater signing key** *(for public GitHub Release)*: `TAURI_SIGNING_PRIVATE_KEY` configured and matches `tauri.conf.json` `plugins.updater.pubkey`

## 2. Build (macOS)

- [ ] Run `npm run tauri build`
- [ ] Verify artifacts exist:
  - `src-tauri/target/release/bundle/macos/HexForge Companion.app`
  - `src-tauri/target/release/bundle/dmg/HexForge-Companion_<version>_aarch64.dmg`
  - `src-tauri/target/release/bundle/macos/HexForge Companion.app.tar.gz`
- [ ] Update SHA-256 checksum in `docs/RELEASE.md` (`shasum -a 256 src-tauri/target/release/bundle/dmg/HexForge-Companion_<version>_aarch64.dmg`)

## 3. Manual Verification (macOS)

- [ ] **Dashboard**: Opens cleanly (`1200x800`), Meta Comps / Items / Augments auto-sync from MetaTFT
- [ ] **Language toggle**: `VI / EN` switches cleanly and syncs to Overlay
- [ ] **Overlay launch**: Clicking **Launch Overlay** hides Dashboard, switches to `Accessory`, floats `NSPanel` above desktop and native macOS Fullscreen TFT
- [ ] **Overlay search**: Typing in Comps / Items / Augments search `<input>` works without leaving Fullscreen Space; `Escape` closes drawer and returns focus to TFT
- [ ] **Click-through**: Clicks outside the floating pill/drawer pass through to TFT
- [ ] **Vision OCR**: `Option + A` (`⌥A`) and auto-scan detect Augment / Item Armory cards when Screen Recording is granted
- [ ] **Menu Bar tray**: Show Overlay / Show Dashboard / Quit all work
- [ ] **GDPR wipe**: `request_account_deletion` clears local player/match cache

## 4. Publish

- [ ] Tag release: `git tag v<version> && git push origin v<version>`
- [ ] Upload `HexForge-Companion_<version>_aarch64.dmg` (and updater artifacts if signed) to GitHub Releases
- [ ] Copy release notes & SHA-256 from `docs/RELEASE.md`
