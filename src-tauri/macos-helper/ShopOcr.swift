import Foundation
import CoreGraphics
import CoreMedia
@preconcurrency import ScreenCaptureKit

// MARK: - Shop names only (pinned-comp shop marks)

/// The shop names strip, in window-relative units (same box as board OCR strip 3).
private let shopNamesBox = CropBox(x: 0.20, y: 0.935, w: 0.68, h: 0.065)

/// State of the shop reader, so Vision runs about once per roll and only on the names row:
/// - rows are compared as small grey thumbnails with a tolerance, because card shine and hover
///   light flicker a few levels every frame;
/// - a changed row is read only once it holds still for one frame, so the cards' flip animation
///   during a roll is not read two or three times (and never read half-drawn); until then the
///   last names stand, so the marks never blink;
/// - after a full-strip read, only the area holding the names is read and compared: the names row
///   (about a third of the strip) across the five cards, leaving out the animated board scenery
///   beyond the last card. Too few names in it means the layout moved: read the full strip and
///   learn again.
final class ShopStripCache: @unchecked Sendable {
    static let shared = ShopStripCache()
    static let thumbW = 64, thumbH = 8, blocks = 8
    /// A row is the same when no block (about half a card) has a mean per-pixel difference
    /// (0...255) this high. One new name changes its block by far more; shimmer stays below.
    static let sameBlockDiff = 8
    /// Larger delta required to treat a multi-card change as a full reroll (clears marks immediately),
    /// preventing shimmer/hover/pulse noise from blinking the whole shop to empty.
    static let rerollBlockDiff = 16
    /// Delta required to drop a single bought card's highlight on the first moving frame without
    /// triggering on 4/5-cost card shimmer animations.
    static let buyBlockDiff = 26

    enum Check { case unchanged([BoardOcrLine]), moving([BoardOcrLine]), settled }

    private let lock = NSLock()
    private var readThumb: [UInt8] = []
    private var seenThumb: [UInt8] = []
    private var seenSeq = -1
    private var lines: [BoardOcrLine] = []
    /// Thumbnail columns compared between frames: under each name, plus each card slot that had
    /// no name (an empty or still-flipping card), so a card appearing there is noticed too.
    private var columns: [Range<Int>] = []
    /// Only the columns under names: a roll changes most of these.
    private var nameCols: [Range<Int>] = []
    /// Card names take up to a second to sharpen after a flip ("Yuoera", "Yunars", "Yunara"),
    /// slower than the row looks settled: a changed read is read once more after this, up to
    /// `maxConfirms` times while the names keep changing.
    private var confirmAt: Date?
    private var confirms = 0
    private var confirming = false
    static let confirmDelay: TimeInterval = 0.35
    static let maxConfirms = 4
    private var lastCheck = Date.distantPast
    /// The stream frame the last read looked at, and the strip size then: a read of the same
    /// frame can only give the same names, so it returns them without copying the strip again.
    private var checkedSeq = -1
    private var checkedSize = (0, 0)
    private var checkedLines: [BoardOcrLine] = []
    /// Names area as fractions of the strip; nil until learned.
    private(set) var band: StripArea?

    static func thumbnail(_ image: CGImage) -> [UInt8] {
        var pixels = [UInt8](repeating: 0, count: thumbW * thumbH)
        guard let ctx = CGContext(data: &pixels, width: thumbW, height: thumbH, bitsPerComponent: 8,
                                  bytesPerRow: thumbW, space: CGColorSpaceCreateDeviceGray(),
                                  bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return [] }
        ctx.interpolationQuality = .medium
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: thumbW, height: thumbH))
        return pixels
    }

    /// Compares the columns under each name of the last read (a roll or a buy changes those;
    /// board scenery and card shine beside them do not count), or, with no names yet, the whole
    /// row in blocks of about half a card.
    static func same(_ a: [UInt8], _ b: [UInt8], columns: [Range<Int>], threshold: Int = sameBlockDiff) -> Bool {
        guard !a.isEmpty, a.count == b.count else { return false }
        let blockW = thumbW / blocks
        let spans = columns.isEmpty ? (0..<blocks).map { ($0 * blockW)..<(($0 + 1) * blockW) } : columns
        // Each span is compared after taking out its mean, so the low-HP red pulse and other
        // whole-screen brightness shifts do not count as a change; new names still do.
        for span in spans where !span.isEmpty {
            let count = span.count * thumbH
            var sumA = 0, sumB = 0
            for y in 0..<thumbH {
                for x in span {
                    sumA += Int(a[y * thumbW + x])
                    sumB += Int(b[y * thumbW + x])
                }
            }
            let shift = (sumA - sumB) / count
            var total = 0
            for y in 0..<thumbH {
                for x in span {
                    total += abs(Int(a[y * thumbW + x]) - Int(b[y * thumbW + x]) - shift)
                }
            }
            if total / count >= threshold { return false }
        }
        return true
    }

    /// Thumbnail columns under each name line, for an area of the strip.
    static func nameColumns(_ lines: [BoardOcrLine], area: StripArea) -> [Range<Int>] {
        lines.filter(isShopName).compactMap { line in
            let toCol = { (x: Double) -> Int in
                let local = ((x - shopNamesBox.x) / shopNamesBox.w - area.x0) / (area.x1 - area.x0)
                return min(thumbW, max(0, Int((local * Double(thumbW)).rounded())))
            }
            let span = toCol(line.x)..<toCol(line.x + line.w)
            return span.isEmpty ? nil : span
        }
    }

    /// Columns for the card slots with no name under them. With the area learned across the five
    /// cards (`namesBand`), each card is a fifth of it and its name starts near its left edge;
    /// otherwise only the gaps between the first and last name (beyond them is board scenery).
    static func emptySlotColumns(_ names: [Range<Int>], area: StripArea) -> [Range<Int>] {
        let overlaps = { (r: Range<Int>) in names.contains { $0.overlaps(r) } }
        if area.x0 > 0 || area.x1 < 1 {
            let slotW = Double(thumbW) / 5
            return (0..<5).compactMap { i -> Range<Int>? in
                let start = Double(i) * slotW
                let slot = Int(start)..<min(thumbW, Int(start + slotW))
                if overlaps(slot) { return nil }
                let col = Int(start + 0.05 * slotW)..<Int(start + 0.6 * slotW)
                return col.isEmpty ? nil : col
            }
        }
        guard let first = names.map(\.lowerBound).min(), let last = names.map(\.upperBound).max() else { return [] }
        let blockW = thumbW / blocks
        return (0..<blocks).compactMap { b -> Range<Int>? in
            let block = (b * blockW)..<((b + 1) * blockW)
            return block.lowerBound >= first && block.upperBound <= last && !overlaps(block) ? block : nil
        }
    }

    /// `seq` numbers the stream's frames: "holding still" needs a newer frame that looks the same,
    /// not the same frame read twice (reads come faster than frames).
    func check(_ thumb: [UInt8], seq: Int, size: (Int, Int)) -> Check {
        lock.lock(); defer { lock.unlock() }
        lastCheck = Date()
        checkedSeq = seq
        checkedSize = size
        checkedLines = lines
        // Compare occupied name columns with `sameBlockDiff`, and empty slots with `rerollBlockDiff`
        // so combat VFX shining through an already-bought empty slot doesn't re-trigger Vision OCR.
        let namesSame = Self.same(thumb, readThumb, columns: nameCols.isEmpty ? columns : nameCols, threshold: Self.sameBlockDiff)
        let emptyCols = columns.dropFirst(nameCols.count)
        let emptySame = emptyCols.isEmpty || Self.same(thumb, readThumb, columns: Array(emptyCols), threshold: Self.rerollBlockDiff)
        if namesSame && emptySame {
            if let at = confirmAt, Date() >= at {
                confirmAt = nil
                confirming = true
                return .settled
            }
            return .unchanged(lines)
        }
        // Read now; `store` records the new names (a failed read keeps the last ones).
        confirming = false
        if seq != seenSeq && Self.same(thumb, seenThumb, columns: columns) { return .settled }
        if seq != seenSeq {
            seenThumb = thumb
            seenSeq = seq
        }
        // Most names changed strongly: a real reroll. Clear old marks immediately so they don't
        // sit on the new cards. Requiring `rerollBlockDiff` avoids blinking to empty on shimmer.
        let strongChanged = nameCols.filter {
            !Self.same(thumb, readThumb, columns: [$0], threshold: Self.rerollBlockDiff)
        }.count
        if nameCols.count >= 3 && strongChanged * 2 > nameCols.count {
            checkedLines = []
            return .moving([])
        }
        // Single/two-card buy: drop the bought card's highlight immediately on the first frame
        // instead of waiting for settle + OCR, while ignoring 4/5-cost card shimmer.
        if strongChanged > 0 {
            let area = band ?? .whole
            var droppedAny = false
            let remaining = lines.filter { line in
                guard isShopName(line),
                      let col = Self.nameColumns([line], area: area).first else { return true }
                let bought = !Self.same(thumb, readThumb, columns: [col], threshold: Self.buyBlockDiff)
                if bought { droppedAny = true }
                return !bought
            }
            if droppedAny {
                checkedLines = remaining
                return .moving(remaining)
            }
        }
        return .moving(lines)
    }

    /// Vision now and then drops a name it read fine a moment ago (more so while another card is
    /// still flipping). A name of the last read whose column has not changed since, and that no new
    /// line covers, is still on its card: keep it.
    func keepingUnchanged(_ fresh: [BoardOcrLine], thumb: [UInt8], area: StripArea) -> [BoardOcrLine] {
        lock.lock(); defer { lock.unlock() }
        let freshCols = Self.nameColumns(fresh, area: area)
        var out = fresh
        for line in lines where isShopName(line) {
            guard let col = Self.nameColumns([line], area: area).first,
                  !freshCols.contains(where: { $0.overlaps(col) }),
                  Self.same(thumb, readThumb, columns: [col]) else { continue }
            out.append(line)
        }
        return out
    }

    /// Vision occasionally returns no shop names on an unchanged shop (e.g. cursor/effect overlap
    /// leaving only stray cost digits or upper trait text). Keep the last names when the occupied
    /// card columns did not meaningfully change, avoiding `shop []` blinks.
    func keepPreviousOnTransientEmpty(_ fresh: [BoardOcrLine], thumb: [UInt8]) -> (lines: [BoardOcrLine], restored: Bool) {
        lock.lock(); defer { lock.unlock() }
        let freshNames = fresh.filter { isShopName($0) && $0.y >= 0.960 }
        guard freshNames.isEmpty, !lines.isEmpty, !readThumb.isEmpty else { return (fresh, false) }
        if Self.same(thumb, readThumb, columns: nameCols.isEmpty ? columns : nameCols, threshold: Self.rerollBlockDiff) {
            return (lines, true)
        }
        return (fresh, false)
    }

    func store(_ thumb: [UInt8], lines: [BoardOcrLine], band: StripArea?) {
        lock.lock()
        // A read after the row moved starts a new count; a confirming read continues it.
        confirms = confirming ? confirms : 0
        confirming = false
        let newNames = lines.filter(isShopName).map(\.text) != self.lines.filter(isShopName).map(\.text)
        if newNames && confirms < Self.maxConfirms {
            confirms += 1
            confirmAt = Date().addingTimeInterval(Self.confirmDelay)
        } else {
            confirmAt = nil
        }
        readThumb = thumb
        seenThumb = []
        seenSeq = -1
        self.lines = lines
        checkedLines = lines
        // Nil after a read that found no names area: the next read then takes the whole strip again
        // instead of staying on an area the names may have left.
        self.band = band
        let activeBand = self.band ?? .whole
        nameCols = Self.nameColumns(lines, area: activeBand)
        columns = nameCols + Self.emptySlotColumns(nameCols, area: activeBand)
        lock.unlock()
    }

    /// What the last read gave, when it looked at frame `seq` (the stream has no newer one).
    func linesIfChecked(seq: Int) -> (lines: [BoardOcrLine], size: (Int, Int))? {
        lock.lock(); defer { lock.unlock() }
        guard seq == checkedSeq, !readThumb.isEmpty else { return nil }
        lastCheck = Date()
        return (checkedLines, checkedSize)
    }

    func currentBand() -> StripArea? {
        lock.lock(); defer { lock.unlock() }
        return band
    }

    /// The shop names as the shop watcher last read them, while it is running (it looks every
    /// ~50ms). The board pass takes these instead of reading the same strip a second time.
    func liveLines(maxAge: TimeInterval) -> [BoardOcrLine]? {
        lock.lock(); defer { lock.unlock() }
        guard Date().timeIntervalSince(lastCheck) <= maxAge, !readThumb.isEmpty else { return nil }
        return lines
    }
}

/// A live ScreenCaptureKit stream of the TFT window (at most 1600 wide, scaled on the GPU, at most
/// 12 frames a second: a new shop is seen ~85ms after it shows, still light on WindowServer). The shop strip is cut out only when a read
/// asks for it, so frames nobody reads cost no CPU, and a read never waits for a capture to be
/// set up. (`sourceRect` would stream just the strip, but on the game window it comes back
/// shifted up by ~36px and the names fall off the bottom.)
@available(macOS 14.0, *)
final class ShopStream: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    static let shared = ShopStream()
    private let lock = NSLock()
    private let queue = DispatchQueue(label: "hexforge.shop-stream", qos: .userInitiated)
    private var stream: SCStream?
    private var key = ""
    private var latest: CVPixelBuffer?
    private var latestSeq = 0
    private var latestAt = Date.distantPast
    private var startedAt = Date.distantPast
    /// A stream that brought no frame this long after its start never will: start it again.
    private static let firstFrameTimeout: TimeInterval = 3.0

    /// The shop strip of the newest frame for this window, starting (or restarting) the stream
    /// when needed. Once running for this window, keeps serving frames even after `cachedFilter`
    /// expires (since `captureWindowOrDisplay` reuses live stream frames instead of refreshing it).
    func strip(windowID: UInt32, cached: CaptureCache.CachedFilter?) -> (image: CGImage, seq: Int)? {
        let wanted = cached.map { "\(windowID)|\($0.width)x\($0.height)" }
        lock.lock()
        let silent = latest == nil && Date().timeIntervalSince(startedAt) > Self.firstFrameTimeout
        let running = stream != nil && !silent && (wanted.map { key == $0 } ?? key.hasPrefix("\(windowID)|"))
        let pixels = latest
        let seq = latestSeq
        lock.unlock()
        guard running else {
            if let cached, let wanted {
                start(wanted, cached: cached)
            }
            return nil
        }
        guard let pixels, let image = Self.copyStrip(pixels, box: shopNamesBox) else { return nil }
        return (image, seq)
    }

    /// The newest frame's number when the stream runs for this window, without copying anything.
    func latestSeq(windowID: UInt32, cached: CaptureCache.CachedFilter?) -> Int? {
        let wanted = cached.map { "\(windowID)|\($0.width)x\($0.height)" }
        lock.lock(); defer { lock.unlock() }
        let matches = wanted.map { key == $0 } ?? key.hasPrefix("\(windowID)|")
        return stream != nil && matches && latest != nil ? latestSeq : nil
    }

    func isRunning(windowID: UInt32) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return stream != nil && key.hasPrefix("\(windowID)|") && latest != nil
    }

    /// Latest raw pixel buffer when the stream is fresh, so callers can copy only their sub-regions
    /// without allocating a full 1600px BGRA copy.
    func latestBuffer(windowID: UInt32, maxAge: TimeInterval) -> CVPixelBuffer? {
        lock.lock()
        let pixels = key.hasPrefix("\(windowID)|") && Date().timeIntervalSince(latestAt) <= maxAge ? latest : nil
        lock.unlock()
        return pixels
    }

    /// The whole newest frame, when the stream runs for this window and is fresh. The board pass
    /// uses it instead of a one-off screenshot (each of those sets up a capture of its own).
    func frame(windowID: UInt32, maxAge: TimeInterval) -> CGImage? {
        guard let pixels = latestBuffer(windowID: windowID, maxAge: maxAge) else { return nil }
        return Self.copyRegion(pixels, box: CropBox(x: 0, y: 0, w: 1, h: 1))
    }

    /// Copy only a normalized sub-region out of a BGRA frame (e.g. ~250KB instead of 6.4MB).
    static func copyRegion(_ pixels: CVPixelBuffer, box: CropBox) -> CGImage? {
        copyStrip(pixels, box: box)
    }

    /// Copy a 16:9 UI-centered sub-region out of a BGRA frame without copying the full frame.
    static func copyUiCenteredRegion(_ pixels: CVPixelBuffer, box: CropBox) -> CGImage? {
        let imgW = Double(CVPixelBufferGetWidth(pixels))
        let imgH = Double(CVPixelBufferGetHeight(pixels))
        guard imgW > 0, imgH > 0 else { return nil }
        let uiW = min(imgW, imgH * (16.0 / 9.0))
        let uiH = min(imgH, imgW * (9.0 / 16.0))
        let uiLeft = (imgW - uiW) * 0.5
        let uiTop = (imgH - uiH) * 0.5
        let fullBox = CropBox(
            x: (uiLeft + box.x * uiW) / imgW,
            y: (uiTop + box.y * uiH) / imgH,
            w: (box.w * uiW) / imgW,
            h: (box.h * uiH) / imgH
        )
        return copyStrip(pixels, box: fullBox)
    }

    /// Copy only the strip's bytes out of a BGRA frame (~250KB instead of the whole frame).
    private static func copyStrip(_ pixels: CVPixelBuffer, box: CropBox) -> CGImage? {
        CVPixelBufferLockBaseAddress(pixels, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixels, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddress(pixels) else { return nil }
        let frameW = CVPixelBufferGetWidth(pixels), frameH = CVPixelBufferGetHeight(pixels)
        let rowBytes = CVPixelBufferGetBytesPerRow(pixels)
        let x0 = max(0, Int(box.x * Double(frameW))), y0 = max(0, Int(box.y * Double(frameH)))
        let w = min(frameW - x0, Int(box.w * Double(frameW))), h = min(frameH - y0, Int(box.h * Double(frameH)))
        guard w > 1, h > 1 else { return nil }
        var data = Data(count: w * h * 4)
        data.withUnsafeMutableBytes { (dst: UnsafeMutableRawBufferPointer) in
            for row in 0..<h {
                let src = base.advanced(by: (y0 + row) * rowBytes + x0 * 4)
                dst.baseAddress!.advanced(by: row * w * 4).copyMemory(from: src, byteCount: w * 4)
            }
        }
        guard let provider = CGDataProvider(data: data as CFData) else { return nil }
        return CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                       space: CGColorSpaceCreateDeviceRGB(),
                       bitmapInfo: CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    private func start(_ wanted: String, cached: CaptureCache.CachedFilter) {
        stop()
        // The same size as the board pass's screenshots (at most 1600 wide), so the board pass
        // can read these frames with no loss of detail and skip its own captures.
        let scale = min(1.0, 1600.0 / Double(max(1, cached.width)))
        let config = SCStreamConfiguration()
        config.width = max(2, (Int(Double(cached.width) * scale) / 2) * 2)
        config.height = max(2, (Int(Double(cached.height) * scale) / 2) * 2)
        config.scalesToFit = true
        config.minimumFrameInterval = CMTime(value: 1, timescale: 12)
        config.queueDepth = 3
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = false
        let newStream = SCStream(filter: cached.filter, configuration: config, delegate: self)
        do {
            try newStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        } catch {
            return
        }
        lock.lock()
        stream = newStream
        key = wanted
        latest = nil
        startedAt = Date()
        lock.unlock()
        newStream.startCapture { [weak self] error in
            guard error != nil else { return }
            self?.dropIfCurrent(newStream)
        }
    }

    func stop() {
        lock.lock()
        let old = stream
        stream = nil
        key = ""
        latest = nil
        lock.unlock()
        old?.stopCapture { _ in }
    }

    private func dropIfCurrent(_ s: SCStream) {
        lock.lock()
        if stream === s {
            stream = nil
            key = ""
            latest = nil
        }
        lock.unlock()
    }

    func stream(_ s: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        // Frames with no change come as `.idle` without pixels: keep the last complete one, which
        // is still what the window shows, but count it as a new frame. Once the screen stops
        // moving only these come, and the shop reader needs a newer frame that looks the same to
        // know the row holds still (without one it waited, marks blank, until something moved).
        guard type == .screen,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let rawStatus = attachments.first?[.status] as? Int,
              let status = SCFrameStatus(rawValue: rawStatus) else { return }
        let pixels = status == .complete ? CMSampleBufferGetImageBuffer(sampleBuffer) : nil
        guard pixels != nil || status == .idle else { return }
        lock.lock()
        if stream === s {
            if let pixels { latest = pixels }
            if latest != nil {
                latestSeq += 1
                latestAt = Date()
            }
        }
        lock.unlock()
    }

    func stream(_ s: SCStream, didStopWithError error: Error) {
        dropIfCurrent(s)
    }
}

/// Read the shop names from the live strip stream. Vision runs only when the strip's pixels
/// changed (a roll or a buy). Reuses the window filter the board pass resolved; until that
/// exists, or while the stream starts, it fails fast and the caller retries.
@_cdecl("hexforge_capture_shop_ocr")
public func hexforge_capture_shop_ocr(_ windowId: UInt32, _ langC: UnsafePointer<CChar>?, _ lastSeq: Int64) -> UnsafeMutablePointer<CChar>? {
    let startTime = Date()
    let language = ScreenLanguage.named(langC)
    let shortNames = language.shortNames != nil
    func failure(_ message: String) -> UnsafeMutablePointer<CChar>? {
        encodeBoardOcrOutput(BoardOcrOutput(
            ok: false, error: message, lines: [], portrait_patches: [],
            image_width: 0, image_height: 0,
            elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
        ))
    }
    guard #available(macOS 14.0, *) else { return failure("Shop capture needs macOS 14") }
    let cached = CaptureCache.shared.getFilter(windowID: windowId, allowDisplayFallback: false)
    if cached == nil && !ShopStream.shared.isRunning(windowID: windowId) {
        return failure("No TFT window filter yet")
    }
    let cache = ShopStripCache.shared
    // The watcher asks ~20 times a second and the stream brings ~12 frames: if the caller already
    // holds this exact frame's result, skip JSON encoding the full line list altogether.
    if let seq = ShopStream.shared.latestSeq(windowID: windowId, cached: cached),
       let last = cache.linesIfChecked(seq: seq) {
        if lastSeq >= 0 && Int64(seq) == lastSeq {
            return strdup("{\"ok\":true,\"unchanged\":true,\"seq\":\(seq),\"lines\":[],\"portrait_patches\":[],\"image_width\":0,\"image_height\":0,\"elapsed_ms\":0}")
        }
        return encodeBoardOcrOutput(BoardOcrOutput(
            ok: true, error: nil, lines: last.lines, portrait_patches: [],
            seq: seq,
            image_width: last.size.0, image_height: last.size.1,
            elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
        ))
    }
    guard let (strip, seq) = ShopStream.shared.strip(windowID: windowId, cached: cached) else {
        return failure("Shop stream starting")
    }
    let band = cache.currentBand()
    let region = band ?? StripArea.whole
    guard let bandImage = cropStripBand(strip, region) else { return failure("Shop strip crop failed") }
    let thumb = ShopStripCache.thumbnail(bandImage)
    var lines: [BoardOcrLine] = []
    switch cache.check(thumb, seq: seq, size: (strip.width, strip.height)) {
    case .unchanged(let last):
        lines = last
    case .moving(let last):
        // Mid-roll, the cards are still flipping in: keep the last names until the row holds
        // still (clearing here would make the marks blink whenever anything moves).
        lines = last
    case .settled:
        do {
            // `.accurate`: `.fast` drops or garbles names ("Renata Glasc", "Zoe").
            lines = shortNames ? try readShortNames(strip, region, language) : try readShopBand(bandImage, region, language)
            if let band, lines.filter(isShopName).count >= 2 {
                lines = cache.keepingUnchanged(lines, thumb: thumb, area: band)
            }
            if shortNames, let band {
                lines = try addMissedShopNames(to: lines, strip: strip, language: language, cards: band)
            }
            var learned = band
            if band == nil || lines.filter(isShopName).count < 2 {
                // First read, or the names left the band: read the whole strip and learn the band.
                if band != nil, let full = cropStripBand(strip, .whole) {
                    lines = try readShopBand(full, .whole, language)
                }
                if shortNames { lines = try addMissedShopNames(to: lines, strip: strip, language: language) }
                learned = namesBand(lines)
            }
            let (finalLines, restored) = cache.keepPreviousOnTransientEmpty(lines, thumb: thumb)
            lines = finalLines
            if restored, learned == nil {
                learned = band
            }
            let storedThumb = learned.flatMap { cropStripBand(strip, $0) }.map(ShopStripCache.thumbnail) ?? thumb
            cache.store(storedThumb, lines: lines, band: learned)
        } catch {
            return failure(error.localizedDescription)
        }
    }
    return encodeBoardOcrOutput(BoardOcrOutput(
        ok: true, error: nil, lines: lines, portrait_patches: [],
        seq: seq,
        image_width: strip.width, image_height: strip.height,
        elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
    ))
}

/// A part of the shop strip, edges as fractions of its width and height.
struct StripArea {
    var x0 = 0.0, x1 = 1.0, y0 = 0.0, y1 = 1.0
    static let whole = StripArea()
}

private func cropStripBand(_ strip: CGImage, _ area: StripArea) -> CGImage? {
    let w = Double(strip.width), h = Double(strip.height)
    let left = Int(area.x0 * w), top = Int(area.y0 * h)
    let right = min(strip.width, Int((area.x1 * w).rounded(.up)))
    let bottom = min(strip.height, Int((area.y1 * h).rounded(.up)))
    return strip.cropping(to: CGRect(x: left, y: top, width: max(2, right - left), height: max(2, bottom - top)))
}

/// OCR an area of the strip; line boxes come back in whole-window units.
private func readShopBand(_ image: CGImage, _ area: StripArea, _ language: ScreenLanguage, lane: Ocr.Lane = .realtime) throws -> [BoardOcrLine] {
    let box = CropBox(x: shopNamesBox.x + area.x0 * shopNamesBox.w, y: shopNamesBox.y + area.y0 * shopNamesBox.h,
                      w: (area.x1 - area.x0) * shopNamesBox.w, h: (area.y1 - area.y0) * shopNamesBox.h)
    var lines: [BoardOcrLine] = []
    try runVisionOnCroppedStrip(image, box: box, languages: language.shopVision, fast: false,
                                usesLanguageCorrection: false, lane: lane, out: &lines)
    return lines
}

/// Short names are misread in the thin names row ("사미라" as "리머Y") and right in the whole
/// height of the strip: read that, and keep what is in the row.
private func readShortNames(_ strip: CGImage, _ area: StripArea, _ language: ScreenLanguage) throws -> [BoardOcrLine] {
    let tall = StripArea(x0: area.x0, x1: area.x1)
    guard let image = cropStripBand(strip, tall) else { return [] }
    let row = (shopNamesBox.y + area.y0 * shopNamesBox.h)...(shopNamesBox.y + area.y1 * shopNamesBox.h)
    return try readShopBand(image, tall, language).filter { row.contains($0.y + $0.h / 2) }
}

private func isShopName(_ line: BoardOcrLine) -> Bool {
    line.text.filter(\.isLetter).count >= 3 || ScreenLanguage.all.contains { $0.hasShortNameLetters(line.text) }
}

/// Vision skips one-syllable names ("멜") in the wide strip but reads them in a crop of one
/// card: look again at each card with no name. The names found tell where the cards are. `cards` is
/// the learned area, five cards wide once it leaves out the scenery.
func addMissedShopNames(to read: [BoardOcrLine], strip: CGImage, language: ScreenLanguage, cards: StripArea? = nil, lane: Ocr.Lane = .realtime) throws -> [BoardOcrLine] {
    // A lone syllable read with little confidence is often a lookalike ("멯"): look at that card again
    let unsure = read.filter { $0.confidence < 0.45 && $0.text.filter(language.isShortName).count == 1 }
    let lines = read.filter { line in !unsure.contains { $0.x == line.x && $0.y == line.y } }
    let names = lines.filter { language.hasShortNameLetters($0.text) }
    guard let lowest = names.map(\.y).max() else { return read }
    let row = names.filter { $0.y >= lowest - 0.025 }.sorted { $0.x < $1.x }
    let middle = row.map { $0.y + $0.h / 2 }.reduce(0, +) / Double(row.count)
    let gaps = zip(row.dropFirst(), row).map { $0.x - $1.x }.filter { $0 > 0.03 }
    let learned = cards.flatMap { $0.x0 > 0 || $0.x1 < 1 ? ($0.x1 - $0.x0) * shopNamesBox.w / 5 : nil }
    // Wider than any card: the names found have missing ones between them
    guard let spacing = learned ?? gaps.min(), spacing < 0.13 else { return read }

    let first = row[0].x
    let last = Int(((row[row.count - 1].x - first) / spacing).rounded())
    guard last <= 4 else { return read }
    var out = lines
    for place in (last - 4)...4 {
        let x = first + Double(place) * spacing
        if row.contains(where: { abs($0.x - x) < spacing / 2 }) { continue }
        let left = (x - 0.05 * spacing - shopNamesBox.x) / shopNamesBox.w
        let right = left + 0.98 * spacing / shopNamesBox.w
        let area = StripArea(x0: left, x1: right)
        guard left >= 0, right <= 1, let card = cropStripBand(strip, area) else { continue }
        // The traits are above the name, the cost to its right
        out += try readShopBand(card, area, language, lane: lane).filter {
            language.hasShortNameLetters($0.text) && abs($0.y + $0.h / 2 - middle) < 0.012
        }
    }
    return out + unsure.filter { line in !out.contains { language.hasShortNameLetters($0.text) && abs($0.x - line.x) < spacing / 2 } }
}

/// The area of the names: the lowest text row of the strip (trait rows sit above it). With names
/// on the first and last card it also spans just the cards, from the first name to the end of the last card
/// (the card spacing is measured between neighbouring names); otherwise the full width.
private func namesBand(_ lines: [BoardOcrLine]) -> StripArea? {
    let names = lines.filter(isShopName)
    guard let lowest = names.map(\.y).max() else { return nil }
    // Champion names sit in the lower half of the shop strip; the upper half holds trait labels.
    // Ignore reads that only caught trait rows after a window resize or transition.
    guard lowest >= shopNamesBox.y + shopNamesBox.h * 0.45 else { return nil }
    let row = names.filter { $0.y >= lowest - 0.025 }
    let localY = { (y: Double) in (y - shopNamesBox.y) / shopNamesBox.h }
    let localX = { (x: Double) in (x - shopNamesBox.x) / shopNamesBox.w }
    var area = StripArea.whole
    area.y0 = max(0, localY(row.map(\.y).min() ?? lowest) - 0.15)
    area.y1 = min(1, localY(row.map { $0.y + $0.h }.max() ?? lowest) + 0.15)
    let xs = row.map(\.x).sorted()
    if xs.count >= 4 {
        let gaps = zip(xs.dropFirst(), xs).map { $0 - $1 }.filter { $0 > 0.03 }
        // Only when the first and last names sit on the first and last card (4 cards apart): a
        // bought card at either end would otherwise drop that slot from the area for good.
        if let pitch = gaps.min(), ((xs[xs.count - 1] - xs[0]) / pitch).rounded() == 4 {
            area.x0 = max(0, localX(xs[0] - 0.05 * pitch))
            area.x1 = min(1, localX(xs[xs.count - 1] + 0.95 * pitch))
        }
    }
    return area
}

/// The overlay stopped marking the shop: release the strip stream.
@_cdecl("hexforge_stop_shop_stream")
public func hexforge_stop_shop_stream() {
    if #available(macOS 14.0, *) {
        ShopStream.shared.stop()
    }
}
