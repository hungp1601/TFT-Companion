# Hướng dẫn tối ưu TFT Unreal Engine trên macOS (`optimize-tft.sh`)

Script `optimize-tft.sh` giúp tự động tinh chỉnh file cấu hình đồ họa Unreal Engine của **Teamfight Tactics (TFT)** trên macOS nhằm giảm tụt FPS, giảm nóng máy và hạn chế khựng/delay khi roll.

> **Lưu ý an toàn:** Script **chỉ chỉnh file cấu hình người dùng** trong `~/Library/Application Support/Epic/TFT/Saved/Config/MacClient/`, không can thiệp vào file cài đặt `.app`, file `.pak` hay bộ nhớ của game. Bản gốc luôn được backup thành `.bak` trước khi sửa.

---

## 1. Chuẩn bị trên máy mới

1. Mở TFT ít nhất **1 lần** trên máy đó để game tự tạo sẵn file `GameUserSettings.ini`.
2. **Đóng hoàn toàn TFT và Riot Client** trước khi chạy script (để game không ghi đè lại file).
3. Copy `optimize-tft.sh` sang máy và cấp quyền chạy:

```bash
chmod +x optimize-tft.sh
```

---

## 2. Cách sử dụng

```bash
# 1. Xem trước thay đổi (không sửa file thật)
./optimize-tft.sh --dry-run

# 2. Mức cân bằng (khuyên dùng: 1920x1080, scale 50%, 60 FPS)
./optimize-tft.sh

# 3. Mức ưu tiên FPS tối đa (1280x720, scale 40%, 60 FPS)
./optimize-tft.sh --preset max-fps

# 4. Kèm tối ưu thêm trong Engine.ini (tuỳ chọn)
./optimize-tft.sh --engine

# 5. Kết hợp nhiều tuỳ chọn (vd: nhẹ nhất + 60 FPS + Engine.ini)
./optimize-tft.sh --preset max-fps --fps 60 --engine

# 6. Khôi phục nguyên bản gốc từ file .bak
./optimize-tft.sh --restore
```

### Danh sách tham số

| Tham số | Mặc định | Mô tả |
| :--- | :--- | :--- |
| `--preset balanced` | Mặc định | Độ phân giải `1920×1080`, `RenderResolutionScale=50%`, giữ chữ rõ nét |
| `--preset max-fps` | — | Độ phân giải `1280×720`, `RenderResolutionScale=40%`, ưu tiên nhẹ nhất |
| `--fps <số>` | `60` | Giới hạn FPS tối đa (vd: `--fps 30`, `--fps 60`, `--fps 120`) |
| `--engine` | Tắt | Thêm block `[SystemSettings]` vào `Engine.ini` để tắt thêm hiệu ứng UE |
| `--dry-run` | Tắt | Chỉ in diff thay đổi ra màn hình, không ghi đè file |
| `--restore` | Tắt | Khôi phục lại file gốc từ `.bak` |

---

## 3. Script chỉnh những gì?

### File `GameUserSettings.ini` (luôn áp dụng)
Đường dẫn: `~/Library/Application Support/Epic/TFT/Saved/Config/MacClient/GameUserSettings.ini`

- `bUseVSync=False` — tắt VSync để giảm input lag và tránh tụt thẳng từ 60 xuống 30 FPS trên màn hình Borderless.
- `bPerformanceMode=True`, `AutomaticGraphicsMode=0` — bật chế độ hiệu năng của TFT và tránh game tự đẩy cấu hình lên lại.
- `bDynamicShadowsEnabled=False`, `QualitySettingPreset=0` — tắt đổ bóng động, đưa preset về thấp nhất.
- `ResolutionSizeX` / `ResolutionSizeY` — hạ độ phân giải xuất hình (giảm tải GPU Metal so với màn Retina/2K).
- `sg.ResolutionQuality` & `RenderResolutionScale` — hạ tỷ lệ render 3D (`50%` hoặc `40%`).
- Toàn bộ `sg.*Quality=0` — hạ ViewDistance, AntiAliasing, Shadow, GlobalIllumination, Reflection, PostProcess, Texture, Effects, Foliage, Shading, Landscape về `0`.
- `FrameRateLimit` — khóa FPS ổn định để tránh nóng máy/bóp xung (thermal throttle).
- **Giữ nguyên** toàn bộ cài đặt âm thanh, chat, tài khoản, `UIScale` và các mục khác.

### File `Engine.ini` (chỉ khi truyền `--engine`)
Đường dẫn: `~/Library/Application Support/Epic/TFT/Saved/Config/MacClient/Engine.ini`

Thêm block `; BEGIN TFT-OPT` … `; END TFT-OPT` với `[SystemSettings]`:
- Tắt `r.VSync`, `r.BloomQuality`, `r.MotionBlurQuality`, `r.DepthOfFieldQuality`, `r.AmbientOcclusionLevels`, `r.ShadowQuality`, `r.Fog`, `r.LensFlareQuality`.
- Nếu bản Shipping của Riot khóa CVar nào, game sẽ tự bỏ qua dòng đó một cách an toàn.

---

## 4. Backup & Khôi phục

- Lần chạy đầu tiên, script tự tạo `GameUserSettings.ini.bak` (và `Engine.ini.bak` nếu dùng `--engine`). Các lần chạy sau **không ghi đè** file `.bak` này để luôn giữ bản gốc ban đầu.
- Để quay lại như cũ:
  ```bash
  ./optimize-tft.sh --restore
  ```
- Nếu muốn reset hoàn toàn về mặc định của Riot: đóng game và xóa `GameUserSettings.ini` + `Engine.ini`, lần mở tiếp theo game sẽ tự tạo lại mới.

---

## 5. Mẹo bổ sung để đỡ lag hơn nữa

- **Restart TFT sau mỗi 2–3 trận:** Bản Unreal Engine hiện dễ tích tụ RAM/cache hiệu ứng theo thời gian, khởi động lại game giúp mượt lại ngay.
- **Bật Low Spec Mode & Close Client During Game** trong cài đặt Riot/LoL Client.
- **Đóng app ngốn GPU/RAM nền** (Chrome nhiều tab, Discord Hardware Acceleration, app quay màn hình) và kê máy thoáng để tránh Mac bị thermal throttle.
- **Dùng phím tắt (`D` roll, `F` mua XP)** nếu thấy click chuột vào shop hơi khựng.
