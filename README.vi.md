# HexForge Companion

Ứng dụng đồng hành và overlay toàn màn hình native cho Đấu Trường Chân Lý (TFT) trên macOS, viết bằng Rust, Tauri v2, Swift (`Vision` + `ScreenCaptureKit`) và React 18.

[English](README.md) | **Tiếng Việt** · **[Tải bản macOS mới nhất (.dmg)](https://github.com/hungp1601/TFT-Companion/releases/latest)** · [Tất cả bản phát hành](https://github.com/hungp1601/TFT-Companion/releases/latest) · [Hướng dẫn cài đặt](#cài-đặt-macos)

---

## Tổng quan

Phần lớn công cụ hỗ trợ TFT phụ thuộc vào Overwolf và không chạy native trên macOS. HexForge Companion là ứng dụng độc lập cho Mac với hai cửa sổ:

1. **Dashboard** (`1200x800`) — Đội hình meta, trang bị, lõi nâng cấp, hồ sơ/lịch sử đấu và cài đặt.
2. **In-game overlay** — Cửa sổ `NSPanel` trong suốt, xuyên chuột, nổi trực tiếp trên TFT chế độ Fullscreen (`TFTClient-Mac-Shipping`) mà không chiếm focus.

### Tính năng chính

- **Overlay nổi trên macOS Fullscreen Space**: Chuyển `NSWindow` của overlay thành `NSPanel` không kích hoạt (`FullScreenAuxiliary`, `CanJoinAllSpaces`, `NSScreenSaverWindowLevel`, `ActivationPolicy::Accessory`) để hiển thị ổn định trên màn hình game toàn màn hình.
- **Xuyên chuột có chọn lọc**: Click ngoài khu vực panel đi thẳng xuống game. Khi mở ô tìm kiếm trong drawer overlay, app tạm bật nhập liệu bàn phím rồi trả focus về TFT ngay khi đóng.
- **Quét Lõi nâng cấp & Lò rèn Trang bị 5 ô bằng Apple Vision OCR**: `AugmentScannerLib.swift` được link tĩnh qua C FFI (không tạo tiến trình con). Dùng `ScreenCaptureKit` và Apple `Vision` để nhận diện màn hình chọn Lõi và Lò rèn Trang bị thường / Tạo Tác / Ánh Sáng (4–5 ô) bằng cả Tiếng Việt và Tiếng Anh.
  - Chu kỳ quét `400 ms` khi chơi bình thường kèm bỏ qua khung hình không đổi (`skipped_unchanged`), rút xuống `180 ms` khi đang mở thẻ chọn để cập nhật nhanh lúc reroll.
  - Phím tắt toàn cục `Option + A` (`⌥A`) để quét ngay lập tức.
- **Ghim đội hình** từ Xếp hạng → Đội hình hoặc bảng Đội hình trong trận. Đội hình đã ghim nằm đầu danh sách khi khớp bộ lọc. Lớp phủ hiển thị tướng và trang bị qua các phiên. Kéo thanh tiêu đề để di chuyển, bấm × để bỏ ghim hoặc ghim đội hình khác để thay thế.
- **Hướng dẫn đội hình** — Mở **Hướng dẫn** để theo dõi cấp hiện tại hoặc xem trước cấp khác, xem cách xếp bài và ghép trang bị, đánh dấu tướng cần lên 3 sao và lưu ghi chú trên máy. Bạn có thể thu gọn mà không cần bỏ ghim. Các mốc lên cấp dựa trên dữ liệu MetaTFT.
- **Gợi ý trong trận** — Khi đã cấp quyền ghi màn hình, viền xanh đánh dấu tướng trong đội hình xuất hiện ở cửa hàng. Biểu tượng ghim trên lõi và trang bị cho biết tộc hệ hoặc tướng phù hợp. Tắt gợi ý theo vòng và cửa hàng trong **Hướng dẫn → Cấp độ**.
- **Công thức trang bị** — Chọn một hoặc hai thành phần trong **Trang bị** để lọc. Chọn cùng một thành phần hai lần để tìm công thức ghép đôi. Dùng nút đặt lại để xoá bộ lọc.
- **Tự động ghi hình trận đấu gọn nhẹ (macOS)**: Tự nhận biết đầu/hết trận (`TFTClient-Mac-Shipping`, bỏ qua sảnh chờ) và ghi MP4 H.264 phần cứng vào `~/Movies/HexForge Replays/` (mặc định **Siêu nhẹ 720p 10fps ~150 MB / 30 phút**, tuỳ chỉnh trong Cài đặt).
- **Cache dữ liệu meta & icon cục bộ**: Tự động đồng bộ MetaTFT (Comps, Items, Augment Tiers) và Data Dragon (EN + VI) vào SQLite (WAL mode) mỗi 30 phút, kết hợp snapshot `RwLock` trên RAM. Icon được lưu cục bộ qua giao thức `hexasset://`.
- **Team Builder tương tác & Chụp bàn cờ trực tiếp**: Xếp đội hình Set 19 trên bàn cờ lục giác ngay tại Dashboard hoặc Overlay với tính mốc Tộc/Hệ, gắn đồ, nâng sao, nhập/xuất mã đội hình (`02...TFTSet19`) và chụp nhanh đội hình đang giao tranh. Xem thêm [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md).
- **Theo dõi từng Round tự động (Round Tracker)**: Tự động ghi lại vòng đấu, Thắng/Thua/Quái, đối thủ, máu, vàng, cấp, XP, số lần roll và máu cả sảnh vào SQLite (tự fallback sang OCR-only nếu Live Client API không phản hồi) và tự ghép vào Lịch sử đấu.
- **Bảng điểm 8 người chơi & Biểu đồ tiến trình Rank**: Xem chi tiết đội hình, tộc/hệ, lõi, trang bị của cả 8 người chơi trong mỗi trận kèm nút sao chép mã đội hình, cùng biểu đồ biến động LP (`RankGraph`) ở tab Hồ sơ.
- **Song ngữ (VI / EN) & Giao diện Sáng/Tối đồng bộ**: Chuyển nhanh Tiếng Việt / Tiếng Anh và chế độ System / Light / Dark, tự đồng bộ giữa Dashboard và Overlay.
- **Tự động nhận diện Client & định tuyến Riot API toàn cầu (Global)**:
  - Tự động lấy tài khoản đang đăng nhập từ lockfile của **Riot Client** hoặc **LoL/TFT Client (LCU)** khi mở app (hoặc qua nút **Detect** trong tab Hồ sơ).
  - Định tuyến toàn cầu qua `americas`, `europe`, `asia` và `sea` (tuỳ chọn server **`Auto`** tự nhận diện đúng máy chủ của người chơi).
  - Tự động làm mới lịch sử đấu ngay khi kết thúc trận (`spectator-tft-v5`), hỗ trợ bảng xếp hạng Thách Đấu, Đại Cao Thủ, Cao Thủ và **Xúc Xắc Siêu Tốc (Hyper Roll)** (`tft-league-v1`).
- **Mock mode & quyền riêng tư**: Dùng thử được ngay không cần Riot API key. Không gửi telemetry; hỗ trợ xoá toàn bộ dữ liệu cục bộ bằng 1 click (`request_account_deletion`).

---

## Hiệu năng đo thực tế (Apple Silicon)

Đo trực tiếp trên macOS (`aarch64`). Xem chi tiết tại [BENCHMARKS.md](BENCHMARKS.md).

| Chỉ số | Kết quả đo | Cách đo |
|--------|------------|---------|
| Bộ cài macOS (`.dmg`) | **9.7 MB** | `ls -lh` bản release |
| Gói ứng dụng (`.app`) | **24 MB** (binary `23 MB`) | `du -sh` (gồm SQLite nhúng + Swift OCR) |
| Build frontend (`vite build`) | **368 ms** (`62` modules) | `npx vite build` |
| Dung lượng frontend (`dist/`) | **76.6 KB gzip** (`260.5 KB` gốc) | `npx vite build` |
| RAM khi chờ (mở Dashboard) | **76 MB** vật lý (`136 MB` RSS) | `top -pid` / `ps` trên `.app` đang chạy |
| CPU khi chờ (mở Dashboard) | **0.9%** | `top -l 2 -pid` |
| SQLite cache (`storage.db`) | **268 KB** | `ls -lh` sau khi đồng bộ meta |

*Mức tiêu thụ CPU của OCR khi đang trong trận TFT thực tế và thời gian cold-start chưa được profile định lượng.*

---

## Ảnh chụp màn hình

### Dashboard — Đội hình Meta
![HexForge Companion — Màn hình Đội hình Meta](docs/images/dashboard-comps.jpg)

### Overlay trong game — Thanh pill nổi & Bảng đội hình
![HexForge Companion — Overlay Đội hình Meta](docs/images/overlay-comps.jpg)

### Overlay trong game — Quét Lõi nâng cấp tự động (Vision OCR)
![HexForge Companion — Overlay Xếp hạng Lõi nâng cấp](docs/images/overlay-augments.jpg)

---

## Nguồn dữ liệu (MetaTFT API)

Dữ liệu đội hình meta, trang bị, lõi nâng cấp, hồ sơ và bảng xếp hạng được lấy trực tiếp từ các endpoint công khai của **MetaTFT** và cache cục bộ vào SQLite (WAL mode), tự động đồng bộ nền mỗi 30 phút:

| Dữ liệu | Endpoint MetaTFT |
|---------|------------------|
| **Đội hình Meta (Comps)** | `GET https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100` |
| **Trang bị Meta (Items)** | `GET https://api-hc.metatft.com/tft-stat-api/items?queue=1100` |
| **Tướng cầm trang bị phổ biến** | `GET https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={name}&queue=1100` |
| **Xếp hạng Lõi nâng cấp (Tiers)** | `GET https://api-hc.metatft.com/tft-stat-api/augments_tiers` |
| **Tra cứu Hồ sơ & Lịch sử đấu** | `GET https://api.metatft.com/public/profile/lookup_by_riotid/{platform}/{gameName}/{tagLine}` |
| **Bảng xếp hạng & mốc LP máy chủ** | `GET https://api.metatft.com/tft-leaderboard/v2/{platform}?offset=0&limit=100` |

Tên tiếng Việt/Anh và icon tướng/trang bị/lõi lấy từ **Riot Data Dragon** (`ddragon.leagueoflegends.com`) và cache xuống ổ đĩa qua giao thức `hexasset://`. Tuỳ chọn kết nối thêm Riot Official API (`RGAPI_KEY`) nếu muốn gọi trực tiếp.

---

## Cài đặt (macOS)

### Tải về

| Nền tảng | File | Dung lượng | Liên kết |
|----------|------|------------|----------|
| macOS (Apple Silicon `aarch64`) | `HexForge.Companion_<version>_aarch64.dmg` | `~10 MB` | [Tải bản mới nhất](https://github.com/hungp1601/TFT-Companion/releases/latest) |

### Cài từ bản phát hành

**Cách 1 — Cài nhanh 1 dòng qua Terminal (khuyên dùng, không bị chặn Gatekeeper):**

```bash
curl -fsSL https://raw.githubusercontent.com/hungp1601/TFT-Companion/main/install-macos.sh | bash
```

**Cách 2 — Tải `.dmg` thủ công từ trình duyệt:**

1. Tải file `HexForge.Companion_<version>_aarch64.dmg` mới nhất tại [GitHub Releases](https://github.com/hungp1601/TFT-Companion/releases/latest), mở `.dmg` và kéo **HexForge Companion** vào `/Applications`.
2. Do bản mã nguồn mở chưa Notarize với Apple, chạy lệnh sau 1 lần để gỡ cờ quarantine của trình duyệt trước khi mở:
   ```bash
   xattr -cr "/Applications/HexForge Companion.app"
   ```
3. Mở app và cấp quyền **Screen Recording** trong **System Settings → Privacy & Security → Screen Recording** cho tính năng Quét Lõi / Lò rèn OCR.

Xem thêm hướng dẫn cài qua **Homebrew Cask** tại [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md).

### Dùng Riot API trực tiếp (tuỳ chọn)

Tạo file `~/Library/Application Support/HexForge/.env`:

```env
RGAPI_KEY=RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
RIOT_REGION=auto
RIOT_PLATFORM=auto
```

Khởi động lại app để tự chuyển từ Mock mode sang Direct mode.

### Build từ mã nguồn

Yêu cầu macOS 12+, Xcode Command Line Tools (Swift), Rust (stable) và Node.js 18+.

```bash
git clone https://github.com/hungp1601/TFT-Companion.git
cd TFT-Companion

npm install
npm run tauri dev      # Chế độ phát triển
npm run tauri build    # Đóng gói .app và .dmg tại src-tauri/target/release/bundle/
```

---

## Phím tắt & điều khiển

| Thao tác | Cách thực hiện |
|----------|----------------|
| Quét Lõi / Lò rèn ngay | `Option + A` (`⌥A`) |
| Overlay trong trận | Để HexForge chạy. Overlay tự hiện khi bạn vào TFT, ẩn khi chuyển sang ứng dụng khác và hiện lại khi quay về. Dashboard tự mở lại khi kết thúc trận. |
| Quay lại Dashboard | Nút **Dashboard** trên thanh pill hoặc menu trên Menu Bar |
| Di chuyển thanh pill | Kéo thả thanh pill nổi trên màn hình |
| Đổi ngôn ngữ | Nút `VI / EN` trên góc phải Dashboard |

---

## Kiến trúc

```mermaid
flowchart LR
    UI["React 18 + TS\nDashboard & Overlay"] <-->|32 IPC commands & events| Rust["Rust Backend (Tauri v2)"]
    UI -->|hexasset://| Cache["Cache PNG cục bộ"]
    Rust --> Watcher["process_watcher.rs\nNSWorkspace + CGWindowList"]
    Rust --> Panel["overlay.rs\nNSPanel FullScreenAuxiliary"]
    Rust --> OCR["augment_scanner.rs\nSwift Vision C FFI"]
    Rust --> Meta["meta_data.rs\nMetaTFT + Data Dragon"]
    Rust --> Riot["api.rs\nMock / Direct / Proxy"]
    Meta --> DB[("SQLite WAL")]
    Riot --> DB
```

Xem chi tiết tại [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md), [docs/API.md](docs/API.md) và [docs/RELEASE.md](docs/RELEASE.md) (ghi chú phát hành & SHA-256).

---

## Tuân thủ chính sách Riot Games

- Không đọc bàn cờ hay trang bị của đối thủ. Overlay lobby (tuỳ chọn) hiển thị rank và thành tích công khai của 8 người chơi.
- Lõi chỉ có tier tham khảo, không có tỉ lệ thắng hay hạng trung bình.
- Chỉ đọc trạng thái cửa sổ qua API chuẩn của macOS (`NSWorkspace`, `CGWindowList`, `ScreenCaptureKit`), không đọc bộ nhớ hay sửa file game.
- Dữ liệu lưu cục bộ trong SQLite, xoá tại **Cài đặt → Dữ liệu của bạn**. Tra cứu người chơi gửi tới Riot (qua proxy HexForge) và MetaTFT.

Chi tiết, gồm các tính năng còn cần làm rõ với Riot: [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

---

## Yêu cầu hệ thống

- **macOS 12.0+** (khuyến nghị Apple Silicon; hỗ trợ Intel 64-bit)
- **Quyền Screen Recording** (chỉ cần khi bật OCR trên máy)

## Mời mình ly cà phê (Buy Me a Coffee)

HexForge Companion hoàn toàn miễn phí, mã nguồn mở, không quảng cáo và không telemetry. Nếu app giúp ích cho bạn leo rank, bạn có thể ủng hộ mình 1 ly cà phê qua:

- **PayPal (Quốc tế):** [paypal.me/eddypahm](https://paypal.me/eddypahm)
- **MoMo / VietQR (Việt Nam — `PHAM VIET HUNG`):**

<p align="center">
  <img src="docs/images/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" width="240" />
</p>

## Giấy phép

MIT — xem [LICENSE](LICENSE).

---

*HexForge Companion không được Riot Games xác nhận và không phản ánh quan điểm hay ý kiến của Riot Games hoặc bất kỳ ai chính thức tham gia sản xuất hoặc quản lý các tài sản của Riot Games. Riot Games và tất cả các tài sản liên quan là thương hiệu hoặc thương hiệu đã đăng ký của Riot Games, Inc.*
