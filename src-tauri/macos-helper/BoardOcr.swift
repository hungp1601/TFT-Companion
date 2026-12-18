import Foundation
import CoreGraphics
import Vision
import CoreMedia
@preconcurrency import ScreenCaptureKit

// ── TFT Board Capture OCR (for Overlay Team Builder) ─────────────────────────

private struct BoardOcrLine: Codable {
    let text: String
    let x: Double
    let y: Double
    let w: Double
    let h: Double
    let confidence: Float
}

private struct DamageMeterRow: Codable {
    let text: String
    let x: Double
    let y: Double
    let h: Double
    /// Base64 8x8 RGB (192 bytes) of the unit portrait; empty when the slot looked blank.
    let patch: String
}

private struct BoardOcrOutput: Codable {
    let ok: Bool
    let error: String?
    let lines: [BoardOcrLine]
    let portrait_patches: [String]
    /// Base64 RGB (AUGMENT_STRIP_W x AUGMENT_STRIP_H) of the picked-augment icon strip at the
    /// top-left corner of the board; nil when not captured this tick.
    var augment_strip: String? = nil
    /// Numbers read in the right-hand sidebar, each with the portrait fingerprint just left of it.
    /// Rust keeps them only under the Damage Meter's "Damage Dealt" header (see `unit_damage`).
    var damage_rows: [DamageMeterRow] = []
    let image_width: Int
    let image_height: Int
    let elapsed_ms: Int
}

private func encodeBoardOcrOutput(_ out: BoardOcrOutput) -> UnsafeMutablePointer<CChar>? {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(out),
          let str = String(data: data, encoding: .utf8) else {
        return strdup("{\"ok\":false,\"error\":\"JSON encode failed\",\"lines\":[],\"portrait_patches\":[],\"image_width\":0,\"image_height\":0,\"elapsed_ms\":0}")
    }
    return strdup(str)
}

/// 8x8 RGB fingerprint (base64, 192 bytes) of a portrait crop; nil for a dark or flat slot.
private func portraitFingerprint8x8(_ cropped: CGImage) -> String? {
    var rgba = [UInt8](repeating: 0, count: 8 * 8 * 4)
    let drawn: Bool = rgba.withUnsafeMutableBytes { buf in
        guard let ptr = buf.baseAddress,
              let ctx = CGContext(
                  data: ptr,
                  width: 8,
                  height: 8,
                  bitsPerComponent: 8,
                  bytesPerRow: 8 * 4,
                  space: CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return false }
        ctx.interpolationQuality = .medium
        ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: 8, height: 8))
        return true
    }
    guard drawn else { return nil }

    var sumLuma = 0.0
    var sumSq = 0.0
    var rgb = [UInt8](repeating: 0, count: 8 * 8 * 3)
    for i in 0..<64 {
        let r = rgba[i * 4]
        let g = rgba[i * 4 + 1]
        let b = rgba[i * 4 + 2]
        rgb[i * 3] = r
        rgb[i * 3 + 1] = g
        rgb[i * 3 + 2] = b
        let luma = 0.299 * Double(r) + 0.587 * Double(g) + 0.114 * Double(b)
        sumLuma += luma
        sumSq += luma * luma
    }
    let mean = sumLuma / 64.0
    let variance = (sumSq / 64.0) - (mean * mean)
    if mean < 22.0 || variance < 180.0 {
        return nil
    }
    return Data(rgb).base64EncodedString()
}

/// Bare damage figures as the Damage Meter prints them: "967", "1.666" (vi), "1,666" (en).
private func looksLikeDamageNumber(_ text: String) -> Bool {
    let t = text.trimmingCharacters(in: .whitespaces)
    guard !t.isEmpty, t.count <= 7, let first = t.first, first.isNumber else { return false }
    return t.allSatisfy { $0.isASCII && ($0.isNumber || $0 == "." || $0 == ",") }
}

/// Damage Meter rows (expanded panel): a 46px portrait frame (at 2560x1440) ends ~10px left of each
/// damage number, its center ~6px below the number's center. The 4px inset drops the cost frame;
/// matching stays right with the crop off by up to 2px.
private func extractDamageMeterRows(_ image: CGImage, sidebarLines: [BoardOcrLine]) -> [DamageMeterRow] {
    let imgW = Double(image.width)
    let imgH = Double(image.height)
    let uiH = min(imgH, imgW * (9.0 / 16.0))
    let size = 0.032 * uiH
    let gap = 0.0069 * uiH
    let inset = 0.0028 * uiH
    // Meter closed or on another tab: skip the crops (and the base64 Rust would only discard).
    let headerVisible = sidebarLines.contains { line in
        // Vision may emit decomposed diacritics: fold them before matching
        let t = line.text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        // "Gây Ra" also comes back as "Gầy Ka" on small windows
        return t.contains("thuong gay") || t.contains("gay ra") || t.contains("dealt")
    }
    guard headerVisible else { return [] }
    var rows: [DamageMeterRow] = []
    for line in sidebarLines where looksLikeDamageNumber(line.text) {
        let right = line.x * imgW - gap
        let centerY = (line.y + line.h * 0.5) * imgH + 0.0042 * uiH
        let rect = CGRect(
            x: right - size + inset,
            y: centerY - size * 0.5 + inset,
            width: size - inset * 2,
            height: size - inset * 2
        )
        var patch = ""
        if rect.minX >= 0, rect.minY >= 0, rect.maxX <= imgW, rect.maxY <= imgH,
           let cropped = image.cropping(to: rect),
           let fp = portraitFingerprint8x8(cropped) {
            patch = fp
        }
        rows.append(DamageMeterRow(text: line.text, x: line.x, y: line.y, h: line.h, patch: patch))
    }
    return rows
}

/// Extract 8x8 RGB fingerprints (base64-encoded 192 bytes each) from the right-side
/// TFT Damage Meter portrait column (16:9 HUD safe-frame) to identify fielded champions
/// during combat without OCR text.
private func extractDamageMeterPortraitPatches(_ image: CGImage) -> [String] {
    var patches: [String] = []

    // Standard TFT 16:9 Damage Meter portrait column (left of lobby HP sidebar)
    let startY = 0.245
    let rowPitch = 0.0445
    let boxX = 0.786
    let boxW = 0.025
    let boxH = 0.039

    for row in 0..<10 {
        let box = CropBox(x: boxX, y: startY + Double(row) * rowPitch, w: boxW, h: boxH)
        guard let cropped = cropUiCentered(image, box: box),
              let patch = portraitFingerprint8x8(cropped) else { continue }
        patches.append(patch)
    }
    return patches
}

// Picked-augment icons sit on a dark plate at the top-left corner of the player's board, centered
// around x=0.266, y=0.228 of the 16:9 frame (one ~0.0195-wide icon per augment, newest on the right).
let AUGMENT_STRIP_W = 200
let AUGMENT_STRIP_H = 78
private let augmentStripBox = CropBox(x: 0.226, y: 0.198, w: 0.078, h: 0.054)

private final class AugmentStripThrottle: @unchecked Sendable {
    static let shared = AugmentStripThrottle()
    private let lock = NSLock()
    private var last = Date.distantPast
    func shouldCapture(now: Date, minInterval: TimeInterval) -> Bool {
        lock.lock(); defer { lock.unlock() }
        if now.timeIntervalSince(last) < minInterval { return false }
        last = now
        return true
    }
}

/// Crop the picked-augment icon strip and return it as base64 RGB at a fixed size.
private func extractAugmentStrip(_ image: CGImage) -> String? {
    guard let cropped = cropUiCentered(image, box: augmentStripBox) else { return nil }
    let w = AUGMENT_STRIP_W, h = AUGMENT_STRIP_H
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    let ok: Bool = rgba.withUnsafeMutableBytes { buf in
        guard let ptr = buf.baseAddress,
              let ctx = CGContext(
                  data: ptr, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                  space: CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else { return false }
        ctx.interpolationQuality = .high
        ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: w, height: h))
        return true
    }
    guard ok else { return nil }
    var rgb = [UInt8](repeating: 0, count: w * h * 3)
    for i in 0..<(w * h) {
        rgb[i * 3] = rgba[i * 4]
        rgb[i * 3 + 1] = rgba[i * 4 + 1]
        rgb[i * 3 + 2] = rgba[i * 4 + 2]
    }
    return Data(rgb).base64EncodedString()
}

private func downscaleForOcr(_ image: CGImage, maxWidth: Int) -> CGImage {
    guard image.width > maxWidth, maxWidth > 0 else { return image }
    let scale = Double(maxWidth) / Double(image.width)
    let newW = maxWidth
    let newH = max(1, Int((Double(image.height) * scale).rounded()))
    guard let cs = image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB),
          let ctx = CGContext(
              data: nil,
              width: newW,
              height: newH,
              bitsPerComponent: 8,
              bytesPerRow: 0,
              space: cs,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
          ) else {
        return image
    }
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: newW, height: newH))
    return ctx.makeImage() ?? image
}

private final class BoardOcrFastCache: @unchecked Sendable {
    static let shared = BoardOcrFastCache()
    private let lock = NSLock()
    // Per-strip cache (0: top stage/opponent, 1: bottom-left lv/xp, 2: bottom-center gold,
    // 3: bottom shop champion names, 4: right lobby HP)
    private var stripHashes: [UInt64] = [0, 0, 0, 0, 0]
    private var stripLines: [[BoardOcrLine]] = [[], [], [], [], []]
    private var stripLastRunAt: [Date] = [.distantPast, .distantPast, .distantPast, .distantPast, .distantPast]
    private var lastPatchesAt: Date = .distantPast
    private var lastPatches: [String] = []
    /// Damage Meter rows cropped from the same frame strip 4's cached OCR lines came from: pairing
    /// cached numbers with a newer frame's portraits would mismatch them while the meter re-sorts.
    private var damageRows: [DamageMeterRow] = []
    private var cacheContextKey: String = ""

    func syncContext(_ key: String) {
        lock.lock()
        if cacheContextKey != key {
            cacheContextKey = key
            stripHashes = [0, 0, 0, 0, 0]
            stripLines = [[], [], [], [], []]
            stripLastRunAt = [.distantPast, .distantPast, .distantPast, .distantPast, .distantPast]
            lastPatchesAt = .distantPast
            lastPatches = []
            damageRows = []
        }
        lock.unlock()
    }

    func lookupPatches(minInterval: TimeInterval, now: Date) -> [String]? {
        lock.lock()
        defer { lock.unlock() }
        if lastPatchesAt != .distantPast && now.timeIntervalSince(lastPatchesAt) < minInterval {
            return lastPatches
        }
        return nil
    }

    func storePatches(_ patches: [String], now: Date) {
        lock.lock()
        lastPatches = patches
        lastPatchesAt = now
        lock.unlock()
    }

    func lookupStrip(_ idx: Int, hash: UInt64, minInterval: TimeInterval, now: Date, maxCacheAge: TimeInterval = 1.5) -> [BoardOcrLine]? {
        lock.lock()
        defer { lock.unlock() }
        guard idx >= 0 && idx < stripHashes.count else { return nil }
        let age = now.timeIntervalSince(stripLastRunAt[idx])
        if hash != 0 && hash == stripHashes[idx] && age < maxCacheAge {
            return stripLines[idx]
        }
        if minInterval > 0 && stripLastRunAt[idx] != .distantPast && age < minInterval {
            return stripLines[idx]
        }
        return nil
    }

    func storeDamageRows(_ rows: [DamageMeterRow]) {
        lock.lock()
        damageRows = rows
        lock.unlock()
    }

    func cachedDamageRows() -> [DamageMeterRow] {
        lock.lock()
        defer { lock.unlock() }
        return damageRows
    }

    func storeStrip(_ idx: Int, hash: UInt64, lines: [BoardOcrLine], now: Date) {
        lock.lock()
        if idx >= 0 && idx < stripHashes.count {
            stripHashes[idx] = hash
            stripLines[idx] = lines
            stripLastRunAt[idx] = now
        }
        lock.unlock()
    }
}

private func runVisionOnCroppedStrip(
    _ cropped: CGImage,
    box: CropBox,
    languages: [String],
    fast: Bool,
    usesLanguageCorrection: Bool,
    out: inout [BoardOcrLine]
) throws {
    var localLines: [BoardOcrLine] = []
    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            let bb = obs.boundingBox
            let localX = Double(bb.origin.x)
            let localY = 1.0 - Double(bb.origin.y + bb.size.height)
            localLines.append(BoardOcrLine(
                text: trimmed,
                x: box.x + localX * box.w,
                y: max(0.0, box.y + localY * box.h),
                w: Double(bb.size.width) * box.w,
                h: Double(bb.size.height) * box.h,
                confidence: top.confidence
            ))
        }
    }
    request.recognitionLevel = fast ? .fast : .accurate
    request.usesLanguageCorrection = usesLanguageCorrection
    request.recognitionLanguages = languages
    request.minimumTextHeight = 0.006

    let ocrImg: CGImage
    // Upscale narrow OR short HUD strips (e.g. 1280x720 top stage bar or thin gold/shop band)
    // while skipping tall high-area strips (like the right lobby HP sidebar) to avoid multi-MB CPU upscales.
    let pixelArea = cropped.width * cropped.height
    if !fast && cropped.width > 0 && cropped.height > 0
        && (cropped.height < 160 || cropped.width < 320)
        && pixelArea <= 180_000 {
        let upW = cropped.width * 2
        let upH = cropped.height * 2
        if let ctx = CGContext(
            data: nil,
            width: upW,
            height: upH,
            bitsPerComponent: 8,
            bytesPerRow: upW * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) {
            ctx.interpolationQuality = .high
            ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: upW, height: upH))
            ocrImg = ctx.makeImage() ?? cropped
        } else {
            ocrImg = cropped
        }
    } else {
        ocrImg = cropped
    }

    let handler = VNImageRequestHandler(cgImage: ocrImg, options: [:])
    try handler.perform([request])
    out.append(contentsOf: localLines)
}

private func scanBoardOcrImage(_ image: CGImage, languages: [String], fast: Bool, burst: Bool, useCache: Bool, cacheContext: String, startTime: Date) -> BoardOcrOutput {
    return autoreleasepool {
        var lines: [BoardOcrLine] = []

        if fast {
            if useCache {
                BoardOcrFastCache.shared.syncContext(cacheContext)
            }
            // Background round-tracker mode: 5 targeted HUD strips with pixel-fingerprint caching.
            // Strip 3 (shop) uses `.accurate` with the 2x upscale: `.fast` turns 720p captures of the
            // shop names into noise ("Kayn" -> "lkayh"), which breaks pinned-comp shop marks. The strip
            // is fingerprint-cached, so Vision only runs when the shop actually changes (a roll or buy).
            let hudStrips: [(box: CropBox, useFast: Bool, langs: [String], minInterval: TimeInterval)] = [
                // 0: Top stage badge & opponent banner (short 0.35s throttle so stage flips sync with shop & augment offers)
                (CropBox(x: 0.24, y: 0.00, w: 0.52, h: 0.14), false, ["en-US"], 0.35),
                // 1: Bottom-left level & XP
                (CropBox(x: 0.06, y: 0.78, w: 0.30, h: 0.12), false, languages, 1.2),
                // 2: Bottom-center gold badge (tight crop for crisp 32x16 fingerprint & 2x upscale, instant during roll-downs)
                (CropBox(x: 0.39, y: 0.78, w: 0.15, h: 0.10), false, ["en-US"], 0.0),
                // 3: Bottom shop champion names (generous margin; Rust filters bottom shop row)
                (CropBox(x: 0.20, y: 0.935, w: 0.68, h: 0.065), false, ["en-US"], 0.0),
                // 4: Right lobby HP sidebar (include vi-VN + en-US for Vietnamese player names)
                (CropBox(x: 0.73, y: 0.09, w: 0.27, h: 0.82), false, languages, 1.2),
            ]
            let now = Date()
            let resultsLock = NSLock()
            var stripResults = Array(repeating: [BoardOcrLine](), count: hudStrips.count)
            let sidebarStripIdx = 4
            let shopStripIdx = 3
            var freshDamageRows: [DamageMeterRow] = []
            var firstError: Error? = nil

            DispatchQueue.concurrentPerform(iterations: hudStrips.count) { idx in
                autoreleasepool {
                    let cfg = hudStrips[idx]
                    // The shop watcher already reads this strip ~20 times a second: take its names.
                    if useCache, idx == shopStripIdx, let live = ShopStripCache.shared.liveLines(maxAge: 0.5) {
                        resultsLock.lock()
                        stripResults[idx] = live
                        resultsLock.unlock()
                        return
                    }
                    guard let strip = cropFullNormalized(image, box: cfg.box) else { return }
                    let stripHash = useCache ? computeRegionFingerprint(strip) : 0
                    if useCache,
                       let cached = BoardOcrFastCache.shared.lookupStrip(idx, hash: stripHash, minInterval: cfg.minInterval, now: now) {
                        resultsLock.lock()
                        stripResults[idx] = cached
                        if idx == sidebarStripIdx {
                            freshDamageRows = BoardOcrFastCache.shared.cachedDamageRows()
                        }
                        resultsLock.unlock()
                        return
                    }
                    do {
                        var stripOut: [BoardOcrLine] = []
                        try runVisionOnCroppedStrip(
                            strip,
                            box: cfg.box,
                            languages: cfg.langs,
                            fast: cfg.useFast,
                            usesLanguageCorrection: false,
                            out: &stripOut
                        )
                        let rows: [DamageMeterRow] = idx == sidebarStripIdx
                            ? extractDamageMeterRows(image, sidebarLines: stripOut) : []
                        if useCache {
                            BoardOcrFastCache.shared.storeStrip(idx, hash: stripHash, lines: stripOut, now: now)
                            if idx == sidebarStripIdx {
                                BoardOcrFastCache.shared.storeDamageRows(rows)
                            }
                        }
                        resultsLock.lock()
                        if idx == sidebarStripIdx {
                            freshDamageRows = rows
                        }
                        stripResults[idx] = stripOut
                        resultsLock.unlock()
                    } catch {
                        resultsLock.lock()
                        if firstError == nil {
                            firstError = error
                        }
                        resultsLock.unlock()
                    }
                }
            }

            if let err = firstError {
                let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
                return BoardOcrOutput(
                    ok: false,
                    error: err.localizedDescription,
                    lines: [],
                    portrait_patches: [],
                    image_width: image.width,
                    image_height: image.height,
                    elapsed_ms: elapsed
                )
            }
            for chunk in stripResults {
                lines.append(contentsOf: chunk)
            }
            // Skip portrait extraction during roll-down burst and throttle to 2s otherwise
            let patches: [String]
            if burst {
                patches = []
            } else if let cachedPatches = BoardOcrFastCache.shared.lookupPatches(minInterval: 2.0, now: now) {
                patches = cachedPatches
            } else {
                let fresh = extractDamageMeterPortraitPatches(image)
                BoardOcrFastCache.shared.storePatches(fresh, now: now)
                patches = fresh
            }
            let augmentStrip: String? =
                (!burst && AugmentStripThrottle.shared.shouldCapture(now: now, minInterval: 1.0))
                ? extractAugmentStrip(image) : nil
            let damageRows = freshDamageRows
            let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
            return BoardOcrOutput(
                ok: true,
                error: nil,
                lines: lines,
                portrait_patches: patches,
                augment_strip: augmentStrip,
                damage_rows: damageRows,
                image_width: image.width,
                image_height: image.height,
                elapsed_ms: elapsed
            )
        }

        let ocrImage = downscaleForOcr(image, maxWidth: 1600)

        let request = VNRecognizeTextRequest { req, _ in
            guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
            for obs in observations {
                guard let top = obs.topCandidates(1).first else { continue }
                let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                let bb = obs.boundingBox
                // Convert Vision bottom-left origin to top-left normalized coordinates
                let x = Double(bb.origin.x)
                let y = 1.0 - Double(bb.origin.y + bb.size.height)
                lines.append(BoardOcrLine(
                    text: trimmed,
                    x: x,
                    y: max(0.0, y),
                    w: Double(bb.size.width),
                    h: Double(bb.size.height),
                    confidence: top.confidence
                ))
            }
        }
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = languages
        request.minimumTextHeight = 0.011

        let handler = VNImageRequestHandler(cgImage: ocrImage, options: [:])
        do {
            try handler.perform([request])
        } catch {
            let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
            return BoardOcrOutput(
                ok: false,
                error: error.localizedDescription,
                lines: [],
                portrait_patches: [],
                image_width: ocrImage.width,
                image_height: ocrImage.height,
                elapsed_ms: elapsed
            )
        }

        let patches = extractDamageMeterPortraitPatches(image)
        let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
        return BoardOcrOutput(
            ok: true,
            error: nil,
            lines: lines,
            portrait_patches: patches,
            augment_strip: extractAugmentStrip(image),
            image_width: ocrImage.width,
            image_height: ocrImage.height,
            elapsed_ms: elapsed
        )
    }
}

@_cdecl("hexforge_capture_board_ocr")
public func hexforge_capture_board_ocr(
    _ imagePathC: UnsafePointer<CChar>?,
    _ windowId: UInt32,
    _ langC: UnsafePointer<CChar>?,
    _ fast: Bool,
    _ burst: Bool
) -> UnsafeMutablePointer<CChar>? {
    let startTime = Date()
    let imagePath = imagePathC.map { String(cString: $0) }
    let langStr = langC.map { String(cString: $0) }
    let languages = (langStr == "en") ? ["en-US", "vi-VN"] : ["vi-VN", "en-US"]

    if let path = imagePath, !path.isEmpty {
        guard let img = loadImageFromFile(path) else {
            return encodeBoardOcrOutput(BoardOcrOutput(
                ok: false,
                error: "Could not load image at \(path)",
                lines: [],
                portrait_patches: [],
                image_width: 0,
                image_height: 0,
                elapsed_ms: 0
            ))
        }
        return encodeBoardOcrOutput(scanBoardOcrImage(img, languages: languages, fast: fast, burst: burst, useCache: false, cacheContext: "", startTime: startTime))
    }

    if #available(macOS 14.0, *) {
        let sem = DispatchSemaphore(value: 0)
        final class Box: @unchecked Sendable {
            let lock = NSLock()
            var output: BoardOcrOutput?
        }
        let box = Box()
        let cacheContext = "\(windowId)|\(languages.joined(separator: ","))"
        Task.detached(priority: .userInitiated) {
            let res: BoardOcrOutput
            do {
                let frameAge: TimeInterval = burst ? 0.20 : 0.75
                let img = try await captureWindowOrDisplay(windowID: windowId, allowFrameReuse: fast, maxFrameAge: frameAge, allowDisplayFallback: !fast)
                res = scanBoardOcrImage(img, languages: languages, fast: fast, burst: burst, useCache: true, cacheContext: cacheContext, startTime: startTime)
            } catch {
                res = BoardOcrOutput(
                    ok: false,
                    error: error.localizedDescription,
                    lines: [],
                    portrait_patches: [],
                    image_width: 0,
                    image_height: 0,
                    elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
                )
            }
            box.lock.lock()
            box.output = res
            box.lock.unlock()
            sem.signal()
        }
        if sem.wait(timeout: .now() + 8.0) == .timedOut {
            return encodeBoardOcrOutput(BoardOcrOutput(
                ok: false,
                error: "Board OCR timed out",
                lines: [],
                portrait_patches: [],
                image_width: 0,
                image_height: 0,
                elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
            ))
        }
        box.lock.lock()
        let out = box.output
        box.lock.unlock()
        if let out = out {
            return encodeBoardOcrOutput(out)
        }
    }

    return encodeBoardOcrOutput(BoardOcrOutput(
        ok: false,
        error: "ScreenCaptureKit requires macOS 14.0+",
        lines: [],
        portrait_patches: [],
        image_width: 0,
        image_height: 0,
        elapsed_ms: 0
    ))
}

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
private final class ShopStripCache: @unchecked Sendable {
    static let shared = ShopStripCache()
    static let thumbW = 64, thumbH = 8, blocks = 8
    /// A row is the same when no block (about half a card) has a mean per-pixel difference
    /// (0...255) this high. One new name changes its block by far more; shimmer stays below.
    static let sameBlockDiff = 8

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
    static func same(_ a: [UInt8], _ b: [UInt8], columns: [Range<Int>]) -> Bool {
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
            if total / count >= sameBlockDiff { return false }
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
        if Self.same(thumb, readThumb, columns: columns) {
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
        // Most names changed: a roll. The last names belong to the old cards, so marking them
        // on the new ones would be wrong until the row settles. Fewer changed (a buy, a hovered
        // card lifting) keeps them, so the other marks do not blink.
        let changed = nameCols.filter { !Self.same(thumb, readThumb, columns: [$0]) }.count
        if nameCols.count >= 3 && changed * 2 > nameCols.count {
            checkedLines = []
            return .moving([])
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
        self.band = band
        nameCols = Self.nameColumns(lines, area: band ?? .whole)
        columns = nameCols + Self.emptySlotColumns(nameCols, area: band ?? .whole)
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

    /// The shop strip of the newest frame for this window, starting (or restarting) the stream
    /// when needed. Once running for this window, keeps serving frames even after `cachedFilter`
    /// expires (since `captureWindowOrDisplay` reuses live stream frames instead of refreshing it).
    func strip(windowID: UInt32, cached: CaptureCache.CachedFilter?) -> (image: CGImage, seq: Int)? {
        let wanted = cached.map { "\(windowID)|\($0.width)x\($0.height)" }
        lock.lock()
        let running = stream != nil && (wanted.map { key == $0 } ?? key.hasPrefix("\(windowID)|"))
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

    /// The whole newest frame, when the stream runs for this window and is fresh. The board pass
    /// uses it instead of a one-off screenshot (each of those sets up a capture of its own).
    func frame(windowID: UInt32, maxAge: TimeInterval) -> CGImage? {
        lock.lock()
        let pixels = key.hasPrefix("\(windowID)|") && Date().timeIntervalSince(latestAt) <= maxAge ? latest : nil
        lock.unlock()
        guard let pixels else { return nil }
        return Self.copyStrip(pixels, box: CropBox(x: 0, y: 0, w: 1, h: 1))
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
public func hexforge_capture_shop_ocr(_ windowId: UInt32) -> UnsafeMutablePointer<CChar>? {
    let startTime = Date()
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
    // The watcher asks ~20 times a second and the stream brings ~12 frames: a read of a frame
    // already read returns its names (copying and comparing it again would give the same).
    if let seq = ShopStream.shared.latestSeq(windowID: windowId, cached: cached),
       let last = cache.linesIfChecked(seq: seq) {
        return encodeBoardOcrOutput(BoardOcrOutput(
            ok: true, error: nil, lines: last.lines, portrait_patches: [],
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
            lines = try readShopBand(bandImage, region)
            if let band, lines.filter(isShopName).count >= 2 {
                lines = cache.keepingUnchanged(lines, thumb: thumb, area: band)
            }
            var learned = band
            if band == nil || lines.filter(isShopName).count < 2 {
                // First read, or the names left the band: read the whole strip and learn the band.
                if band != nil, let full = cropStripBand(strip, .whole) {
                    lines = try readShopBand(full, .whole)
                }
                learned = namesBand(lines)
            }
            let storedThumb = learned.flatMap { cropStripBand(strip, $0) }.map(ShopStripCache.thumbnail) ?? thumb
            cache.store(storedThumb, lines: lines, band: learned)
        } catch {
            return failure(error.localizedDescription)
        }
    }
    return encodeBoardOcrOutput(BoardOcrOutput(
        ok: true, error: nil, lines: lines, portrait_patches: [],
        image_width: strip.width, image_height: strip.height,
        elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
    ))
}

/// A part of the shop strip, edges as fractions of its width and height.
private struct StripArea {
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
private func readShopBand(_ image: CGImage, _ area: StripArea) throws -> [BoardOcrLine] {
    let box = CropBox(x: shopNamesBox.x + area.x0 * shopNamesBox.w, y: shopNamesBox.y + area.y0 * shopNamesBox.h,
                      w: (area.x1 - area.x0) * shopNamesBox.w, h: (area.y1 - area.y0) * shopNamesBox.h)
    var lines: [BoardOcrLine] = []
    try runVisionOnCroppedStrip(image, box: box, languages: ["en-US"], fast: false,
                                usesLanguageCorrection: false, out: &lines)
    return lines
}

private func isShopName(_ line: BoardOcrLine) -> Bool {
    line.text.filter(\.isLetter).count >= 3
}

/// The area of the names: the lowest text row of the strip (trait rows sit above it). With names
/// on the first and last card it also spans just the cards, from the first name to the end of the last card
/// (the card spacing is measured between neighbouring names); otherwise the full width.
private func namesBand(_ lines: [BoardOcrLine]) -> StripArea? {
    let names = lines.filter(isShopName)
    guard let lowest = names.map(\.y).max() else { return nil }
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
