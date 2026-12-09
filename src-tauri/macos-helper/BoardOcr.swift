import Foundation
import CoreGraphics
import Vision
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

private struct BoardOcrOutput: Codable {
    let ok: Bool
    let error: String?
    let lines: [BoardOcrLine]
    let portrait_patches: [String]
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

/// Extract 8x8 RGB fingerprints (base64-encoded 192 bytes each) from the right-side
/// TFT Damage Meter portrait column (16:9 HUD safe-frame) to identify fielded champions
/// during combat without OCR text.
private func extractDamageMeterPortraitPatches(_ image: CGImage) -> [String] {
    var patches: [String] = []
    let cs = CGColorSpaceCreateDeviceRGB()
    let bytesPerRow = 8 * 4
    var rgba = [UInt8](repeating: 0, count: 8 * 8 * 4)

    // Standard TFT 16:9 Damage Meter portrait column (left of lobby HP sidebar)
    let startY = 0.245
    let rowPitch = 0.0445
    let boxX = 0.786
    let boxW = 0.025
    let boxH = 0.039

    for row in 0..<10 {
        let box = CropBox(x: boxX, y: startY + Double(row) * rowPitch, w: boxW, h: boxH)
        guard let cropped = cropUiCentered(image, box: box) else { continue }
        rgba.withUnsafeMutableBytes { buf in
            guard let ptr = buf.baseAddress,
                  let ctx = CGContext(
                      data: ptr,
                      width: 8,
                      height: 8,
                      bitsPerComponent: 8,
                      bytesPerRow: bytesPerRow,
                      space: cs,
                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                  ) else { return }
            ctx.interpolationQuality = .medium
            ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: 8, height: 8))
        }

        // Skip dark/flat background slots where no damage meter row is rendered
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
            continue
        }

        patches.append(Data(rgb).base64EncodedString())
    }
    return patches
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
            // Strip 3 (shop) uses `.fast` (~6ms) so 250ms roll-down bursts stay light on CPU.
            let hudStrips: [(box: CropBox, useFast: Bool, langs: [String], minInterval: TimeInterval)] = [
                // 0: Top stage badge & opponent banner (short 0.35s throttle so stage flips sync with shop & augment offers)
                (CropBox(x: 0.24, y: 0.00, w: 0.52, h: 0.14), false, ["en-US"], 0.35),
                // 1: Bottom-left level & XP
                (CropBox(x: 0.06, y: 0.78, w: 0.30, h: 0.12), false, languages, 1.2),
                // 2: Bottom-center gold badge (tight crop for crisp 32x16 fingerprint & 2x upscale, instant during roll-downs)
                (CropBox(x: 0.39, y: 0.78, w: 0.15, h: 0.10), false, ["en-US"], 0.0),
                // 3: Bottom shop champion names (.fast OCR ~6ms, generous margin; Rust filters bottom shop row)
                (CropBox(x: 0.20, y: 0.935, w: 0.68, h: 0.065), true, ["en-US"], 0.0),
                // 4: Right lobby HP sidebar (include vi-VN + en-US for Vietnamese player names)
                (CropBox(x: 0.73, y: 0.09, w: 0.27, h: 0.82), false, languages, 1.2),
            ]
            let now = Date()
            let resultsLock = NSLock()
            var stripResults = Array(repeating: [BoardOcrLine](), count: hudStrips.count)
            var firstError: Error? = nil

            DispatchQueue.concurrentPerform(iterations: hudStrips.count) { idx in
                autoreleasepool {
                    let cfg = hudStrips[idx]
                    guard let strip = cropFullNormalized(image, box: cfg.box) else { return }
                    let stripHash = useCache ? computeRegionFingerprint(strip) : 0
                    if useCache,
                       let cached = BoardOcrFastCache.shared.lookupStrip(idx, hash: stripHash, minInterval: cfg.minInterval, now: now) {
                        resultsLock.lock()
                        stripResults[idx] = cached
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
                        if useCache {
                            BoardOcrFastCache.shared.storeStrip(idx, hash: stripHash, lines: stripOut, now: now)
                        }
                        resultsLock.lock()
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
            let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
            return BoardOcrOutput(
                ok: true,
                error: nil,
                lines: lines,
                portrait_patches: patches,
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
