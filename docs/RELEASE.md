# Release Notes & Distribution (macOS)

## Download & Checksum

| File | Architecture | Link |
|------|--------------|------|
| `HexForge.Companion_<version>_aarch64.dmg` | Apple Silicon (`aarch64`) | [Latest GitHub Release](https://github.com/hungp1601/TFT-Companion/releases/latest) |

Verify locally:

```bash
shasum -a 256 HexForge.Companion_<version>_aarch64.dmg
```

---

## What's New in v1.6.2 (Latest)

- **Videos open in the right match**:
  - A video played on another of your accounts now opens in that account's history, even while you follow a different one.
  - If you leave a match before it ends, the app keeps checking for it for up to 30 minutes, so its video shows up in the match by itself.

### Ghi chú phát hành v1.6.2 (VI)

- **Video được gắn vào đúng trận**:
  - Video chơi bằng tài khoản khác của bạn giờ mở đúng lịch sử của tài khoản đó, kể cả khi bạn đang theo dõi tài khoản khác.
  - Nếu bạn rời trận trước khi trận kết thúc, app tiếp tục kiểm tra trong tối đa 30 phút, nên video sẽ tự hiện trong trận.

---

## What's New in v1.6.1

- **Faster reading on macOS**: the board and the augment or item cards no longer wait for each other to be read. Thanks to lee-ji-hoon for this.
- **Steadier item and shop reading**: item choices are shown correctly for longer, and fewer champion names go missing in the shop.
- **Switch for update checks**: in Settings → App Updates, choose whether the app looks for a new version when it opens. It is on by default, and the button to check yourself always works.

### Ghi chú phát hành v1.6.1 (VI)

- **Đọc màn hình nhanh hơn trên macOS**: việc đọc bàn cờ và đọc thẻ lõi, trang bị không còn phải chờ nhau. Cảm ơn lee-ji-hoon đã làm phần này.
- **Đọc trang bị và cửa hàng ổn định hơn**: thẻ chọn trang bị hiện đúng lâu hơn, và cửa hàng ít bị thiếu tên tướng hơn.
- **Công tắc kiểm tra cập nhật**: vào Cài đặt → Cập nhật ứng dụng để chọn app có tự tìm bản mới khi mở hay không. Mặc định bật, và nút tự kiểm tra luôn dùng được.

---

## What's New in v1.6.0

- **Korean**: pick 한국어 in the language menu. The app, champion, item and augment names are in Korean, and augments, items, the shop and levels are read from the Korean game client. Thanks to lee-ji-hoon for starting this.
- **Flex suggests more kinds of teams**: the list no longer fills up with variants of one or two S-tier comps. With 6 or 7 champions already on the board, it now shows several boards to choose from instead of often just one.
- **Better use of emblems in Flex**:
  - Emblems that open no breakpoint earn little or nothing, so with several emblems more of them end up useful.
  - An emblem whose trait is not active is no longer placed on a champion, and "Uses x/y emblems" counts only those that help.
- **Fixes**:
  - All Team Builder modes no longer take points off for opening a trait's first breakpoint, such as 2 Jazz.
  - Flex shows a whole meta comp unless swapping one champion is clearly better.

### Ghi chú phát hành v1.6.0 (VI)

- **Tiếng Hàn**: chọn 한국어 trong menu ngôn ngữ. Giao diện, tên tướng, trang bị và lõi hiện bằng tiếng Hàn; app đọc được lõi, trang bị, cửa hàng và cấp từ game tiếng Hàn. Cảm ơn lee-ji-hoon đã khởi đầu phần này.
- **Flex gợi ý nhiều kiểu đội hơn**: danh sách không còn toàn biến thể của một, hai đội tier S. Khi đã có sẵn 6–7 tướng trên sân, Flex đưa ra nhiều bài để chọn thay vì thường chỉ có một.
- **Flex dùng ấn hợp lý hơn**:
  - Ấn không mở thêm mốc nào được rất ít hoặc không có điểm, nên khi cầm nhiều ấn, số ấn có tác dụng tăng lên.
  - Ấn của hệ chưa kích hoạt không còn gán cho tướng, và dòng "Dùng x/y ấn" chỉ đếm ấn có tác dụng.
- **Sửa lỗi**:
  - Mọi chế độ ghép bài không còn trừ điểm khi mở mốc đầu của một hệ, ví dụ 2 Jazz.
  - Flex hiện đội meta nguyên vẹn, trừ khi đổi một tướng tốt hơn rõ ràng.

---

## What's New in v1.5.4

- **Screen reading recovers by itself (macOS)**: when the macOS text reader stops responding, HexForge restarts it within about 10 seconds. Before, augment tiers, round tracking and the search for rounds in a video stayed stuck until you restarted the app.
- **Fixes**:
  - Finding rounds in a recorded match no longer waits at 0% forever. If the text reader cannot be restarted, the video page says so and you can scan again.
  - Augments that share a name now show the right tier: "Tons of Stats!", "Blind Box", and versions with and without "+". The app uses the "+", the round and the card's description. Matches recorded earlier are not corrected.

The first launch after updating can take about 30 seconds before text is read, while macOS prepares its text reader.

### Ghi chú phát hành v1.5.4 (VI)

- **Tự khôi phục khi đọc màn hình bị treo (macOS)**: khi bộ đọc chữ của macOS không phản hồi, HexForge tự khởi động lại nó sau khoảng 10 giây. Trước đây tier lõi, theo dõi vòng đấu và việc tìm round trong video bị kẹt đến khi bạn mở lại app.
- **Sửa lỗi**:
  - Tìm round trong video trận đấu không còn đứng mãi ở 0%. Nếu không khởi động lại được bộ đọc chữ, trang video sẽ báo và bạn có thể quét lại.
  - Các lõi trùng tên giờ hiện đúng tier: "Cộng Mệt Nghỉ!", "Hộp Mù", "Nhân Bản", và các bản có hoặc không có dấu "+". App dựa vào dấu "+", vòng đấu và mô tả trên thẻ. Các trận đã lưu trước đó không được sửa lại.

Lần mở đầu tiên sau khi cập nhật có thể mất khoảng 30 giây mới đọc được chữ, vì macOS cần chuẩn bị bộ đọc chữ.

---

## What's New in v1.5.3

- **Augment tiers show up sooner (macOS)**: about 0.2 seconds after the names can be read, instead of up to 2 to 3 seconds when the "Choose One" title was missed. Cards also stop closing and reopening while you choose. Measured on one recorded match.
- **TFT Academy tiers follow the round**: on 2-1, 3-2 and 4-2 the overlay shows the tier for that round, and for the right version of augments that share a name ("+" and "++").
- **Fixes**:
  - Switching between MetaTFT and TFT Academy updates the augment cards already on screen.
  - Blind Box, Strange Duet, Keeping Tempo, Bundle o' Shrooms II and Knowledge Download now use TFT Academy's tier. Sync the data once after updating.
  - A player's name on the board no longer shows as a fourth "?" card.
  - Unclear text is no longer matched to an unrelated augment, and Prismatic Tour augments are recognized in either word order.
  - Augments misread while their cards fade in are no longer saved in the round history.

### Ghi chú phát hành v1.5.3 (VI)

- **Tier lõi hiện nhanh hơn (macOS)**: khoảng 0,2 giây sau khi đọc được tên lõi, thay vì có lúc tới 2–3 giây khi app bỏ sót tiêu đề "Chọn Một". Thẻ cũng không còn tự tắt rồi hiện lại khi bạn đang chọn. Đo trên một trận đã ghi hình.
- **Tier TFT Academy theo đúng vòng**: ở 2-1, 3-2 và 4-2, overlay hiện tier của vòng đó, và đúng phiên bản với các lõi trùng tên (bản "+" và "++").
- **Sửa lỗi**:
  - Đổi giữa MetaTFT và TFT Academy sẽ cập nhật luôn các thẻ lõi đang hiện.
  - Hộp Mù, Song Ca Kỳ Lạ, Giữ Nhịp, Bó Nấm II và Tải Xuống Tri Thức giờ dùng tier của TFT Academy. Hãy đồng bộ dữ liệu một lần sau khi cập nhật.
  - Tên người chơi trên bàn đấu không còn hiện thành thẻ "?" thứ tư.
  - Chữ không rõ không còn bị nhận thành một lõi khác, và nhóm lõi Nhạc Hội Muôn Màu được nhận ra dù tên viết theo thứ tự nào.
  - Lõi bị đọc nhầm lúc thẻ đang hiện dần không còn bị lưu vào lịch sử vòng đấu.

---

## What's New in v1.5.2

- **Choose who ranks comps, items and augments**: MetaTFT statistics (default) or TFT Academy's tier lists. The picker in the header applies to every ranking, the overlay and team builder scores. Average placement and games always come from MetaTFT.
- **Team Builder suggests stronger boards**:
  - Champion strength and closeness to strong meta comps count more, extra splash traits count less.
  - Reroll comps count their cheap carries at 3 stars, marked **3★**. From level 8, turn on **Have the 3 stars** if you already have them.
  - Emblems go to the champions players usually give them to, and boards that leave an emblem unused score lower.
  - Flex can suggest Smeech, Rakan, Sona and Baron on boards that suit them, and tells you when the carry filter hides a stronger board.
  - Building again without changing anything gives the same boards.
- **Fixes**: icons of augments with a "+" in their name now load.

### Ghi chú phát hành v1.5.2 (VI)

- **Chọn nguồn xếp hạng đội hình, trang bị và lõi**: số liệu MetaTFT (mặc định) hoặc tier list của TFT Academy. Ô chọn trên thanh đầu trang dùng chung cho mọi bảng xếp hạng, overlay và điểm ghép bài. Hạng trung bình và số trận luôn lấy từ MetaTFT.
- **Ghép bài gợi ý đội mạnh hơn**:
  - Sức mạnh tướng và độ giống các đội meta mạnh được tính nhiều hơn, tộc hệ lẻ thêm vào được tính ít hơn.
  - Đội roll tính tướng rẻ chủ lực ở 3 sao, có đánh dấu **3★**. Từ cấp 8, bật **Đã lên 3 sao** nếu bạn đã có.
  - Ấn được gợi ý cho tướng mà người chơi hay đặt, và đội bỏ phí ấn bị trừ điểm.
  - Flex có thể gợi ý Smeech, Rakan, Sona và Baron trong đội hợp với họ, và báo khi bộ lọc carry đang che một đội mạnh hơn.
  - Ghép lại mà không đổi gì sẽ ra cùng đội hình.
- **Sửa lỗi**: icon của lõi có dấu "+" trong tên đã hiện được.

---

## What's New in v1.5.1

- **Finding rounds in a video is about 4 times faster (macOS)**: 12 seconds instead of 51 for a 32-minute match on an Apple M4.
- **Fixes**:
  - Rounds tracked on one account no longer show in another account's matches, or in a different match played around the same time.
  - A recorded video no longer shows in another account's match when the round tracker knows who played it.
  - Switching accounts while TFT is in its menu no longer files the next match under the previous account.

### Ghi chú phát hành v1.5.1 (VI)

- **Tìm round trong video nhanh hơn khoảng 4 lần (macOS)**: trận 32 phút mất 12 giây thay vì 51 giây trên Apple M4.
- **Sửa lỗi**:
  - Round của tài khoản này không còn hiện trong trận của tài khoản khác, hoặc trong một trận khác chơi gần giờ đó.
  - Video đã ghi không còn hiện trong trận của tài khoản khác khi Round Tracker biết ai đã chơi trận đó.
  - Đổi tài khoản lúc TFT đang ở menu không còn làm trận tiếp theo bị ghi vào tài khoản cũ.

---

## What's New in v1.5.0

- **Watch your recorded matches inside the app (macOS)**:
  - A recorded match now has a **Video** tab in its details, in your match history. **Settings** still lists every video; picking one opens the match it belongs to.
  - HexForge reads the video once and marks where each round starts (1-1, 1-2, 2-1…). Click a round to jump to it, or move, add and remove marks with the pencil.
  - Rounds show W or L when the round tracker recorded the match. Point at one for the opponent and the HP change.
  - Shortcuts: Space, P/N for the previous and next round, arrows, J/L, speed and F for fullscreen.
- **Fixes**:
  - The Round Tracker tab stayed empty for matches a few days old, because empty sessions used up the list.

Recording is off by default: turn on automatic match recording in **Settings**. Finding rounds needs a few GB of free disk space the first time, for macOS to set up its text reader.

### Ghi chú phát hành v1.5.0 (VI)

- **Xem lại trận đã ghi ngay trong app (macOS)**:
  - Trận có video sẽ có thêm mục **Video** trong chi tiết trận, ở lịch sử đấu. **Cài đặt** vẫn liệt kê mọi video; bấm vào một video là mở đúng trận của nó.
  - HexForge đọc video một lần và đánh dấu lúc bắt đầu từng round (1-1, 1-2, 2-1…). Bấm vào round để nhảy tới, hoặc dùng bút chì để dời, thêm, bỏ mốc.
  - Round hiện W hoặc L nếu Round Tracker có ghi trận đó. Rê chuột vào để xem đối thủ và lượng máu thay đổi.
  - Phím tắt: Space, P/N để qua round trước/sau, phím mũi tên, J/L, đổi tốc độ và F để toàn màn hình.
- **Sửa lỗi**:
  - Mục Round Tracker bị trống với các trận cũ vài ngày, do phiên rỗng chiếm hết danh sách.

Ghi hình mặc định tắt: bật tự động ghi hình trận đấu trong **Cài đặt**. Lần đầu tìm round cần ổ đĩa trống vài GB để macOS chuẩn bị bộ đọc chữ.

---

## What's New in v1.4.0

- **See-through glass overlay, with an amount you choose**:
  - In-game panels are now tinted glass, so the board stays visible behind them. **Settings → Appearance → Glass amount** goes from solid (0%) to clearest (100%), with a live preview.
  - Panels stay solid when the system asks for more contrast or less transparency.
- **Refreshed look, especially the light theme**:
  - New light palette: cleaner gold, cool blue-white surfaces, darker text and soft card shadows. Trait chips are tinted by breakpoint, and emblems no longer sit in dark frames.
  - Smoother motion: overlay panels fade in and out, comp and match details open gently, and switching theme cross-fades the whole window.
- **More reliable in-match reading (macOS)**:
  - Augment picks are read from your actual click and checked against the icon on the board.
  - Unit info panels covering the sidebar are no longer read as your HP, and win/loss streaks survive frames where HP cannot be read.
  - The text model loads at startup, so the overlay is not blind at the start of the first match after an update.
- **Smarter Flex Emblem scoring**: unit quality and carry now weigh more than raw trait count, checked against MetaTFT's meta comps.
- **Safer data handling**:
  - **Settings → Your Data** deletes a player's profile, matches, rating history, recorded rounds and logs in one step.
  - API keys are removed from log files, and requests wait out Riot's rate limit instead of failing.
- **Fixes**:
  - Comp rankings showed silver traits as gold and gold traits as purple.
  - Tall tooltips were cut off at the top of the window.
  - Loading more matches keeps the games that arrived when some fail, and switching player no longer mixes in the previous player's data.
  - `Option+A` is only taken while a TFT game is open.

### Ghi chú phát hành v1.4.0 (VI)

- **Overlay kính trong suốt, tự chỉnh độ trong**:
  - Các bảng trong trận giờ là kính màu, vẫn nhìn thấy bàn đấu phía sau. **Cài đặt → Giao diện → Độ trong của kính** chỉnh từ đặc hẳn (0%) tới trong nhất (100%), có khung xem trước.
  - Bảng tự chuyển sang đặc khi hệ thống yêu cầu tăng tương phản hoặc giảm độ trong suốt.
- **Giao diện mới, nhất là nền sáng**:
  - Bảng màu nền sáng mới: vàng sạch hơn, nền trắng xanh, chữ đậm hơn và thẻ có bóng nhẹ. Chip tộc hệ tô theo mốc, ấn không còn khung tối.
  - Chuyển động mượt hơn: bảng overlay hiện và ẩn dần, chi tiết đội hình và trận đấu mở nhẹ nhàng, đổi sáng/tối chuyển mờ cả cửa sổ.
- **Đọc trận đấu ổn định hơn (macOS)**:
  - Lõi đã chọn được đọc từ cú bấm chuột thật và đối chiếu với biểu tượng trên bàn đấu.
  - Bảng thông tin tướng che thanh bên không còn bị đọc nhầm thành máu, chuỗi thắng/thua không bị mất khi có lúc không đọc được máu.
  - Mô hình đọc chữ được nạp ngay khi mở app, nên overlay không bị "mù" ở đầu trận đầu tiên sau khi cập nhật.
- **Chấm điểm Flex ấn hợp lý hơn**: chất lượng tướng và tướng gánh được tính nặng hơn số lượng tộc hệ, đã đối chiếu với đội hình meta của MetaTFT.
- **Dữ liệu an toàn hơn**:
  - **Cài đặt → Dữ liệu của bạn** xoá hồ sơ, trận đấu, lịch sử điểm, các vòng đã ghi và log của người chơi trong một lần.
  - API key được xoá khỏi file log, và app chờ hết giới hạn truy cập của Riot thay vì báo lỗi.
- **Sửa lỗi**:
  - Xếp hạng đội hình hiện mốc bạc thành vàng và mốc vàng thành tím.
  - Bảng chú thích dài bị cụt ở mép trên cửa sổ.
  - Tải thêm trận giữ lại những trận đã tải được khi có trận lỗi, và đổi người chơi không còn lẫn dữ liệu của người trước.
  - `Option+A` chỉ bị chiếm khi đang mở trận TFT.

---

## What's New in v1.3.1

- **Accurate TFT stat & tooltip formatting (`tftText.ts`, `metaCompsUtils.ts`, `tftText.test.ts`)**:
  - Fixed percentage formatting for shorthand and multiplier tags (`format="p"`, `format="percentMinusOne"`, `format="minus1"`, `format="invertedPercent"`) across both `<TFTCurveTable/>` and `<TFTAttribute/>` — stats like Renegade Crit Chance / Crit Damage / Durability and item/unit multipliers now display `20%` / `10%` instead of raw decimals (`0.2` / `0.1`).
  - Added linear interpolation for sparse trait breakpoint curve columns (while keeping champion star curves stepped) so intermediate breakpoints like Renegade `(3)`, Arcanist `(2)`, Hyperpop `(3)`, and Pentakill `(5)` show exact values.
  - Merged `curveTable` and `curveValues` and passed `attributeValues` for items, augments, and traits, fixing missing numbers in Boy Band, Hyperpop, 8-Bit, and item tooltips, and stripped leaked runtime `{Namespace.Key}` tokens.
  - Added Beach Pop `(3) / (5) / (7)` tier descriptions with inline Attack Speed, Mana, and Health icons read live from MetaTFT's curve table.

### Ghi chú phát hành v1.3.1 (VI)

- **Sửa hiển thị chỉ số phần trăm và mô tả tooltip (`tftText.ts`, `metaCompsUtils.ts`, `tftText.test.ts`)**:
  - Hỗ trợ đầy đủ các định dạng phần trăm của MetaTFT (`format="p"`, `format="percentMinusOne"`, `format="minus1"`, `format="invertedPercent"`) cho cả `<TFTCurveTable/>` và `<TFTAttribute/>` — các chỉ số như Tỉ Lệ Chí Mạng, Sát Thương Chí Mạng, Chống Chịu của Ngoại Đạo và hệ số trang bị/kỹ năng hiển thị đúng dạng `20%` / `10%` thay vì số thập phân `0.2` / `0.1`.
  - Nội suy tuyến tính cho các cột mốc tộc/hệ bị lược điểm trung gian (giữ nguyên kiểu bậc cho sao tướng `1★/2★/3★`), hiển thị đúng giá trị các mốc như Ngoại Đạo `(3)`, Pháp Sư `(2)`, Hyperpop `(3)`, Pentakill `(5)`.
  - Gộp cả `curveTable` và `curveValues`, truyền `attributeValues` cho trang bị/lõi/tộc hệ (khắc phục mất số ở Boy Band, Hyperpop, 8-Bit…) và lọc sạch chuỗi placeholder nội bộ dạng `{...}`.
  - Bổ sung mô tả theo mốc `(3) / (5) / (7)` cho Beach Pop kèm icon Tốc Độ Đánh, Năng Lượng và Máu đọc trực tiếp từ `curveTable`.

---

## What's New in v1.3.0

- **Champion Rankings tab and a shared rank/day sample (`MetaUnitsPanel.tsx`, `unitStats.ts`, `MetaSampleFilter.tsx`, `meta_data/sample.rs`)**:
  - New Champions tab ranks every unit by average placement, Top 4, win rate and play rate, with their best items, and filters by cost (including unlockable units), trait and search.
  - Pick the rank floor (All ranks → Challenger) and the time window (1, 3 or 7 days) once: comps, items, traits and champions all use the same sample, and the background sync keeps it.
- **Smarter Flex Emblem and Team Builder scoring (`flexEmblemSolver.ts`, `boardEval.ts`, `roleBalance.ts`, `emblemFit.ts`, `traitPower.ts`)**:
  - Boards are scored on a tank/damage balance for their size: tank-stacked boards with too little damage, and boards with too little frontline, no longer outrank balanced ones. A second carry now counts, so comps with a single B-tier carry drop.
  - Each emblem goes to the champion that wins most with it (from MetaTFT holder stats), shown as a badge on that unit, and boards with a good holder score higher.
  - Traits are weighed by how well their breakpoints actually place: Flex prefers e.g. 3 Manager plus strong splash traits at level 8 over maxing the emblem trait, and avoids trap breakpoints like 4 Bodyguard.
  - The Prodigy emblem is back in the emblem picker.
- **Faster Team Builder tab (`teamBuilderData.ts`, `App.tsx`)**:
  - The tab opens as soon as champion data is in; emblem holder stats load in the background, are cached for 6 hours, and the data is prefetched while you are on another tab.
- **Overlay and tooltip polish (`tauri.conf.json`, `GameTooltip.tsx`, `StatText.tsx`, `LobbyOverlayPanel.tsx`, `MatchHistory.tsx`)**:
  - Fixed the overlay "copy team code" button sometimes ignoring the first click on macOS.
  - Ability and item text shows stat and trait icons inline; click a lobby player to copy their Name#TAG.
  - Match history summarises exactly the filtered games (Top 4 / win rates with counts) and gets a cleaner placement chart.

### Ghi chú phát hành v1.3.0 (VI)

- **Tab Xếp hạng tướng và bộ lọc mẫu rank/ngày dùng chung (`MetaUnitsPanel.tsx`, `unitStats.ts`, `MetaSampleFilter.tsx`, `meta_data/sample.rs`)**:
  - Tab Tướng mới xếp hạng mọi tướng theo hạng trung bình, tỉ lệ Top 4, tỉ lệ thắng, tỉ lệ chơi kèm trang bị tốt nhất, lọc theo giá (cả tướng mở khoá), tộc hệ và tìm kiếm.
  - Chọn rank tối thiểu (Mọi rank → Thách Đấu) và khoảng thời gian (1, 3 hoặc 7 ngày) một lần: đội hình, trang bị, tộc hệ và tướng đều dùng cùng mẫu, đồng bộ nền cũng giữ theo.
- **Chấm điểm Flex ấn và Ghép bài thông minh hơn (`flexEmblemSolver.ts`, `boardEval.ts`, `roleBalance.ts`, `emblemFit.ts`, `traitPower.ts`)**:
  - Đội hình được chấm theo độ cân bằng tank/dame theo số ô: đội dồn tank thiếu dame hay đội thiếu tuyến đầu không còn vượt đội hài hoà. Có tính thêm chủ lực phụ, nên đội chỉ có một carry tier B bị hạ điểm.
  - Mỗi ấn được gợi ý cho tướng cầm thắng nhiều nhất (theo thống kê MetaTFT), có huy hiệu trên tướng đó, và đội có tướng cầm ấn tốt được cộng điểm.
  - Tộc hệ được đánh giá theo thứ hạng thực tế của từng mốc: VD lv8 ưu tiên 3 Quản Lý + tộc hệ phụ mạnh thay vì max tộc của ấn, và tránh mốc bẫy như 4 Vệ Sĩ.
  - Ấn Phi Thường đã có lại trong danh sách chọn ấn.
- **Tab Ghép bài mở nhanh hơn (`teamBuilderData.ts`, `App.tsx`)**:
  - Tab mở ngay khi có dữ liệu tướng; thống kê cầm ấn tải ngầm, lưu cache 6 giờ, và dữ liệu được tải sẵn khi bạn đang ở tab khác.
- **Tinh chỉnh overlay và tooltip (`tauri.conf.json`, `GameTooltip.tsx`, `StatText.tsx`, `LobbyOverlayPanel.tsx`, `MatchHistory.tsx`)**:
  - Sửa lỗi nút "copy mã đội hình" trên overlay macOS đôi khi bỏ qua cú click đầu tiên.
  - Mô tả kỹ năng/trang bị hiển thị icon chỉ số và tộc hệ ngay trong chữ; click người chơi trong sảnh để copy Name#TAG.
  - Lịch sử trận tổng hợp đúng các trận đang lọc (Top 4 / tỉ lệ thắng kèm số trận) và biểu đồ thứ hạng gọn hơn.

---

## What's New in v1.2.5

- **Steady shop marks during rolls and long shops (`BoardOcr.swift`, `ScannerShared.swift`, `round_tracker/mod.rs`, `round_tracker/ocr.rs`)**:
  - Kept the live shop stream running even after the 5-second window filter cache expires and stopped transient one-off screenshot errors from dropping the shared window filter, preventing shop marks from disappearing mid-round.
  - Held marks through brief capture hiccups, re-confirmed card names after flip animations sharpen, preserved unchanged card names across partial OCR misses, and stripped trailing cost digits glued onto champion names (e.g. `"Varus 0 1"` → `"varus"`).
- **Streak bonus gold and HP-aware reminders (`HudTips.tsx`, `guideUtils.ts`)**:
  - Streak reminders now display the exact bonus gold (`+1g` / `+2g` / `+3g`) and warn more strongly to stabilize on Stage 3+ loss streaks when HP is low.
- **More reliable augment cards, mid-match session resume, and gold OCR (`augment_scanner/scanner.rs`, `round_tracker/session.rs`, `round_tracker/augment.rs`, `round_tracker/sanitize/gold.rs`)**:
  - Kept augment overlay cards open through single-frame header occlusion/misreads while closing cleanly right after picking, and mapped round-transition augment offers (`1-4` → `2-1`, `3-1` → `3-2`, `4-1` → `4-2`) to the right stage.
  - Resumed the open Round Tracker session automatically if HexForge restarts mid-match, and filtered glued coin/streak gold OCR spikes.

### Ghi chú phát hành v1.2.5 (VI)

- **Giữ dấu đánh dấu tướng trên shop ổn định khi roll và giữ shop lâu (`BoardOcr.swift`, `ScannerShared.swift`, `round_tracker/mod.rs`, `round_tracker/ocr.rs`)**:
  - Giữ luồng quét shop chạy liên tục kể cả khi cache bộ lọc cửa sổ 5 giây hết hạn và không làm rớt bộ lọc khi gặp lỗi chụp màn hình thoáng qua, khắc phục tình trạng dấu đánh dấu shop tự mất giữa vòng.
  - Giữ dấu qua lỗi đọc ngắn, đọc xác nhận lại tên thẻ sau khi hiệu ứng lật sắc nét, giữ nguyên các tên thẻ không đổi khi OCR đọc sót và cắt chữ số giá vàng dính vào cuối tên tướng (VD `"Varus 0 1"` → `"varus"`).
- **Hiển thị vàng chuỗi và gợi ý theo máu (`HudTips.tsx`, `guideUtils.ts`)**:
  - Nhắc chuỗi nay hiển thị rõ số vàng thưởng (`+1g` / `+2g` / `+3g`) và cảnh báo rõ hơn khi đang chuỗi thua từ Stage 3 trở đi lúc máu thấp.
- **Ổn định thẻ chọn lõi, nối lại session giữa trận và lọc nhiễu vàng (`augment_scanner/scanner.rs`, `round_tracker/session.rs`, `round_tracker/augment.rs`, `round_tracker/sanitize/gold.rs`)**:
  - Giữ thẻ gợi ý lõi không bị đóng nhầm khi tiêu đề bị che 1 frame nhưng vẫn đóng ngay sau khi chọn xong, đồng thời gán đúng vòng cho các đợt chọn lõi mở sớm ở giao điểm vòng (`1-4` → `2-1`, `3-1` → `3-2`, `4-1` → `4-2`).
  - Tự nối lại session Round Tracker đang mở nếu mở lại HexForge giữa trận, và chặn nhiễu vàng nhảy vọt do dính icon đồng xu/chuỗi.

---

## What's New in v1.2.4

- **Pinned comp champions marked in the shop (`ShopMarkers.tsx`, `shopSlots.ts`, `BoardOcr.swift`)**:
  - With a comp pinned, every shop card holding one of its champions gets a gold border and a small gem on its top edge, so you see what to buy without reading names.
  - Marks keep up with fast rolls: a dedicated shop scanner looks at the shop about 10 times a second and only reads names again when a card changes. Marks no longer blink during roll animations or when the screen pulses red at low HP.
  - Positions follow the shop cards on 16:9 and 16:10 windows and on any resolution.
- **Level-up and streak reminders (`HudTips.tsx`, `guideUtils.ts`, `streak.rs`)**:
  - From the pinned comp's usual level timings, the overlay reminds you a round ahead ("Level 5 next round"), on time ("Level 5 now") and when you are behind.
  - On 2-6 and 3-6 with a win or loss streak of 3 or more (read next to your gold), it suggests rolling to keep the win streak or to cut the loss streak.
  - Reminders sit at the top right, between the stage bar and the game's corner buttons, show for 8 seconds and never repeat for the same moment.
- **One switch for the in-game comp guide (`MacOsSetupCard.tsx`)**:
  - Settings → Overlay & Quét Lõi macOS has a single on/off switch for the reminders and shop marks (on by default), with a "Preview reminders" button that shows samples over the game.
- **Lighter scanning while rolling (`BoardOcr.swift`, `ScannerShared.swift`)**:
  - The round tracker now reuses the shop scanner's live frame and shop names instead of taking its own screenshot and reading the shop a second time, cutting CPU during roll-downs with the same read speed and accuracy.

### Ghi chú phát hành v1.2.4 (VI)

- **Đánh dấu tướng của đội hình ghim ngay trên shop (`ShopMarkers.tsx`, `shopSlots.ts`, `BoardOcr.swift`)**:
  - Khi đã ghim đội hình, thẻ shop nào có tướng thuộc đội hình sẽ có viền vàng và viên ngọc nhỏ trên mép trên, nhìn là biết nên mua, không cần đọc tên.
  - Theo kịp khi roll nhanh: luồng quét shop riêng xem shop khoảng 10 lần mỗi giây và chỉ đọc lại tên khi thẻ thay đổi. Dấu không còn nhấp nháy khi thẻ đang chạy hiệu ứng hay khi màn hình chớp đỏ lúc ít máu.
  - Vị trí bám đúng thẻ shop trên màn 16:9, 16:10 và mọi độ phân giải.
- **Nhắc lên cấp và nhắc chuỗi (`HudTips.tsx`, `guideUtils.ts`, `streak.rs`)**:
  - Dựa theo mốc lên cấp thường gặp của đội hình ghim, overlay nhắc trước một vòng ("Vòng sau lên cấp 5"), đúng mốc ("Lên cấp 5 ngay") và khi đang chậm cấp.
  - Ở 2-6 và 3-6, nếu đang chuỗi thắng hoặc thua từ 3 trở lên (đọc số cạnh ô vàng), gợi ý roll để giữ chuỗi thắng hoặc cắt chuỗi thua.
  - Nhắc nhở nằm góc trên phải, giữa thanh vòng đấu và các nút góc của game, hiện 8 giây và không lặp lại cho cùng một mốc.
- **Một công tắc cho hướng dẫn đội hình trong trận (`MacOsSetupCard.tsx`)**:
  - Cài đặt → Overlay & Quét Lõi macOS có một công tắc bật/tắt nhắc nhở và đánh dấu shop (mặc định bật), kèm nút "Xem thử nhắc" để hiện mẫu ngay trên game.
- **Quét nhẹ hơn khi roll (`BoardOcr.swift`, `ScannerShared.swift`)**:
  - Bộ theo dõi vòng đấu dùng lại khung hình và tên tướng của luồng quét shop thay vì tự chụp màn hình và đọc shop lần nữa, giảm CPU khi roll mà vẫn giữ tốc độ và độ chính xác.

---

## What's New in v1.2.3

- **Record button in the in-game overlay (`OverlayRecordButton.tsx`, `match_recorder.rs`)**:
  - Start or stop recording the current match from the overlay bar. While recording, the button turns red and shows a timer; it reacts the moment you press it ("Starting…" / "Saving…"), and shows a short reason when it can't record ("No match", "Need permission").
  - A recording started by hand runs to the end of the match even with auto-record off. Stopping by hand keeps auto-record from restarting until the next match.
- **Smaller recordings with HEVC (`MatchRecorder.swift`)**:
  - Matches are now recorded in HEVC on Macs with a hardware HEVC encoder, for files about 40% smaller at the same quality (Lite: about 110–135 MB per 30 minutes). Encoding stays on the hardware encoder (under 1% CPU); Macs without one keep using H.264.
- **Recordings survive crashes (`MatchRecorder.swift`)**:
  - Recordings are saved every 10 seconds, so if HexForge or your Mac crashes mid-match, you keep everything except the last few seconds. Before, the whole file was unplayable.
- **Standalone TFT app: records matches only (`match_recorder.rs`, `tft_log.rs`, `process_watcher.rs`)**:
  - In the standalone Teamfight Tactics app the lobby and the match share one window, so auto-record used to start in the lobby and keep going after the match. It now follows the match in TFT.log: recording starts at the loading screen and stops when you leave the match (surrender, elimination or a win). The overlay button shows "No match" in the lobby.
- **More reliable match splitting (`match_recorder.rs`)**:
  - Reconnecting after a game crash, or going straight into the next match, now starts a new file. Before, the recorder could stay on the closed game window and miss the match.
  - A brief window flicker (fullscreen toggle, switching Spaces) no longer splits a match into two files.
  - Fixed a rare case where a recording that was slow to start kept capturing in the background with no way to stop it.
- **Tooltips in the overlay (`OverlayHint.tsx`)**:
  - Hovering any overlay button now shows what it does. macOS often hid the standard tooltips over the game.
- **Smooth overlay dragging over the game (`DragGhost.swift`, `useDraggable.ts`)**:
  - Over fullscreen TFT the overlay only redraws about 10 times a second, so dragged panels lagged behind the cursor. While you drag, the panel now rides in a native window that follows the mouse at full display rate, and drops into place when you let go. This works for the overlay bar and every draggable panel; no TFT settings change needed.
- **Smooth list scrolling over the game (`OverlayScroll.tsx`, `GameTooltip.tsx`)**:
  - For the same reason, scrolling overlay lists stuttered in game. The comps list, Items, Augments, the Lobby table and Team Builder now glide with an animation macOS plays at full display rate. Each list has its own slim scrollbar you can drag, table headers stay in place, and opening a comp's guide still scrolls to it. The dashboard and Windows keep normal scrolling.
  - Item and augment tooltips now stay at the right spot and are no longer cut off by the list.

### Ghi chú phát hành v1.2.3 (VI)

- **Nút quay trận ngay trên overlay trong game (`OverlayRecordButton.tsx`, `match_recorder.rs`)**:
  - Bật/tắt quay trận hiện tại ngay trên thanh overlay. Khi đang quay, nút chuyển đỏ và có đồng hồ; bấm là phản hồi ngay ("Đang bật…" / "Đang lưu…"), và hiện lý do ngắn khi không quay được ("Chưa vào trận", "Cần cấp quyền").
  - Quay bằng tay sẽ ghi đến hết trận kể cả khi tắt tự động quay. Dừng bằng tay thì tự động quay sẽ chờ sang trận sau mới bật lại.
- **File quay nhỏ hơn nhờ HEVC (`MatchRecorder.swift`)**:
  - Trên máy Mac có chip mã hoá HEVC, trận đấu được quay bằng HEVC, file nhỏ hơn khoảng 40% với cùng chất lượng (Siêu nhẹ: khoảng 110–135 MB mỗi 30 phút). Việc mã hoá vẫn chạy trên phần cứng (dưới 1% CPU); máy không có chip HEVC vẫn dùng H.264.
- **Không mất file khi app bị crash (`MatchRecorder.swift`)**:
  - File quay được lưu mỗi 10 giây, nên nếu HexForge hoặc máy bị crash giữa trận, bạn chỉ mất vài giây cuối. Trước đây cả file sẽ không mở được.
- **App TFT độc lập: chỉ quay trong trận (`match_recorder.rs`, `tft_log.rs`, `process_watcher.rs`)**:
  - Với app Teamfight Tactics độc lập, sảnh chờ và trận đấu dùng chung một cửa sổ nên trước đây tự động quay bắt đầu ngay ở sảnh và ghi tiếp sau khi hết trận. Giờ app theo dõi trận qua TFT.log: bắt đầu quay từ màn hình chờ và dừng khi rời trận (FF, bị loại hay thắng). Ở sảnh, nút trên overlay báo "Chưa vào trận".
- **Tách file theo trận chính xác hơn (`match_recorder.rs`)**:
  - Vào lại trận sau khi game crash, hoặc vào thẳng trận tiếp theo, giờ sẽ ghi sang file mới. Trước đây app có thể vẫn bám vào cửa sổ game đã đóng và bỏ lỡ trận.
  - Cửa sổ game chớp tắt trong giây lát (bật/tắt toàn màn hình, chuyển Space) không còn làm tách một trận thành hai file.
  - Sửa lỗi hiếm gặp: một lần quay khởi động chậm có thể tiếp tục ghi ngầm mà không dừng được.
- **Tooltip cho overlay (`OverlayHint.tsx`)**:
  - Rê chuột vào bất kỳ nút nào trên overlay đều hiện mô tả. Trước đây macOS thường ẩn tooltip mặc định khi đang ở trong game.
- **Kéo overlay mượt khi đang trong game (`DragGhost.swift`, `useDraggable.ts`)**:
  - Khi TFT chạy toàn màn hình, overlay chỉ vẽ lại khoảng 10 lần mỗi giây nên panel kéo bị trễ sau con trỏ. Giờ trong lúc kéo, panel được một cửa sổ native mang theo con trỏ với tốc độ màn hình và đặt vào chỗ mới khi thả chuột. Áp dụng cho thanh overlay và mọi panel kéo được, không cần chỉnh cài đặt TFT.
- **Cuộn list mượt khi đang trong game (`OverlayScroll.tsx`, `GameTooltip.tsx`)**:
  - Cũng vì lý do trên, cuộn các list trên overlay trong game bị giật. Giờ list comps, Items, Augments, bảng Lobby và Team Builder trượt mượt bằng animation do macOS chạy ở tốc độ màn hình. Mỗi list có thanh cuộn mảnh kéo được, header bảng đứng yên khi cuộn, và mở hướng dẫn một comp vẫn tự cuộn tới comp đó. Dashboard và Windows vẫn cuộn như cũ.
  - Tooltip của Items và Augments giờ hiện đúng chỗ, không còn bị list che mất.

---

## What's New in v1.0.14

- **Augment Roll & Pick Tracking in Round Tracker (`db.rs`, `augment_scanner.rs`, `round_tracker.rs`, `commands.rs`, `MatchRoundDetail.tsx`)**:
  - Automatically records all initial and per-slot rerolled augments offered during augment selection rounds (`2-1`, `3-2`, `4-2`, and encounter rounds) into SQLite (`augment_choice_json`), infers the chosen augment from cursor position when selection closes, reconciles against confirmed Riot API match augments, and lets you toggle/correct the picked augment in 1 click.
- **Harden HP, Gold & 8-Player Lobby Detection (`round_tracker.rs`, `lobby.rs`)**:
  - Required `>= 1300ms` independent-frame confirmation for all self HP changes, added Stage 1 truncation guards (`100 → 7/10`), recovered OCR digit confusions (`10O`/`I00` → `100`), tightened the HP (`x >= 0.88`) and Gold (`y: 0.79..0.87`) OCR bands, and added `>= 600ms` gold-spike sanitization (`2g → 92g` coin-glue glitches).
  - Fixed `TFT.log` lobby parsing to inspect both `alliedTeam` and `enemyTeam`, fall back to `riotId`/`summonerName` when `gameName` is empty, preserve full 8-player caches against partial late payloads, and added Vietnamese diacritic folding + fuzzy sidebar name matching.
- **UI Unslop & Accessibility Polish (`MatchRoundDetail.tsx`, `round-history.css`, `ChampionTile.tsx`, `App.tsx`)**:
  - Flattened Round Tracker summary pills and 8-player lobby cards into clean typographic rows with semantic Dark/Light tokens, added a 3-slot augment progression panel (`Ô 1 / Ô 2 / Ô 3`), and replaced clickable `div`s in `App.tsx` and `ChampionTile.tsx` with native `<dialog>` and `<button>`.

### Ghi chú phát hành v1.0.14 (VI)

- **Ghi nhận lõi roll ra & lõi đã chọn theo từng round chọn lõi (`db.rs`, `augment_scanner.rs`, `round_tracker.rs`, `commands.rs`, `MatchRoundDetail.tsx`)**:
  - Tự động lưu 3 lõi ban đầu và mọi lần reroll theo từng ô (`Ô 1`, `Ô 2`, `Ô 3`) vào SQLite, suy luận lõi đã chọn theo vị trí con trỏ chuột khi đóng bảng chọn lõi, tự đối chiếu chuẩn xác với lõi từ Riot API sau trận và cho phép bấm trực tiếp để đánh dấu/chỉnh lõi chọn.
- **Gia cố nhận diện Máu, Vàng & đủ 8 người chơi trong Lobby (`round_tracker.rs`, `lobby.rs`)**:
  - Bắt buộc xác nhận 2 frame OCR độc lập cách nhau `>= 1300ms` cho mọi thay đổi máu, chặn lỗi cắt số Stage 1 (`100 → 7/10`), phục hồi lỗi OCR `10O`/`I00` → `100`, siết vùng đọc Máu (`x >= 0.88`) & Vàng (`y: 0.79..0.87`) và lọc spike vàng 1-frame (`2g → 92g`).
  - Sửa parser `TFT.log` đọc đủ 8 người chơi (fallback `riotId`/`summonerName`, không ghi đè cache 8 người bằng payload thiếu) và bỏ dấu tiếng Việt + khớp mờ tên người chơi trên thanh máu bên phải.
- **Tinh gọn giao diện Round Tracker & Accessibility (`MatchRoundDetail.tsx`, `round-history.css`, `ChampionTile.tsx`, `App.tsx`)**:
  - Giảm lớp thẻ/pill lồng nhau ở bảng Round Tracker, đồng bộ hoàn toàn màu Sáng/Tối theo `tokens.css`, thêm khung 3 cột lõi roll/chọn và chuyển các `div` bắt click sang thẻ `<dialog>` và `<button>` chuẩn.

---

## What's New in v1.0.13

- **Round Tracker OCR Accuracy & State Hardening (`AugmentScannerLib.swift`, `round_tracker.rs`, `MatchRoundDetail.tsx`, `round-history.css`)**:
  - Split HUD OCR into 5 targeted strips with dedicated `.accurate` hash-cached strips for bottom-center Gold and bottom Shop champion names (excluding trait rows) plus 2× upscaling on short strips, fixing missed Gold/Stage/Shop reads across `16:10` MacBook, `16:9`, `15:9`, and `5:4` displays.
  - Added `>= 1300ms` independent-OCR confirmation for early-stage HP drops and pre-combat heals so Swift's `1.2s` HP strip cache cannot double-confirm a single-frame OCR glitch; stopped marking planning-phase PvP rounds as `WIN` prematurely, trimmed trailing punctuation on HP (`100,`), and stopped fabricating `100 HP` for unobserved lobby players.
  - Upgraded `MatchRoundDetail` with dynamic `maxHpAxis` scaling (supports `101–135 HP` healing augments), keyboard-accessible SVG chart controls, theme-safe CSS tokens, and explicit peak gold / roll labels.
- **Fix Grandmaster & Challenger LP Cutoff Calculation (`commands.rs`, `RankDisplay.tsx`)**:
  - Added `tier_rank_to_numeric` conversion (`Master 0 LP = 2800`) on both backend and frontend so players below Master (e.g. Emerald/Diamond) always see exact `+ĐNG` required instead of falsely showing `"Đã đạt mốc"` during parallel load or Riot API fallback.

### Ghi chú phát hành v1.0.13 (VI)

- **Nâng cấp độ chính xác OCR & logic Round Tracker (`AugmentScannerLib.swift`, `round_tracker.rs`, `MatchRoundDetail.tsx`, `round-history.css`)**:
  - Tách OCR nền thành 5 vùng chuyên biệt với strip riêng cho Vàng và hàng tên tướng Shop (loại bỏ dòng Tộc/Hệ, hash-cache tức thì cho roll-down) kèm upscale 2× cho strip thấp, khắc phục bỏ sót Vàng/Stage/Shop trên màn hình MacBook `16:10`, `16:9`, `15:9` và `5:4`.
  - Yêu cầu xác nhận tụt/hồi máu cách nhau `>= 1300ms` (vượt qua cache `1.2s` của Swift) để chặn nhiễu 1-frame OCR, không đánh dấu sớm `"WIN"` trong pha chuẩn bị, xử lý dấu câu bám vào số HP (`100,`) và bỏ bịa `100 HP` cho đối thủ chưa đọc được.
  - Nâng cấp UI `MatchRoundDetail`: trục máu động hỗ trợ lõi hồi máu `>100 HP`, hỗ trợ bàn phím cho điểm biểu đồ SVG, dùng token màu đồng bộ Sáng/Tối và ghi nhãn rõ vàng đỉnh / số lần roll.
- **Sửa lỗi hiển thị sai mốc Đại Cao Thủ & Thách Đấu (`commands.rs`, `RankDisplay.tsx`)**:
  - Bổ sung quy đổi điểm chuẩn (`Cao Thủ 0 ĐNG = 2800`) ở cả Rust và Frontend để luôn tính chính xác `+ĐNG` cần thiết cho mọi bậc rank dưới Cao Thủ thay vì báo nhầm `"Đã đạt mốc"`.

---

## What's New in v1.0.12

- **Fix Round Tracker Lobby Count, Roll Counting, Self HP Spikes & Stage Ordering (`lobby.rs`, `round_tracker.rs`, `MatchRoundDetail.tsx`)**:
  - Kept polling `TFT.log` until all 8 players are populated, removed dashboard profile injection into lobby players, and used `localPlayerCellId` strictly when available so previously logged-in accounts never hijack `Bạn` or inflate the lobby.
  - Added Levenshtein fuzzy token matching, `A → B → A` oscillation rejection, and gold-drop-aware confirmation to `detect_real_roll` so `.fast` OCR jitter no longer causes phantom 100+ roll counts.
  - Replaced blind first-unmatched HP selection with realistic delta-constrained matching against `prev_self` so missed sidebar names no longer spike `self_hp` up to top-HP players.
  - Sorted rounds chronologically by TFT stage sequence and prevented last X-axis tick overlap (`5-76-1`).

### Ghi chú phát hành v1.0.12 (VI)

- **Sửa lỗi Round Tracker: thiếu/dư người chơi, đếm Roll ảo >100, máu nhảy răng cưa & thứ tự stage (`lobby.rs`, `round_tracker.rs`, `MatchRoundDetail.tsx`)**:
  - Tiếp tục poll `TFT.log` cho tới khi đủ 8 người, bỏ hoàn toàn việc chèn acc từ dashboard vào lobby và chỉ dùng `localPlayerCellId` để xác định `Bạn`.
  - Chống đếm Roll ảo do nhiễu `.fast` OCR bằng so khớp mờ Levenshtein, chặn dao động `A → B → A`, kết hợp xác nhận giảm vàng và cooldown.
  - Sửa lỗi chọn bừa số HP dư đầu tiên khiến đường máu nhảy răng cưa lên máu của người top đầu; lọc theo độ lệch hợp lý so với máu trước đó.
  - Tự sắp xếp các round đúng thứ tự stage (`1-1 → 6-5`) và sửa dính nhãn cuối trục X (`5-76-1`).

---

## What's New in v1.0.11

- **Fix Phantom 9th Player & Separate Gold/Roll Charts (`lobby.rs`, `round_tracker.rs`, `MatchRoundDetail.tsx`)**:
  - Stopped `detect_tft_log_lobby_riot_ids` and `extract_lobby_hp` from injecting an unrelated dashboard profile as a fake 9th player, and resolved the actual local player directly from `TFT.log`'s `local_cell_id`.
  - Split the combined `Vàng & Roll` chart into two dedicated tabs (`Vàng` and `Roll`) with single clean axes and readable roll count labels.
  - Cleaned up all remaining Rust `dead_code` compiler warnings.

### Ghi chú phát hành v1.0.11 (VI)

- **Sửa lỗi player thứ 9 không có thật & tách riêng biểu đồ Vàng / Roll (`lobby.rs`, `round_tracker.rs`, `MatchRoundDetail.tsx`)**:
  - Sửa lỗi `TFT.log` chèn thêm hồ sơ đang mở trên dashboard thành người chơi thứ 9 ảo; tự động nhận đúng tài khoản `Bạn` từ `local_cell_id` của `TFT.log`.
  - Tách tab `Vàng & Roll` thành 2 tab riêng biệt (**`Vàng`** và **`Roll`**) thoáng và dễ đọc hơn.
  - Dọn sạch toàn bộ cảnh báo `dead_code` khi biên dịch Rust.

---

## What's New in v1.0.10

- **Round Tracker Dropdown-Only Placement & PvE/Carousel Fix (`MatchHistory.tsx`, `MatchRoundDetail.tsx`, `round_tracker.rs`, `db.rs`)**:
  - Removed the standalone top local-sessions banner from Match History so Round Tracker only appears inside each match's expandable detail dropdown, and upgraded timestamp matching to compare both session start/end against match start/end globally.
  - Prevented PvE (`1-x`, `x-7`) and Carousel (`x-4` for `x >= 2`) rounds from being mis-tracked as human player opponents (in OCR extraction, SQLite upserts, and UI rendering) and tightened short-name opponent matching to avoid HUD substring false positives.

### Ghi chú phát hành v1.0.10 (VI)

- **Đưa Round Tracker vào riêng dropdown chi tiết trận & sửa nhận nhầm vòng PvE (`MatchHistory.tsx`, `MatchRoundDetail.tsx`, `round_tracker.rs`, `db.rs`)**:
  - Bỏ khung "Nhật ký Round vừa ghi nhận" ở phía trên danh sách lịch sử đấu để Round Tracker chỉ hiển thị trong dropdown chi tiết từng trận, đồng thời cải thiện ghép session theo cả thời điểm bắt đầu/kết thúc trận.
  - Sửa lỗi các vòng PvE (`1-x`, `x-7`) và Đi chợ (`2-4`, `3-4`, ...) bị nhận nhầm thành đối thủ người chơi (cả ở backend, SQLite và UI hiển thị cho dữ liệu cũ), đồng thời siết chặt khớp tên ngắn để tránh trùng chữ trên HUD.

---

## What's New in v1.0.9

- **Fix Round Tracker Missing Stages & Lobby HP (`AugmentScannerLib.swift`, `round_tracker.rs`, `lobby.rs`)**:
  - Split background board OCR into 4 targeted HUD strips with per-strip recognition levels, pixel-fingerprint caching, and time throttling (`top` stage/opponent, `stats` level/XP/gold, and `right` lobby HP use `.accurate` with 1.2s–2.0s throttles so short stage tokens like `2-1` and 2-digit HP badges are no longer dropped by Vision `.fast`, while `shop` stays on `.fast` at ~6.5ms with `maxFrameAge=0.20s` to capture rapid roll-downs up to ~4 rolls/sec).
  - Added `TFT.log` lobby fallback so Round Tracker populates all 8 players, opponent names, lobby HP, win/loss results, and estimated placement even when Riot's Live Client Data API is unavailable on macOS.
  - Added token-boundary stage parsing and 2-tick confirmation for anomalous stage jumps to reject single-frame OCR glitches, plus 10s Live Client API backoff and sparse diagnostic logging.

### Ghi chú phát hành v1.0.9 (VI)

- **Sửa lỗi Round Tracker chỉ ghi được 1 round & mất HP/Thắng-Thua (`AugmentScannerLib.swift`, `round_tracker.rs`, `lobby.rs`)**:
  - Tách OCR chạy nền thành 4 vùng HUD riêng biệt có cache hash + giới hạn tần suất theo từng vùng: Stage/Đối thủ, Cấp/XP/Vàng và Lobby HP dùng `.accurate` (throttle 1.2s–2.0s) để đọc chuẩn stage `2-1`, `3-2`… và HP 2 chữ số, trong khi thanh Shop giữ `.fast` (~6.5ms) với `maxFrameAge=0.20s` và burst `250ms` để bắt mượt roll nhanh tới ~4 roll/giây mà vẫn giữ CPU/RAM rất nhẹ.
  - Bổ sung fallback danh sách lobby từ `TFT.log` giúp ghi đủ 8 người chơi, tên đối thủ, máu lobby, kết quả Thắng/Thua và thứ hạng dự kiến trên macOS.
  - Thêm kiểm tra ranh giới token & xác nhận 2 tick liên tiếp cho stage bất thường để chặn nhiễu OCR ảo (như `6-6` đầu trận), đồng thời backoff Live Client API 10s và thêm log chẩn đoán gọn nhẹ.

---

## What's New in v1.0.8

- **International PayPal Support (`App.tsx`, `README.md`, `README.vi.md`, `landing/index.html`)**: Added PayPal (`paypal.me/eddypahm`) alongside MoMo / VietQR in the Buy Me a Coffee modal, repository READMEs, and landing page.

### Ghi chú phát hành v1.0.8 (VI)

- **Thêm PayPal quốc tế (`App.tsx`, `README.md`, `README.vi.md`, `landing/index.html`)**: Bổ sung nút PayPal (`paypal.me/eddypahm`) song song với MoMo / VietQR trong modal *Mời ly cà phê*, README và landing page.

---

## What's New in v1.0.7

- **Fix Team Builder Overlay Clipping (`team-builder.css`)**: Fixed CSS cascade and flex `min-height: 0` scroll chain so the Emblems strip, advanced filters, and solver results display and scroll cleanly in overlay mode, with a 3-column champion picker layout on wide overlays.
- **Click-Through Outside Overlay Drawers (`overlay.rs`, `commands.rs`, `App.tsx`, `useDraggable.ts`)**: Switched overlay hit-testing to track exact `.hex-hud-interactive` bounds (`set_panel_rects`) so transparent areas outside the pill bar and open drawers remain click-through to TFT and desktop windows.

### Ghi chú phát hành v1.0.7 (VI)

- **Sửa lỗi overlay Ghép bài bị cắt phần Ấn (`team-builder.css`)**: Sửa xung đột thứ tự CSS và chuỗi flex `min-height: 0` để phần Ấn / Lõi tộc hệ, tùy chỉnh nâng cao và kết quả hiển thị đầy đủ, cuộn mượt trên overlay; xếp 3 ô chọn tướng thành 3 cột trên overlay rộng.
- **Click xuyên vùng trống ngoài khung overlay (`overlay.rs`, `commands.rs`, `App.tsx`, `useDraggable.ts`)**: Chuyển hit-test sang danh sách nhiều vùng (`set_panel_rects`) bám sát khung thanh pill và bảng đang mở, giúp click xuyên xuống game/cửa sổ phía sau khi con trỏ ở vùng trong suốt.

---

## What's New in v1.0.6

- **Duplicate Emblem Support (`TeamBuilderPanel.tsx`)**: Left-click adds `+1` emblem (up to 3 total, allowing duplicates with `×2`/`×3` badges) and right-click removes `-1`.
- **Clean Proxy Diagnostics (`commands.rs`)**: Displays `Proxy` in Settings diagnostics without exposing the internal Worker URL.

### Ghi chú phát hành v1.0.6 (VI)

- **Hỗ trợ chọn nhiều Ấn trùng nhau (`TeamBuilderPanel.tsx`)**: Chuột trái `+1` ấn (tối đa 3 ấn, hiện badge `×2`/`×3` khi trùng) và chuột phải `-1` ấn.
- **Ẩn URL Proxy ở Chẩn đoán hệ thống (`commands.rs`)**: Chỉ hiển thị `Proxy` trong tab Cài đặt thay vì hiện URL Worker nội bộ.

---

## What's New in v1.0.5

- **Cloudflare Worker Riot API Proxy (`worker/`, `api.rs`, `commands.rs`, `MatchHistory.tsx`)**:
  - Production builds now route Riot API requests through the Cloudflare Worker proxy (`hexforge-riot-proxy`) by default when no local `RGAPI_KEY` is configured, enabling full 8-player match scoreboards, live rank, and leaderboards out of the box without exposing any API key.
  - Prevented keyless fallback from returning stale `TFT13` mock scoreboard data on real Set 19 matches.

### Ghi chú phát hành v1.0.5 (VI)

- **Proxy Riot API qua Cloudflare Worker (`worker/`, `api.rs`, `commands.rs`, `MatchHistory.tsx`)**:
  - Bản phát hành (prod) mặc định đi qua Cloudflare Worker proxy (`hexforge-riot-proxy`) khi máy người dùng chưa cấu hình `RGAPI_KEY`, giúp xem đầy đủ bảng xếp hạng 8 người chơi, rank và leaderboard ngay lập tức mà vẫn giữ bí mật API key.
  - Chặn lỗi hiển thị nhầm dữ liệu mock `TFT13` khi mở chi tiết 8 người chơi của trận Set 19.

---

## What's New in v1.0.4

- **Signed In-App Auto-Updater (`tauri.conf.json`)**: Updated the Tauri updater public key and enabled signed updater artifacts (`latest.json` + `.app.tar.gz.sig`) for one-click in-app updates.

### Ghi chú phát hành v1.0.4 (VI)

- **Bật Auto-Updater có chữ ký trong app (`tauri.conf.json`)**: Cập nhật khóa công khai Tauri updater để hỗ trợ tạo `latest.json` và cập nhật trực tiếp trong ứng dụng.

---

## What's New in v1.0.3

- **Buy Me a Coffee (MoMo / VietQR) (`App.tsx`, `README.md`, `landing/index.html`)**: Added a compact coffee icon button + QR modal in the Dashboard header as well as support sections in the repository READMEs and landing page.

### Ghi chú phát hành v1.0.3 (VI)

- **Thêm mục Buy Me a Coffee (MoMo / VietQR) (`App.tsx`, `README.md`, `landing/index.html`)**: Bổ sung nút icon cà phê + modal mã QR trên thanh header của Dashboard, cùng mục ủng hộ trên README và landing page.

---

## What's New in v1.0.2

- **Round-by-Round Tracker OCR Fallback & Burst Roll Tracking (`round_tracker.rs`, `process_watcher.rs`, `MatchRoundDetail.tsx`)**:
  - Uses `get_tft_game_window_id()` on macOS to detect active in-game windows cleanly and falls back to OCR-only tracking when Riot's Live Client API (`127.0.0.1:2999`) is unavailable, ensuring matches and rounds are still recorded into SQLite.
  - Adds burst-mode shop polling (`220ms` after a reroll) for more accurate roll counts, plus interactive round-by-round timelines (stage, W/L/PVE, opponent, HP, gold, level, XP, roll count, and lobby HP).
- **Interactive Team Builder & Live Board Capture (`TeamBuilderPanel.tsx`, `ChampionTile.tsx`)**:
  - Full Set 19 hex board planner in both Dashboard and Overlay with trait synergies, item equip slots, star levels, and Riot Team Code import/export (`02...TFTSet19`).
  - One-click **Live Board Capture** from the active combat Damage Meter portrait strip.
- **Full 8-Player Match Scoreboard & Rank Progression Graph (`MatchHistory.tsx`, `RankGraph.tsx`, `commands.rs`)**:
  - Expand any match to inspect all 8 players' placements, traits, augments, units, items, and copy any player's team code; automatically pairs local Round Tracker sessions with Riot match cards.
  - Added an LP & tier progression chart (`RankGraph`) in the Profile view.
- **Global Riot API, Client Auto-Detection & Theme Switcher (`api.rs`, `commands.rs`, `useTheme.ts`)**:
  - Auto-detects logged-in accounts from local Riot Client / LCU lockfiles, supports global `auto` routing (`americas`/`europe`/`asia`/`sea`), Hyper Roll & tier-division leaderboards, and System/Light/Dark themes synced across Dashboard and Overlay.

### Ghi chú phát hành v1.0.2 (VI)

- **Sửa lỗi Round Tracker không ghi trận đấu & nâng cấp đếm Roll (`round_tracker.rs`, `process_watcher.rs`, `MatchRoundDetail.tsx`)**:
  - Dùng `get_tft_game_window_id()` trên macOS để nhận diện đúng cửa sổ trong trận và bổ sung cơ chế **OCR-only fallback** khi Live Client API (`127.0.0.1:2999`) không khả dụng, giúp vẫn tạo session và ghi đầy đủ từng round vào SQLite.
  - Thêm chế độ burst-polling (`220ms` sau khi reroll) để đếm số lần roll chính xác hơn, kèm chi tiết từng round (vòng, thắng/thua/quái, đối thủ, máu, vàng, cấp, XP, số lần roll và máu cả sảnh).
- **Team Builder tương tác & Chụp đội hình trực tiếp (`TeamBuilderPanel.tsx`, `ChampionTile.tsx`)**:
  - Bàn cờ lục giác Set 19 ngay trên Dashboard & Overlay với tính mốc Tộc/Hệ, gắn trang bị, nâng sao và nhập/xuất mã đội hình chuẩn Riot (`02...TFTSet19`).
  - Hỗ trợ chụp nhanh đội hình đang giao tranh từ bảng sát thương để điền lên bàn cờ chỉ với 1 click.
- **Bảng xếp hạng 8 người chơi trong trận & Biểu đồ Rank (`MatchHistory.tsx`, `RankGraph.tsx`, `commands.rs`)**:
  - Mở rộng từng trận trong Lịch sử đấu để xem đủ 8 người chơi (hạng, tộc/hệ, lõi, tướng, trang bị, sao) và sao chép mã đội hình của từng người; tự động ghép nhật ký Round local vào thẻ trận Riot.
  - Bổ sung biểu đồ biến động điểm LP / bậc rank (`RankGraph`) ở tab Hồ sơ.
- **Tự động nhận diện Client, Riot API toàn cầu & Đổi giao diện Sáng/Tối (`api.rs`, `commands.rs`, `useTheme.ts`)**:
  - Tự động lấy tài khoản từ lockfile Riot Client / LCU, định tuyến toàn cầu (`auto`), hỗ trợ bảng xếp hạng Hyper Roll / từng bậc rank, và chuyển đổi theme System / Light / Dark đồng bộ giữa Dashboard và Overlay.

---

## What's New in v0.6.9

- **Fix Augment Playstyle Showing "Flex" for All Augments (`meta_data.rs`)**: Populated `desc_en` and `desc_vi` from Data Dragon `tft-augments.json` (previously empty), preserved curated categories during MetaTFT tier sync, and auto-resyncs stale caches missing descriptions.
- **Standalone macOS TFT Lobby Scout (`lobby.rs`)**: Added live parsing of `~/Library/Logs/TFT/TFT.log` (`teambuilder/v1/tbdGameDtoV1/tft`) to detect all 8 players (`gameName#tagLine`, `localPlayerCellId`, and region) on standalone macOS `Teamfight Tactics.app`, with LCU and Live Client Data fallbacks.
- **Item Armory OCR on 3024×1964 & Per-Category Item Tiers (`AugmentScannerLib.swift`, `meta_data.rs`)**: Anchored bottom Armory header/title crops in full-frame coordinates (fixes bottom clipping on `3024×1964` / `16:10`) and switched item tiering to per-type percentiles (`Craftable`, `Radiant`, `Artifact`, `Emblem`) so top picks stand out clearly.

### Ghi chú phát hành v0.6.9 (VI)

- **Sửa lỗi toàn bộ Lõi nâng cấp bị hiện "Linh hoạt"**: Lưu đầy đủ mô tả `desc_en`/`desc_vi` từ Data Dragon `tft-augments.json`, giữ nguyên nhóm lõi khi đồng bộ MetaTFT và tự động sync lại cache cũ.
- **Sửa lỗi Lobby Overlay không nhận trận trên macOS TFT standalone**: Đọc trực tiếp danh sách 8 người chơi (`gameName#tagLine`, `localPlayerCellId` và server) từ `~/Library/Logs/TFT/TFT.log`, giữ fallback sang LCU và Live Client Data.
- **Chuẩn hoá ROI Kho Trang Bị (3024×1964) & Phân tầng Tier Trang bị**: Chuyển vùng cắt Kho Trang Bị sang tọa độ toàn khung hình để không bị hụt mép dưới, đồng thời tính Tier S/A/B/C/D theo phân vị riêng từng nhóm (`Ghép được`, `Ánh sáng`, `Tạo tác`, `Ấn`).

---

## What's New in v0.6.8

- **Fix Augment OCR on 3024×1964 / 16:10 MacBook Displays (`AugmentScannerLib.swift`)**:
  - Switched top header detection to `.accurate` OCR so Vietnamese `"Chọn Một"` is reliably recognized instead of being garbled in `.fast` mode.
  - Anchored the augment title crop band relative to full-frame height (`headerNormY + 0.258`, height `0.088`) and filtered out description lines below the title so all 3 augment cards and anchors align accurately on `3024×1964`, `16:10`, and `16:9` displays.

### Ghi chú phát hành v0.6.8 (VI)

- **Sửa lỗi không bắt được Lõi nâng cấp trên màn MacBook 3024×1964 / 16:10 (`AugmentScannerLib.swift`)**:
  - Chuyển OCR nhận diện tiêu đề `"Chọn Một"` sang chế độ `.accurate` để đọc chuẩn dấu tiếng Việt.
  - Căn vùng cắt tên 3 lõi theo chiều cao toàn khung hình tính từ dòng `"Chọn Một"` và lọc bỏ phần mô tả phía dưới, giúp nhận đủ 3 lõi và căn đúng tọa độ trên mọi tỉ lệ màn hình (`3024×1964`, `16:10`, `16:9`).

---

## What's New in v0.6.7

- **Accurate Augment Playstyle Classification (`augment_scanner.rs` + `meta_data.rs`)**: Replaced greedy substring checks (which caused `"xp"` to match `"explode"`/`"expand"`, `"level"` to match `"star level"`, and minor gold bonuses to override Combat/Item augments) with word-boundary weighted scoring across **Combat**, **Item**, **Reroll**, and **Econ**.
- **Separate Reroll vs Economy Labels**: Split Reroll augments (e.g. *Prismatic Ticket*, *Trade Sector*, *Pandora's Bench*) into a dedicated **Reroll** label instead of mislabeling them as `Fast 8 / Econ`.
- **Set 19 Augment Recognition Priority (`meta_data.rs`)**: Prioritized Set 19 `DA_*` / `TFT19_*` augment IDs over legacy set duplicates so tier & category lookups hit the current set, and added length-ratio scaling to fuzzy matching to prevent short substring false matches.

### Ghi chú phát hành v0.6.7 (VI)

- **Sửa lỗi phân loại lối chơi Lõi nâng cấp**: Chuyển sang chấm điểm có trọng số + kiểm tra ranh giới từ (khắc phục lỗi `"xp"` match nhầm `"explode"`/`"expand"`, `"level"` match nhầm `"star level"`, hoặc lõi giao tranh có kèm 2 vàng bị đẩy nhầm thành Kinh tế).
- **Tách riêng nhãn Reroll và Kinh tế / Lên cấp**: Các lõi roll tướng (Vé Kim Cương, Khu Giao Dịch, Hàng Chờ Pandora...) hiển thị đúng **Reroll / Roll tướng** thay vì `Fast 8 / Kinh tế`.
- **Sửa lỗi nhận diện trùng tên lõi mùa cũ & substring ngắn**: Ưu tiên lõi Set 19 (`DA_*`, `TFT19_*`) khi trùng tên với mùa cũ để tra đúng tier/nhóm hiện tại, đồng thời siết tỉ lệ độ dài khi fuzzy-match tên lõi và trang bị.

---

## What's New in v0.6.6

- **Follow Profile & Today's Session (Tab Profile)**: Follow and persist 1 TFT profile in SQLite (auto-loads on startup), showing current rank, peak rank, previous season rank, and a **Today's Session** summary strip (games played today, avg placement, Top 4%, net LP delta, placement pills) + **Today** match filter.
- **In-Game Lobby Profile Overlay**: Added a **Lobby** button to the floating overlay bar that detects players in the current TFT match via local LCU / Live Client Data API (no Riot API key required) and fetches their current rank, Top 4% / Win%, avg placement, and previous season rank concurrently.
- **Overlay Search Focus Fix**: Fixed macOS overlay search inputs losing keyboard focus or clearing search text when clicking outside the drawer or toggling Comps/Items drawers.

### Ghi chú phát hành v0.6.6 (VI)

- **Theo dõi 1 Hồ sơ & Lịch sử trong ngày (Tab Hồ sơ)**: Lưu cố định 1 tài khoản đang theo dõi (tự tải khi mở app), hiển thị rank hiện tại, đỉnh mùa, **rank mùa trước**, cùng thanh tổng kết **Hôm nay** (số trận, hạng TB, Top 4%, tổng LP lời/lỗ, chuỗi thứ hạng) và bộ lọc **Hôm nay**.
- **Overlay soi Profile 8 người chơi trong trận**: Thêm nút **Lobby** trên thanh Overlay giúp tự động nhận diện người chơi trong trận hiện tại (qua LCU / Live Client Data, không cần Riot API key) và hiển thị rank hiện tại, Top 4% / Tỉ lệ thắng, hạng TB, và rank mùa trước.
- **Sửa lỗi tìm kiếm trên Overlay**: Khắc phục lỗi mất focus gõ phím và mất từ khoá tìm kiếm khi ấn ra ngoài hoặc đóng/mở bảng Đội hình / Trang bị trên macOS.

---

## What's New in v0.6.2

- **Lightweight Auto Match Recorder (`match_recorder.rs` + `AugmentScannerLib.swift`)**: Automatically detects match start/end (`TFTClient-Mac-Shipping`, excluding lobby) and records H.264 MP4 replays to `~/Movies/HexForge Replays/`. Includes quality presets (**Lite 720p 10fps ~150 MB/30m** default, Balanced, High) and Watch/Delete controls in Settings.
- **Compact 3-icon Overlay & Full-Team Comps Drawer**: Slimmed the floating overlay bar to 3 icon buttons (Comps, Items, Dashboard) and widened the Comps drawer (`760px`) with wrapping champion rows so full 8–10+ unit boards are visible without horizontal scrolling.
- **5-Slot Item & Radiant Armory OCR**: Expanded bottom Armory header/band detection (`x: 0.15..0.85`, `.accurate` header OCR, 2× crop upscale) to detect all 5 Craftable/Radiant/Artifact items cleanly.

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
#   src-tauri/target/release/bundle/dmg/HexForge Companion_<version>_aarch64.dmg
#   src-tauri/target/release/bundle/macos/HexForge Companion.app.tar.gz
```

## First-Run macOS Notes

- **Gatekeeper (unsigned local builds)**: If macOS blocks an ad-hoc build on another Mac, right-click `HexForge Companion.app` → **Open**, or run `xattr -cr "/Applications/HexForge Companion.app"`.
- **Screen Recording permission**: Required only for on-device Augment/Armory OCR (**System Settings → Privacy & Security → Screen & System Audio Recording → HexForge Companion**). Quit and reopen the app once after granting.
