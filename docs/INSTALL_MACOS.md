# Hướng dẫn cài đặt HexForge Companion trên macOS (không bị chặn Gatekeeper)

Bản `.dmg` phát hành miễn phí từ GitHub Actions được ký dạng **ad-hoc** (chưa Notarize qua tài khoản Apple Developer trả phí). Khi tải `.dmg` trực tiếp qua trình duyệt (Chrome/Safari), macOS tự gắn cờ `com.apple.quarantine` khiến Gatekeeper báo *"HexForge Companion is damaged and can't be opened"* hoặc *"cannot be verified"*.

Dưới đây là **2 cách cài đặt chuẩn** giúp chạy mượt ngay lập tức, kèm cách mở thủ công nếu đã lỡ tải `.dmg` qua trình duyệt.

---

## Cách 1: Cài nhanh 1 dòng qua Terminal (Khuyên dùng)

File tải bằng `curl` trong Terminal không bị trình duyệt gắn cờ quarantine. Script [`install-macos.sh`](../install-macos.sh) tự động tải bản `.dmg` mới nhất từ GitHub Releases, cài vào `/Applications`, gỡ cờ quarantine và mở app ngay.

Mở **Terminal** và chạy:

```bash
curl -fsSL https://raw.githubusercontent.com/hungp1601/TFT-Companion/main/install-macos.sh | bash
```

**Gỡ cài đặt:**
```bash
rm -rf "/Applications/HexForge Companion.app"
```

---

## Cách 2: Cài qua Homebrew Cask

### Dành cho người dùng (sau khi Tap đã được tạo)

```bash
brew tap hungp1601/tap
brew install --cask --no-quarantine hexforge-companion
```

Cập nhật lên bản mới:
```bash
brew upgrade --cask --no-quarantine hexforge-companion
```

### Dành cho Maintainer: Cách tạo repo `hungp1601/homebrew-tap` (chỉ làm 1 lần)

1. Tạo một public repository mới trên GitHub với tên chính xác:
   **`hungp1601/homebrew-tap`**
2. Lấy mã SHA-256 của file `.dmg` bản release hiện tại:
   ```bash
   curl -fsSL https://github.com/hungp1601/TFT-Companion/releases/latest/download/HexForge.Companion_<version>_aarch64.dmg | shasum -a 256
   ```
3. Tạo file `Casks/hexforge-companion.rb` trong repo `hungp1601/homebrew-tap` với nội dung sau (thay `<SHA256_CUA_FILE_DMG>` bằng mã vừa tính ở bước 2):

```ruby
cask "hexforge-companion" do
  arch arm: "aarch64"

  version "<version>"
  sha256 "<SHA256_CUA_FILE_DMG>"

  url "https://github.com/hungp1601/TFT-Companion/releases/download/v#{version}/HexForge.Companion_#{version}_#{arch}.dmg"
  name "HexForge Companion"
  desc "Native macOS companion and fullscreen overlay for Teamfight Tactics"
  homepage "https://github.com/hungp1601/TFT-Companion"

  depends_on macos: ">= :monterey"
  depends_on arch: :arm64

  app "HexForge Companion.app"

  postflight do
    system_command "/usr/bin/xattr",
                   args: ["-cr", "#{appdir}/HexForge Companion.app"],
                   sudo: false
  end

  zap trash: [
    "~/Library/Application Support/HexForge",
    "~/Library/Caches/com.hexforge.companion",
  ]
end
```

4. Push file lên nhánh `main` của `hungp1601/homebrew-tap`. Từ đó bất kỳ ai trên macOS đều có thể cài bằng 1 lệnh `brew install --cask --no-quarantine hungp1601/tap/hexforge-companion`.

---

## Cách 3: Đã tải `.dmg` thủ công từ trình duyệt

Nếu bạn đã tải file `.dmg` từ [GitHub Releases (Latest)](https://github.com/hungp1601/TFT-Companion/releases/latest) bằng Chrome/Safari và kéo vào `/Applications`, chỉ cần chạy 1 lệnh sau trong **Terminal** để gỡ cờ quarantine trước khi mở:

```bash
xattr -cr "/Applications/HexForge Companion.app"
open -a "/Applications/HexForge Companion.app"
```

---

## Cấp quyền Screen Recording (cho tính năng Quét Lõi OCR)

Ở lần mở đầu tiên, để tính năng **Quét Lõi nâng cấp & Lò rèn Trang bị** hoạt động trong game TFT:
1. Vào **System Settings → Privacy & Security → Screen & System Audio Recording**.
2. Bật quyền cho **HexForge Companion**.
3. Khởi động lại app.
