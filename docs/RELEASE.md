# Release Notes & Distribution — v0.6.1 (macOS)

## Download & Checksum

| File | Architecture | Size | SHA-256 |
|------|--------------|------|---------|
| [`HexForge-Companion_0.6.1_aarch64.dmg`](https://github.com/hungp1601/TFT-Companion/releases/latest/download/HexForge-Companion_0.6.1_aarch64.dmg) | Apple Silicon (`aarch64`) | `9.7 MB` | `bd0e5daf8908a944dac97cdda0c71e427a2516f835d10d36a724801b39605a8c` |

Verify locally:

```bash
shasum -a 256 HexForge-Companion_0.6.1_aarch64.dmg
```

---

## What's in v0.6.1 (EN)

- **macOS Fullscreen Space overlay (`NSPanel`)**: Converts the overlay window to a `HexForgeOverlayPanel` (`NSPanel` subclass with `NonactivatingPanel`, `FullScreenAuxiliary`, `CanJoinAllSpaces`, `NSScreenSaverWindowLevel`, and `ActivationPolicy::Accessory`) so it floats over native fullscreen TFT (`TFTClient-Mac-Shipping`) without leaving the Space.
- **Overlay search input focus fix**: `HexForgeOverlayPanel` overrides `canBecomeKeyWindow -> YES` and `canBecomeMainWindow -> NO`, enabling keyboard typing inside overlay Comps/Items/Augments search fields while keeping the overlay non-activating.
- **In-process Apple Vision OCR (`AugmentScannerLib.swift`)**: Statically linked via C FFI (`ScreenCaptureKit` + `Vision`). Supports English and Vietnamese Augment selections and Artifact/Radiant Item Armories, with adaptive `1200 ms / 600 ms` polling, header-hash frame skipping, and `Option + A` (`⌥A`) on-demand scan.
- **MetaTFT API + local cache**: Auto lazy-syncs MetaTFT comps, items, item holders, augment tiers, Riot ID profiles, and regional leaderboards every 30 minutes into SQLite (WAL mode) + `RwLock` snapshot cache, with local icon caching via `hexasset://`.
- **Bilingual UI (VI / EN)**: Synced live across Dashboard and Overlay windows.

---

## Ghi chú phát hành v0.6.1 (VI)

- **Overlay nổi trên macOS Fullscreen Space (`NSPanel`)**: Chuyển cửa sổ overlay sang `HexForgeOverlayPanel` (subclass của `NSPanel` với `NonactivatingPanel`, `FullScreenAuxiliary`, `CanJoinAllSpaces`, `NSScreenSaverWindowLevel` và `ActivationPolicy::Accessory`) để nổi trực tiếp trên TFT Fullscreen (`TFTClient-Mac-Shipping`) mà không văng Space.
- **Sửa lỗi nhập tìm kiếm trong Overlay**: `HexForgeOverlayPanel` override `canBecomeKeyWindow -> YES` và `canBecomeMainWindow -> NO`, giúp gõ trực tiếp vào ô tìm kiếm Đội hình / Trang bị / Lõi nâng cấp ngay trên overlay mà không cướp main window focus.
- **Apple Vision OCR chạy trong tiến trình (`AugmentScannerLib.swift`)**: Link tĩnh qua C FFI (`ScreenCaptureKit` + `Vision`), nhận diện Lõi nâng cấp & Lò rèn Trang bị song ngữ Anh – Việt, chu kỳ thích ứng `1200 ms / 600 ms`, bỏ qua khung hình không đổi bằng header hash, phím tắt quét tức thì `Option + A` (`⌥A`).
- **MetaTFT API + cache cục bộ**: Tự động đồng bộ MetaTFT (đội hình, trang bị, tướng cầm đồ, tier lõi, tra cứu Riot ID, bảng xếp hạng máy chủ) mỗi 30 phút vào SQLite (WAL mode) + `RwLock`, cache icon qua giao thức `hexasset://`.
- **Giao diện song ngữ (VI / EN)**: Đồng bộ tức thì giữa Dashboard và Overlay.

---

## Building a Signed macOS Release

```bash
# 1. Optional: export updater signing key (for latest.json / .app.tar.gz.sig)
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/hexforge.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="<password>"

# 2. Build frontend + Rust release + macOS .app and .dmg
npm install
npm run tauri build

# Output artifacts:
#   src-tauri/target/release/bundle/macos/HexForge Companion.app
#   src-tauri/target/release/bundle/dmg/HexForge-Companion_0.6.1_aarch64.dmg
#   src-tauri/target/release/bundle/macos/HexForge Companion.app.tar.gz
```

## First-Run macOS Notes

- **Gatekeeper (unsigned local builds)**: If macOS blocks an ad-hoc build on another Mac, right-click `HexForge Companion.app` → **Open**, or run `xattr -cr "/Applications/HexForge Companion.app"`.
- **Screen Recording permission**: Required only for on-device Augment/Armory OCR (**System Settings → Privacy & Security → Screen & System Audio Recording → HexForge Companion**). Quit and reopen the app once after granting.
