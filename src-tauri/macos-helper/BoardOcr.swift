import Foundation
import CoreGraphics
import Vision
import CoreMedia
@preconcurrency import ScreenCaptureKit

// ── TFT Board Capture OCR (for Overlay Team Builder) ─────────────────────────

struct BoardOcrLine: Codable {
    let text: String
    let x: Double
    let y: Double
    let w: Double
    let h: Double
    let confidence: Float
}

struct DamageMeterRow: Codable {
    let text: String
    let x: Double
    let y: Double
    let h: Double
    /// Base64 8x8 RGB (192 bytes) of the unit portrait; empty when the slot looked blank.
    let patch: String
}

struct BoardOcrOutput: Codable {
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

func encodeBoardOcrOutput(_ out: BoardOcrOutput) -> UnsafeMutablePointer<CChar>? {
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

/// Enlarge a strip to `height` pixels (never shrinking it) on a dark margin. `area` is where the
/// strip ended up, in Vision's normalized bottom-left coordinates.
private func frameForOcr(_ strip: CGImage, height: Int, margin: Int) -> (image: CGImage, area: CGRect)? {
    let scale = max(1.0, Double(height) / Double(max(1, strip.height)))
    let (w, h) = (Int(Double(strip.width) * scale), Int(Double(strip.height) * scale))
    let (fullW, fullH) = (w + 2 * margin, h + 2 * margin)
    guard let ctx = CGContext(
        data: nil, width: fullW, height: fullH, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.setFillColor(CGColor(red: 0.07, green: 0.12, blue: 0.13, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: fullW, height: fullH))
    ctx.interpolationQuality = .high
    ctx.draw(strip, in: CGRect(x: margin, y: margin, width: w, height: h))
    guard let image = ctx.makeImage() else { return nil }
    return (image, CGRect(
        x: Double(margin) / Double(fullW), y: Double(margin) / Double(fullH),
        width: Double(w) / Double(fullW), height: Double(h) / Double(fullH)
    ))
}

func runVisionOnCroppedStrip(
    _ cropped: CGImage,
    box: CropBox,
    languages: [String],
    fast: Bool,
    usesLanguageCorrection: Bool,
    framedForOcr: (height: Int, margin: Int)? = nil,
    out: inout [BoardOcrLine]
) throws {
    var localLines: [BoardOcrLine] = []
    let framed = framedForOcr.flatMap { frameForOcr(cropped, height: $0.height, margin: $0.margin) }
    let area = framed?.area ?? CGRect(x: 0, y: 0, width: 1, height: 1)
    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            // Relative to the strip itself, without the margin around it
            let raw = obs.boundingBox
            let bb = CGRect(
                x: (raw.minX - area.minX) / area.width,
                y: (raw.minY - area.minY) / area.height,
                width: raw.width / area.width,
                height: raw.height / area.height
            )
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
    // Upscale narrow OR short HUD strips (e.g. 1280x720 top stage bar or thin gold/shop band).
    // The tall lobby HP sidebar is included up to a ~1440px wide window: at 1280x720 your own HP
    // was read in 25 of 60 frames without the upscale and 58 of 60 with it (+30 ms per read).
    // Larger sidebars are sharp enough already and would cost a multi-MB upscale.
    let pixelArea = cropped.width * cropped.height
    if let framed {
        ocrImg = framed.image
    } else if !fast && cropped.width > 0 && cropped.height > 0
        && (cropped.height < 160 || cropped.width < 400)
        && pixelArea <= 270_000 {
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

    try Ocr.read(request, in: ocrImg)
    out.append(contentsOf: localLines)
}

/// Where the "4-5" stage text sits in the top bar.
private let stageBadgeBox = CropBox(x: 0.36, y: 0.00, w: 0.10, h: 0.055)

private func looksLikeStage(_ text: String) -> Bool {
    text.range(of: "[1-8]-[1-7]", options: .regularExpression) != nil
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
                // 2: Bottom-center gold badge (tight crop for crisp 32x16 fingerprint on an enlarged margin, instant during roll-downs)
                (CropBox(x: 0.39, y: 0.79, w: 0.15, h: 0.09), false, ["en-US"], 0.0),
                // 3: Bottom shop champion names (generous margin; Rust filters bottom shop row)
                (CropBox(x: 0.20, y: 0.935, w: 0.68, h: 0.065), false, ["en-US"], 0.0),
                // 4: Right lobby HP sidebar (include vi-VN + en-US for Vietnamese player names)
                (CropBox(x: 0.73, y: 0.09, w: 0.27, h: 0.82), false, languages, 1.2),
            ]
            let now = Date()
            var stripResults = Array(repeating: [BoardOcrLine](), count: hudStrips.count)
            let stageStripIdx = 0
            let goldStripIdx = 2
            let sidebarStripIdx = 4
            let shopStripIdx = 3
            var freshDamageRows: [DamageMeterRow] = []
            var firstError: Error? = nil

            for idx in hudStrips.indices {
                autoreleasepool {
                    let cfg = hudStrips[idx]
                    // The shop watcher already reads this strip ~20 times a second: take its names.
                    if useCache, idx == shopStripIdx, let live = ShopStripCache.shared.liveLines(maxAge: 0.5) {
                        stripResults[idx] = live
                        return
                    }
                    guard let strip = cropFullNormalized(image, box: cfg.box) else { return }
                    let stripHash = useCache ? computeRegionFingerprint(strip) : 0
                    if useCache,
                       let cached = BoardOcrFastCache.shared.lookupStrip(idx, hash: stripHash, minInterval: cfg.minInterval, now: now) {
                        stripResults[idx] = cached
                        if idx == sidebarStripIdx {
                            freshDamageRows = BoardOcrFastCache.shared.cachedDamageRows()
                        }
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
                            // One-digit gold: without room around it, Vision takes the coin for
                            // a digit (0 -> 50, 4 -> 94) or sees nothing. On 41 frames of a 720p
                            // match: 4 wrong / 15 right before, 0 wrong / 21 right with it.
                            framedForOcr: idx == goldStripIdx ? (height: 256, margin: 60) : nil,
                            out: &stripOut
                        )
                        // Vision often skips the small stage text in this wide, mostly scenery
                        // strip: read the badge on its own before giving up on the stage.
                        if idx == stageStripIdx, !stripOut.contains(where: { looksLikeStage($0.text) }),
                           let badge = cropFullNormalized(image, box: stageBadgeBox) {
                            var badgeOut: [BoardOcrLine] = []
                            try runVisionOnCroppedStrip(
                                badge,
                                box: stageBadgeBox,
                                languages: cfg.langs,
                                fast: false,
                                usesLanguageCorrection: false,
                                out: &badgeOut
                            )
                            stripOut.append(contentsOf: badgeOut.filter { looksLikeStage($0.text) })
                        }
                        let rows: [DamageMeterRow] = idx == sidebarStripIdx
                            ? extractDamageMeterRows(image, sidebarLines: stripOut) : []
                        if useCache {
                            BoardOcrFastCache.shared.storeStrip(idx, hash: stripHash, lines: stripOut, now: now)
                            if idx == sidebarStripIdx {
                                BoardOcrFastCache.shared.storeDamageRows(rows)
                            }
                        }
                        if idx == sidebarStripIdx {
                            freshDamageRows = rows
                        }
                        stripResults[idx] = stripOut
                    } catch {
                        if firstError == nil {
                            firstError = error
                        }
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

        do {
            try Ocr.read(request, in: ocrImage)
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
                guard let scanned = await Ocr.run(on: Ocr.boardQueue, since: startTime, {
                    scanBoardOcrImage(img, languages: languages, fast: fast, burst: burst, useCache: true, cacheContext: cacheContext, startTime: startTime)
                }) else { return }
                res = scanned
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
        if sem.wait(timeout: .now() + Ocr.scanTimeout) == .timedOut {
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
