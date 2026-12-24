# HexForge Companion

Ứng dụng hỗ trợ Đấu Trường Chân Lý trên macOS: xếp hạng meta, ghép bài, lịch sử đấu và overlay chạy được trên TFT toàn màn hình. Không cần Overwolf.

[English](README.md) | **Tiếng Việt** · **[Tải cho macOS (.dmg)](https://github.com/hungp1601/TFT-Companion/releases/latest)** · [Tất cả bản phát hành](https://github.com/hungp1601/TFT-Companion/releases) · [Hướng dẫn cài đặt](#cài-đặt-macos)

## Mục lục

- [Trong trận](#trong-trận)
- [Xếp hạng](#xếp-hạng)
- [Ghép bài](#ghép-bài)
- [Lịch sử đấu và video](#lịch-sử-đấu-và-video)
- [Cài đặt (macOS)](#cài-đặt-macos)
- [Phím tắt và điều khiển](#phím-tắt-và-điều-khiển)
- [Quyền riêng tư và quy định của Riot](#quyền-riêng-tư-và-quy-định-của-riot)
- [Cách hoạt động](#cách-hoạt-động)
- [Nguồn dữ liệu](#nguồn-dữ-liệu)
- [Hiệu năng](#hiệu-năng)
- [Mời mình ly cà phê](#mời-mình-ly-cà-phê)
- [Giấy phép](#giấy-phép)

![Xếp hạng đội hình meta với tier, tộc hệ, hạng trung bình và số trận](docs/images/dashboard-comps.vi.jpg)

## Trong trận

Overlay hiện khi bạn đang ở TFT và ẩn khi chuyển sang ứng dụng khác. Bấm ra ngoài các bảng thì cú bấm vẫn vào game.

- **Tier của lõi và lò rèn.** HexForge đọc các lựa chọn trên màn hình, tiếng Việt hoặc tiếng Anh, rồi hiện tier dưới từng ô. Dùng được cho lõi và lò rèn trang bị thường, Tạo Tác, Ánh Sáng. Bấm `⌥A` để quét ngay.
- **Ghim đội hình.** Ghim một đội hình từ bảng xếp hạng, nó sẽ nằm trên overlay qua các lần mở app. Phần hướng dẫn có mốc lên cấp, cách xếp bài, công thức trang bị, tướng cần lên 3 sao và ghi chú của bạn. Mốc lên cấp là mốc thường gặp theo dữ liệu MetaTFT.
- **Đánh dấu shop và nhắc.** Thẻ shop có tướng của đội hình đã ghim sẽ có viền vàng. Overlay cũng nhắc lúc nên lên cấp, và lúc nên roll khi có chuỗi thắng/thua ở 2-6 và 3-6. Tắt được từng mục trong **Cài đặt**.
- **Độ trong của kính.** Chỉnh các bảng từ đặc hẳn tới trong suốt để vẫn thấy bàn đấu phía sau.

![Overlay với đội hình đã ghim và hướng dẫn cấp độ trên bàn đấu](docs/images/overlay-guide.jpg)

![Bảng đội hình của overlay trên bàn đấu](docs/images/overlay-comps.jpg)

![Xếp hạng nằm dưới từng lõi để chọn](docs/images/overlay-augments.jpg)

*Hai ảnh đầu là overlay đặt trên một khung hình từ trận đã ghi. Ảnh xếp hạng lõi chụp từ bản cũ hơn nên thanh phía trên trông khác. Tên người chơi khác được làm mờ trong mọi ảnh.*

## Xếp hạng

Đội hình, trang bị, lõi, tướng và tộc hệ, lấy từ số liệu MetaTFT, hoặc xếp theo tier list của TFT Academy. Ô chọn nguồn trên thanh đầu trang (mặc định MetaTFT) dùng chung cho mọi bảng xếp hạng, overlay và điểm ghép bài. Chọn rank tối thiểu và 1, 3 hoặc 7 ngày gần nhất; đội hình, trang bị, tướng và tộc hệ đều theo lựa chọn đó (không áp dụng cho tier của TFT Academy).

Mở một đội hình để xem bài theo từng cấp, cách xếp, thứ tự ưu tiên trang bị và lõi nên lấy. Trong **Trang bị**, chọn một hoặc hai mảnh để xem ghép được gì.

![Đội hình theo cấp, cách xếp bài, mốc lên cấp, ưu tiên trang bị và lõi phù hợp](docs/images/comp-guide.vi.jpg)

![Xếp hạng tướng với hạng trung bình, Top 4, tỉ lệ thắng, tỉ lệ chơi và trang bị tốt nhất](docs/images/champion-rankings.vi.jpg)

## Ghép bài

Gợi ý đội hình Set 19 theo cấp của bạn, dựa trên tướng đang có, tướng muốn gánh, tướng không muốn chơi và ấn đang cầm. Có bốn chế độ: Mở khóa Smeech, Thứ Hạng Tộc Hệ, Ghép Collab và Flex ấn.

App đọc được đội hình từ màn hình hoặc từ mã Team Planner, và kết quả nào cũng sao chép lại thành mã được. Ghép bài có cả trên overlay. Xem thêm ở [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md).

![Ghép bài ở chế độ Mở khóa Smeech với các đội hình cấp 9 được gợi ý](docs/images/team-builder.vi.jpg)

## Lịch sử đấu và video

HexForge tự tìm tài khoản đang đăng nhập trong Riot Client hoặc client Liên Minh, hoặc bạn tra Riot ID bất kỳ. Lịch sử đấu có bài, trang bị và lõi của cả 8 người, và tự làm mới khi hết trận. Biểu đồ rank cho thấy mỗi ngày bạn lên hay xuống bao nhiêu điểm.

![Biểu đồ rank gom theo ngày kèm điểm thay đổi mỗi ngày](docs/images/rank-graph.vi.jpg)

**Round Tracker.** Trong lúc bạn chơi, HexForge ghi lại từng round: thắng thua, đối thủ, máu, vàng, cấp, số lần roll, lõi và sát thương theo tướng.

![Round Tracker với kết quả, máu và số lần roll của từng round](docs/images/round-tracker.vi.jpg)

**Video trận đấu (macOS).** Bấm nút ghi trên overlay, hoặc bật tự động ghi trong **Cài đặt** (mặc định tắt). Trận đó sẽ có thêm mục **Video** với mốc bắt đầu của từng round, muốn xem lại 4-2 thì bấm thẳng vào 4-2. Mốc nào sai thì sửa tay được.

| Chất lượng | Dung lượng cho 30 phút |
|------------|------------------------|
| Siêu nhẹ, 720p 15 fps (mặc định) | ~110 MB |
| Cân bằng, 720p 24 fps | ~200 MB |
| Cao, 900p 30 fps | ~330 MB |

![Video trận đấu phát trong app, bên cạnh là danh sách round](docs/images/match-replay.vi.jpg)

App có tiếng Việt và tiếng Anh, giao diện sáng và tối.

## Cài đặt (macOS)

Cần macOS 12 trở lên. Bản tải về dành cho Apple Silicon, khoảng 11 MB.

**Qua Terminal** (khuyên dùng, không bị Gatekeeper chặn):

```bash
curl -fsSL https://raw.githubusercontent.com/hungp1601/TFT-Companion/main/install-macos.sh | bash
```

**Qua file `.dmg`:**

1. Tải file `HexForge.Companion_<version>_aarch64.dmg` mới nhất tại [GitHub Releases](https://github.com/hungp1601/TFT-Companion/releases/latest), mở `.dmg` và kéo **HexForge Companion** vào `/Applications`.
2. App chưa được Apple notarize, nên chạy lệnh này một lần trước khi mở:
   ```bash
   xattr -cr "/Applications/HexForge Companion.app"
   ```

Cài cách nào cũng cần cho phép HexForge trong **System Settings → Privacy & Security → Screen Recording** để app đọc được màn hình game và ghi hình trận đấu. Xếp hạng, ghép bài và lịch sử đấu không cần quyền này.

Cài qua Homebrew và xử lý lỗi: xem [docs/INSTALL_MACOS.md](docs/INSTALL_MACOS.md).

### Dùng Riot API key của bạn (tuỳ chọn)

Tạo file `~/Library/Application Support/HexForge/.env`:

```env
RGAPI_KEY=RGAPI-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
RIOT_REGION=auto
RIOT_PLATFORM=auto
```

Rồi mở lại app. Muốn thử offline không cần key thì có Mock mode, xem [docs/API.md](docs/API.md).

### Build từ mã nguồn

Cần Xcode Command Line Tools, Rust bản stable và Node.js 18 trở lên.

```bash
git clone https://github.com/hungp1601/TFT-Companion.git
cd TFT-Companion

npm install
npm run tauri dev      # Chế độ phát triển
npm run tauri build    # Đóng gói .app và .dmg tại src-tauri/target/release/bundle/
```

## Phím tắt và điều khiển

| Thao tác | Cách thực hiện |
|----------|----------------|
| Quét lõi hoặc lò rèn ngay | `Option + A` (`⌥A`), khi đang mở trận TFT |
| Ghi hình trận đấu | Nút ghi ở bên trái thanh overlay |
| Trình phát video | `Space` phát/dừng, `P` / `N` round trước/sau, `←` / `→` 5 giây, `J` / `L` 10 giây, `<` / `>` tốc độ, `F` toàn màn hình |
| Quay lại Dashboard | Nút hình ngôi nhà trên thanh overlay, hoặc biểu tượng trên Menu Bar |
| Di chuyển thanh overlay | Kéo thanh đó |
| Đổi ngôn ngữ | Menu `VI` / `EN` ở góc trên bên phải Dashboard |

## Quyền riêng tư và quy định của Riot

- Không đọc bàn cờ hay trang bị của đối thủ. Overlay lobby (tuỳ chọn) hiển thị rank và thành tích công khai của 8 người chơi.
- Lõi chỉ có tier tham khảo, không có tỉ lệ thắng hay hạng trung bình.
- HexForge xem cửa sổ game qua API chuẩn của macOS, không đọc bộ nhớ và không sửa file game.
- Không có telemetry. Tra cứu người chơi gửi tới Riot (qua proxy HexForge) và MetaTFT.
- Dữ liệu nằm trên máy bạn. **Cài đặt → Dữ liệu của bạn** xoá hồ sơ, trận đấu, lịch sử điểm, các round đã ghi và log. Video xoá riêng trong danh sách video.

Chi tiết, gồm các tính năng còn cần làm rõ với Riot: [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

## Cách hoạt động

Backend viết bằng Rust và Tauri v2, giao diện là React 18, phần đọc màn hình là Swift với `Vision` và `ScreenCaptureKit` của Apple.

- Overlay là một `NSPanel` không kích hoạt, nhờ vậy nằm được trên TFT toàn màn hình mà không giành focus.
- Chữ được đọc ngay trên máy bạn. App xem màn hình mỗi 400 ms và bỏ qua khung hình không đổi. Khi đang mở lựa chọn và ở các vòng sắp có lõi thì mỗi 180 ms, để thẻ và reroll hiện ngay.
- Dữ liệu meta đồng bộ mỗi 30 phút vào SQLite trên máy. Icon được lưu trên ổ đĩa và phục vụ qua `hexasset://`.
- Round Tracker dùng Live Client API khi có phản hồi, không có thì chỉ đọc màn hình.
- Video ghi bằng HEVC phần cứng, hoặc H.264 trên máy không có bộ mã hoá HEVC.

```mermaid
flowchart LR
    UI["React 18 + TS\nDashboard & Overlay"] <-->|74 IPC commands & events| Rust["Rust Backend (Tauri v2)"]
    UI -->|hexasset://| Cache["Cache PNG cục bộ"]
    Rust --> Watcher["process_watcher.rs\nNSWorkspace + CGWindowList"]
    Rust --> Panel["overlay.rs\nNSPanel FullScreenAuxiliary"]
    Rust --> OCR["augment_scanner.rs\nSwift Vision C FFI"]
    Rust --> Meta["meta_data.rs\nMetaTFT + Data Dragon"]
    Rust --> Riot["api.rs\nMock / Direct / Proxy"]
    Meta --> DB[("SQLite WAL")]
    Riot --> DB
```

Chi tiết: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/TEAM_BUILDER_AND_ROUND_TRACKER.md](docs/TEAM_BUILDER_AND_ROUND_TRACKER.md), [docs/API.md](docs/API.md) và [docs/RELEASE.md](docs/RELEASE.md) (ghi chú phát hành).

## Nguồn dữ liệu

Xếp hạng meta, hồ sơ và bảng xếp hạng người chơi lấy từ các endpoint công khai của MetaTFT:

| Dữ liệu | Endpoint MetaTFT |
|---------|------------------|
| Đội hình Meta (Comps) | `GET https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100` |
| Trang bị Meta (Items) | `GET https://api-hc.metatft.com/tft-stat-api/items?queue=1100` |
| Tướng cầm trang bị phổ biến | `GET https://api-hc.metatft.com/tft-stat-api/item_detail?itemName={name}&queue=1100` |
| Xếp hạng Lõi nâng cấp (Tiers) | `GET https://api-hc.metatft.com/tft-stat-api/augments_tiers` |
| Tra cứu Hồ sơ & Lịch sử đấu | `GET https://api.metatft.com/public/profile/lookup_by_riotid/{platform}/{gameName}/{tagLine}` |
| Bảng xếp hạng & mốc LP máy chủ | `GET https://api.metatft.com/tft-leaderboard/v2/{platform}?offset=0&limit=100` |

Tier do người chơi rank cao biên soạn cho đội hình, trang bị và lõi lấy từ TFT Academy: `GET https://tftacademy.com/api/tierlist/{comps,items,augments}?set={set}`.

Tên tiếng Việt, tiếng Anh và icon lấy từ Riot Data Dragon.

## Hiệu năng

Đo trên macOS (`aarch64`). Dung lượng và build lấy từ v1.5.0; RAM, CPU và cache là số đo của bản cũ hơn, chưa đo lại. Xem chi tiết tại [BENCHMARKS.md](BENCHMARKS.md).

| Chỉ số | Kết quả đo | Cách đo |
|--------|------------|---------|
| Bộ cài macOS (`.dmg`) | 11.5 MB | File trên bản phát hành v1.5.0 |
| Gói ứng dụng (`.app`) | 26 MB | `du -sh` trên v1.4.0 (gồm SQLite nhúng + Swift OCR) |
| Build frontend (`vite build`) | 1.2 s (`994` modules) | `npx vite build` |
| Dung lượng frontend (`dist/`) | ~260 KB gzip (`912 KB` gốc) | `npx vite build` |
| RAM khi chờ (mở Dashboard) | 76 MB vật lý (`136 MB` RSS) | `top -pid` / `ps` trên `.app` đang chạy |
| CPU khi chờ (mở Dashboard) | 0.9% | `top -l 2 -pid` |
| SQLite cache (`storage.db`) | 268 KB | `ls -lh` sau khi đồng bộ meta |

Mức dùng CPU trong trận và thời gian khởi động chưa được đo.

## Mời mình ly cà phê

HexForge miễn phí và không có quảng cáo. Nếu app giúp bạn leo rank, bạn có thể mời mình ly cà phê:

- PayPal: [paypal.me/eddypahm](https://paypal.me/eddypahm)
- MoMo / VietQR, `PHAM VIET HUNG`:

<p align="center">
  <img src="docs/images/momo-qr.jpg" alt="MoMo / VietQR - PHAM VIET HUNG" width="240" />
</p>

## Giấy phép

MIT, xem [LICENSE](LICENSE).

---

*HexForge Companion không được Riot Games xác nhận và không phản ánh quan điểm hay ý kiến của Riot Games hoặc bất kỳ ai chính thức tham gia sản xuất hoặc quản lý các tài sản của Riot Games. Riot Games và tất cả các tài sản liên quan là thương hiệu hoặc thương hiệu đã đăng ký của Riot Games, Inc.*
