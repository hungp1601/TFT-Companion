import Foundation
import CoreGraphics
import ImageIO
import Vision
import AVFoundation
import CoreMedia
import CoreVideo
@preconcurrency import ScreenCaptureKit

private struct SlotResult: Codable {
    let index: Int
    let text: String
    let confidence: Float
    let anchor_x: Double?
    let anchor_y: Double?
}

private struct ScanOutput: Codable {
    let ok: Bool
    let error: String?
    let is_augment_screen: Bool
    let skipped_unchanged: Bool
    let header_hash: String
    let header_text: String
    let slots: [SlotResult]
    let elapsed_ms: Int
}

private struct CropBox {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

/// Crop using a 16:9 HUD safe-frame centered both horizontally and vertically.
private func cropUiCentered(_ image: CGImage, box: CropBox) -> CGImage? {
    let imgW = Double(image.width)
    let imgH = Double(image.height)
    let uiW = min(imgW, imgH * (16.0 / 9.0))
    let uiH = min(imgH, imgW * (9.0 / 16.0))
    let uiLeft = (imgW - uiW) * 0.5
    let uiTop = (imgH - uiH) * 0.5
    let rect = CGRect(
        x: max(0, min(imgW - 1, uiLeft + box.x * uiW)),
        y: max(0, min(imgH - 1, uiTop + box.y * uiH)),
        width: max(1, min(imgW, box.w * uiW)),
        height: max(1, min(imgH, box.h * uiH))
    )
    return image.cropping(to: rect)
}

/// Crop using full-image normalized coordinates (0..1 on width and height).
private func cropFullNormalized(_ image: CGImage, box: CropBox) -> CGImage? {
    let imgW = Double(image.width)
    let imgH = Double(image.height)
    let rect = CGRect(
        x: max(0, min(imgW - 1, box.x * imgW)),
        y: max(0, min(imgH - 1, box.y * imgH)),
        width: max(1, min(imgW, box.w * imgW)),
        height: max(1, min(imgH, box.h * imgH))
    )
    return image.cropping(to: rect)
}

private func recognizeHeaderWithMidY(in image: CGImage, languages: [String], fast: Bool) -> (String, Float, Double?) {
    var recognizedLines: [String] = []
    var totalConf: Float = 0
    var count: Int = 0
    var matchedMidYFromTop: Double? = nil
    var firstMidYFromTop: Double? = nil

    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            if let top = obs.topCandidates(1).first {
                let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    let yFromTop = 1.0 - Double(obs.boundingBox.midY)
                    if firstMidYFromTop == nil {
                        firstMidYFromTop = yFromTop
                    }
                    if matchedMidYFromTop == nil && looksLikeAugmentHeader(trimmed) {
                        matchedMidYFromTop = yFromTop
                    }
                    recognizedLines.append(trimmed)
                    totalConf += top.confidence
                    count += 1
                }
            }
        }
    }
    request.recognitionLevel = fast ? .fast : .accurate
    request.usesLanguageCorrection = !fast
    request.recognitionLanguages = languages

    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    try? handler.perform([request])

    let text = recognizedLines.joined(separator: " ")
    let avgConf = count > 0 ? (totalConf / Float(count)) : 0.0
    return (text, avgConf, matchedMidYFromTop ?? firstMidYFromTop)
}

private func looksLikeAugmentHeader(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed.count > 48 {
        return false
    }
    let lower = trimmed.lowercased()
    let keywords = [
        // Augment headers (EN + VI)
        "choose one", "choose an augment", "select an augment",
        "chọn một", "chon mot", "chọn lõi", "chon loi", "nâng cấp", "nang cap",
        // Item Anvil / Artifact / Radiant Armory headers (EN + VI)
        "choose an item", "select an item", "armory", "artifact", "radiant", "anvil",
        "chọn 1", "chon 1", "trang bị", "trang bi", "tạo tác", "tao tac",
        "vật phẩm", "vat pham", "vũ khí", "vu khi", "lò rèn", "lo ren", "búa rèn", "bua ren"
    ]
    return keywords.contains { lower.contains($0) }
}

/// Single-pass Vision OCR with dynamic X-gap clustering so BOTH 3-card Augment screens
/// and 4-card bottom Item Anvil / Artifact Armory screens are segmented automatically with exact
/// `(anchor_x, anchor_y)` centers for each card.
private func recognizeCardSlotsSinglePass(
    in bandImg: CGImage,
    fullImage: CGImage,
    bandBox: CropBox,
    languages: [String],
    isBottomArmory: Bool,
    useFullNormalized: Bool = false,
    armoryBadgeNormY: Double? = nil
) -> [SlotResult] {
    struct ObsItem {
        let text: String
        let conf: Float
        let height: CGFloat
        let midX: Double
        let midYFromTop: Double
    }
    var allObs: [ObsItem] = []

    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            allObs.append(ObsItem(
                text: trimmed,
                conf: top.confidence,
                height: obs.boundingBox.height,
                midX: Double(obs.boundingBox.midX),
                midYFromTop: 1.0 - Double(obs.boundingBox.midY)
            ))
        }
    }
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = languages

    let ocrInputImg: CGImage
    if bandImg.width < 1200 {
        let upW = bandImg.width * 2
        let upH = bandImg.height * 2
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
            ctx.draw(bandImg, in: CGRect(x: 0, y: 0, width: upW, height: upH))
            ocrInputImg = ctx.makeImage() ?? bandImg
        } else {
            ocrInputImg = bandImg
        }
    } else {
        ocrInputImg = bandImg
    }

    let handler = VNImageRequestHandler(cgImage: ocrInputImg, options: [:])
    try? handler.perform([request])

    if allObs.isEmpty {
        return []
    }

    // Cluster observations left-to-right by horizontal center gap
    let gapThreshold = isBottomArmory ? 0.08 : 0.14
    let sortedByX = allObs.sorted { $0.midX < $1.midX }
    var clusters: [[ObsItem]] = []
    for item in sortedByX {
        if let lastIdx = clusters.indices.last {
            let clusterMeanX = clusters[lastIdx].reduce(0.0) { $0 + $1.midX } / Double(clusters[lastIdx].count)
            if abs(item.midX - clusterMeanX) <= gapThreshold {
                clusters[lastIdx].append(item)
                continue
            }
        }
        clusters.append([item])
    }
    if clusters.count > 5 {
        clusters = Array(clusters.prefix(5))
    }

    let imgW = max(1.0, Double(fullImage.width))
    let imgH = max(1.0, Double(fullImage.height))
    let uiW = min(imgW, imgH * (16.0 / 9.0))
    let uiH = min(imgH, imgW * (9.0 / 16.0))
    let uiLeft = (imgW - uiW) * 0.5
    let uiTop = (imgH - uiH) * 0.5

    var rawSlots: [(text: String, conf: Float, x: Double, y: Double)] = []
    for cluster in clusters {
        let ordered = cluster.sorted { $0.midYFromTop < $1.midYFromTop }
        let topLineY = ordered.first?.midYFromTop ?? 0.0
        // Keep only the card title band near the top line; exclude description body lines below
        let nearTop = ordered.filter { $0.midYFromTop <= topLineY + 0.28 }
        let pool = nearTop.isEmpty ? ordered : nearTop
        let maxH = pool.map { $0.height }.max() ?? 0
        let titleItems = pool.filter { $0.height >= maxH * 0.72 }
        let chosen = titleItems.isEmpty ? pool : titleItems
        let text = chosen.map { $0.text }.joined(separator: " ")
        let conf = chosen.reduce(Float(0)) { $0 + $1.conf } / Float(chosen.count)
        let avgMidX = chosen.reduce(0.0) { $0 + $1.midX } / Double(chosen.count)
        let avgMidY = chosen.reduce(0.0) { $0 + $1.midYFromTop } / Double(chosen.count)
        let normX: Double
        let titleNormY: Double
        if useFullNormalized {
            normX = bandBox.x + avgMidX * bandBox.w
            titleNormY = bandBox.y + avgMidY * bandBox.h
        } else {
            normX = (uiLeft + (bandBox.x + avgMidX * bandBox.w) * uiW) / imgW
            titleNormY = (uiTop + (bandBox.y + avgMidY * bandBox.h) * uiH) / imgH
        }
        let badgeNormY: Double
        if isBottomArmory {
            // Place item tier card directly ABOVE the bottom Armory modal so it never blocks clicking items
            badgeNormY = armoryBadgeNormY ?? ((uiTop + 0.655 * uiH) / imgH)
        } else {
            // Place augment tier card near the bottom of each augment card
            badgeNormY = min(0.84, max(0.55, titleNormY + 0.195))
        }
        rawSlots.append((text, conf, normX, badgeNormY))
    }

    let sharedY = rawSlots.reduce(0.0) { $0 + $1.y } / Double(rawSlots.count)
    return rawSlots.enumerated().map { (idx, s) in
        SlotResult(
            index: idx,
            text: s.text,
            confidence: s.conf,
            anchor_x: s.x,
            anchor_y: sharedY
        )
    }
}

private func computeRegionFingerprint(_ image: CGImage) -> UInt64 {
    let w = 32
    let h = 16
    var pixels = [UInt8](repeating: 0, count: w * h)
    let colorSpace = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
        space: colorSpace, bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        return 0
    }
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))

    var hash: UInt64 = 14695981039346656037
    for p in pixels {
        hash ^= UInt64(p >> 4)
        hash = hash &* 1099511628211
    }
    return hash
}

private func scanCGImage(_ image: CGImage, yOffset: Double, languages: [String], fastGate: Bool, prevHash: UInt64?, startTime: Date) -> ScanOutput {
    let topHeaderBox = CropBox(x: 0.28, y: max(0.02, 0.05 + yOffset), w: 0.44, h: 0.25)
    let armoryHeaderBox = CropBox(x: 0.30, y: 0.68, w: 0.40, h: 0.16)

    let topHeaderImg = cropUiCentered(image, box: topHeaderBox)
    let armoryHeaderImg = cropFullNormalized(image, box: armoryHeaderBox)

    let topHash: UInt64 = topHeaderImg.map { computeRegionFingerprint($0) } ?? 0
    let armoryHash: UInt64 = armoryHeaderImg.map { computeRegionFingerprint($0) } ?? 0
    let curHash: UInt64 = topHash ^ (armoryHash &* 11400714819323198485)
    let curHashHex = String(format: "%016llx", curHash)

    if fastGate, let prev = prevHash, curHash == prev {
        let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)
        return ScanOutput(ok: true, error: nil, is_augment_screen: false, skipped_unchanged: true, header_hash: curHashHex, header_text: "", slots: [], elapsed_ms: elapsed)
    }

    var headerText = ""
    var headerMatched = false
    var isBottomArmory = false
    var headerFullNormY: Double? = nil

    // 1. Check top Augment header first using accurate OCR so Vietnamese diacritics ("Chọn Một") never fail
    if let hImg = topHeaderImg {
        let (txt, _, midYInCrop) = recognizeHeaderWithMidY(in: hImg, languages: languages, fast: false)
        if looksLikeAugmentHeader(txt) {
            headerText = txt
            headerMatched = true
            if let relY = midYInCrop {
                let imgW = max(1.0, Double(image.width))
                let imgH = max(1.0, Double(image.height))
                let uiH = min(imgH, imgW * (9.0 / 16.0))
                let uiTop = (imgH - uiH) * 0.5
                let frameHeaderY = topHeaderBox.y + relY * topHeaderBox.h
                headerFullNormY = (uiTop + frameHeaderY * uiH) / imgH
            }
        }
    }

    // 2. If no top Augment header, check bottom Item Anvil / Artifact Armory header ("Chọn Một" at y ≈ 0.72..0.80)
    var armoryHeaderFullNormY: Double? = nil
    if !headerMatched, let aImg = armoryHeaderImg {
        let (txt, _, midYInCrop) = recognizeHeaderWithMidY(in: aImg, languages: languages, fast: false)
        if looksLikeAugmentHeader(txt) {
            headerText = txt
            headerMatched = true
            isBottomArmory = true
            if let relY = midYInCrop {
                armoryHeaderFullNormY = armoryHeaderBox.y + relY * armoryHeaderBox.h
            }
        }
    }

    if fastGate && !headerMatched {
        let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)
        return ScanOutput(ok: true, error: nil, is_augment_screen: false, skipped_unchanged: false, header_hash: curHashHex, header_text: headerText, slots: [], elapsed_ms: elapsed)
    }

    let slots: [SlotResult]
    if isBottomArmory {
        // Anchor item title band below the detected bottom Armory header in full-image coordinates
        // (works accurately across 16:9, 16:10, and 3024x1964 without clipping the bottom 6.7%).
        let baseArmoryY = armoryHeaderFullNormY ?? 0.755
        let bandY = max(0.74, min(0.86, baseArmoryY + 0.040))
        let bandH = min(0.145, max(0.08, 0.99 - bandY))
        let bandBox = CropBox(x: 0.12, y: bandY, w: 0.76, h: bandH)
        let badgeY = max(0.55, min(0.74, baseArmoryY - 0.075))
        if let bandImg = cropFullNormalized(image, box: bandBox) {
            slots = recognizeCardSlotsSinglePass(
                in: bandImg,
                fullImage: image,
                bandBox: bandBox,
                languages: languages,
                isBottomArmory: true,
                useFullNormalized: true,
                armoryBadgeNormY: badgeY
            )
        } else {
            slots = []
        }
    } else {
        // TFT scales the Augment modal vertically relative to full window height across 16:9, 16:10, and 3024x1964:
        // card titles sit ~0.300 * imgH below the "Chọn Một" / "Choose One" header.
        let baseHeaderY = headerFullNormY ?? 0.215
        let bandY = max(0.35, min(0.65, baseHeaderY + 0.258 + yOffset))
        let bandBox = CropBox(x: 0.14, y: bandY, w: 0.72, h: 0.088)
        if let bandImg = cropFullNormalized(image, box: bandBox) {
            slots = recognizeCardSlotsSinglePass(
                in: bandImg,
                fullImage: image,
                bandBox: bandBox,
                languages: languages,
                isBottomArmory: false,
                useFullNormalized: true
            )
        } else {
            slots = []
        }
    }

    let nonEmptySlots = slots.filter { !$0.text.isEmpty }.count
    let isAugment = headerMatched || nonEmptySlots >= 2
    let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)

    return ScanOutput(ok: true, error: nil, is_augment_screen: isAugment, skipped_unchanged: false, header_hash: curHashHex, header_text: headerText, slots: slots, elapsed_ms: elapsed)
}

@available(macOS 14.0, *)
private func captureWindowOrDisplay(windowID: UInt32) async throws -> CGImage {
    var content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    let filter: SCContentFilter
    let width: Int
    let height: Int
    var targetFrame: CGRect? = nil

    let findTftWindow: (SCShareableContent) -> SCWindow? = { sc in
        if windowID > 0, let w = sc.windows.first(where: { $0.windowID == windowID }) {
            return w
        }
        return sc.windows.first(where: {
            let owner = $0.owningApplication?.applicationName ?? ""
            let bundle = $0.owningApplication?.bundleIdentifier ?? ""
            let title = $0.title ?? ""
            return (owner.localizedCaseInsensitiveContains("League")
                || owner.localizedCaseInsensitiveContains("Teamfight Tactics")
                || owner.localizedCaseInsensitiveContains("TFTClient")
                || bundle.localizedCaseInsensitiveContains("teamfighttactics")
                || title.localizedCaseInsensitiveContains("League of Legends")
                || title.localizedCaseInsensitiveContains("Teamfight Tactics"))
                && $0.frame.width >= 400 && $0.frame.height >= 300
        })
    }

    var matchedWin = findTftWindow(content)
    if matchedWin == nil {
        // Retry including off-screen/fullscreen Space windows (important on MacBook Pro fullscreen)
        content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        matchedWin = findTftWindow(content)
    }

    if let targetWin = matchedWin {
        filter = SCContentFilter(desktopIndependentWindow: targetWin)
        width = max(2, Int(targetWin.frame.width))
        height = max(2, Int(targetWin.frame.height))
        targetFrame = targetWin.frame
    } else if let display = content.displays.first {
        filter = SCContentFilter(display: display, excludingWindows: [])
        width = max(2, display.width)
        height = max(2, display.height)
    } else {
        throw NSError(domain: "AugmentScanner", code: 1, userInfo: [NSLocalizedDescriptionKey: "No capturable display or window found"])
    }

    let config = SCStreamConfiguration()
    // Cap capture resolution to 1600px wide (crisp Retina OCR on 3024x1964 while keeping bandwidth low)
    let scale = min(1.0, 1600.0 / Double(max(1, width)))
    config.width = max(2, (Int(Double(width) * scale) / 2) * 2)
    config.height = max(2, (Int(Double(height) * scale) / 2) * 2)
    config.scalesToFit = true
    config.showsCursor = false

    do {
        return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
    } catch {
        // Never retry on TCC permission denial (SCStreamError.userDeclined = -3801)
        if (error as NSError).code == -3801 {
            throw error
        }
        // Fallback to capturing the display containing TFT if single-window Metal surface is transiently busy
        let fallbackDisplay = targetFrame.flatMap { tf in
            content.displays.first(where: { $0.frame.intersects(tf) })
        } ?? content.displays.first
        if let display = fallbackDisplay {
            let dispFilter = SCContentFilter(display: display, excludingWindows: [])
            let dScale = min(1.0, 1600.0 / Double(max(1, display.width)))
            config.width = max(2, (Int(Double(display.width) * dScale) / 2) * 2)
            config.height = max(2, (Int(Double(display.height) * dScale) / 2) * 2)
            config.scalesToFit = true
            return try await SCScreenshotManager.captureImage(contentFilter: dispFilter, configuration: config)
        }
        throw error
    }
}

private func loadImageFromFile(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

private func encodeOutput(_ out: ScanOutput) -> UnsafeMutablePointer<CChar>? {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(out), let str = String(data: data, encoding: .utf8) else {
        return nil
    }
    return strdup(str)
}

/// In-process C FFI entrypoint called directly from Rust (runs inside HexForge Companion.app's
/// own TCC identity — zero child-process Screen Recording permission mismatch!).
@_cdecl("hexforge_scan_augments")
public func hexforge_scan_augments(
    _ imagePathC: UnsafePointer<CChar>?,
    _ windowId: UInt32,
    _ yOffset: Double,
    _ fastGate: Bool,
    _ prevHashC: UnsafePointer<CChar>?,
    _ langC: UnsafePointer<CChar>?
) -> UnsafeMutablePointer<CChar>? {
    let startTime = Date()
    let imagePath = imagePathC.map { String(cString: $0) }
    let prevHashStr = prevHashC.map { String(cString: $0) }
    let prevHash = prevHashStr.flatMap { UInt64($0, radix: 16) }
    let langStr = langC.map { String(cString: $0) }
    let languages = (langStr == "en") ? ["en-US", "vi-VN"] : ["vi-VN", "en-US"]

    if let path = imagePath, !path.isEmpty {
        guard let img = loadImageFromFile(path) else {
            return encodeOutput(ScanOutput(ok: false, error: "Could not load image at \(path)", is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0))
        }
        return encodeOutput(scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, prevHash: prevHash, startTime: startTime))
    }

    if #available(macOS 14.0, *) {
        let sem = DispatchSemaphore(value: 0)
        final class Box: @unchecked Sendable {
            var output: ScanOutput?
        }
        let box = Box()
        Task.detached(priority: .userInitiated) {
            do {
                let img = try await captureWindowOrDisplay(windowID: windowId)
                box.output = scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, prevHash: prevHash, startTime: startTime)
            } catch {
                box.output = ScanOutput(ok: false, error: error.localizedDescription, is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0)
            }
            sem.signal()
        }
        sem.wait()
        if let out = box.output {
            return encodeOutput(out)
        }
    }

    return encodeOutput(ScanOutput(ok: false, error: "ScreenCaptureKit requires macOS 14.0+", is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0))
}

@_cdecl("hexforge_free_string")
public func hexforge_free_string(_ ptr: UnsafeMutablePointer<CChar>?) {
    if let p = ptr {
        free(p)
    }
}

// ── Lightweight Match Recorder (ScreenCaptureKit + AVAssetWriter H.264) ──────

private struct RecorderResult: Codable {
    let ok: Bool
    let error: String?
}

private func encodeRecorderResult(_ ok: Bool, _ error: String? = nil) -> UnsafeMutablePointer<CChar>? {
    let res = RecorderResult(ok: ok, error: error)
    guard let data = try? JSONEncoder().encode(res),
          let str = String(data: data, encoding: .utf8) else {
        return nil
    }
    return strdup(str)
}

@available(macOS 14.0, *)
private final class MatchRecorderSession: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.hexforge.recorder", qos: .utility)
    private var stream: SCStream?
    private var writer: AVAssetWriter?
    private var videoInput: AVAssetWriterInput?
    private var sessionStarted = false
    private var stopped = false

    func start(outputPath: String, windowID: UInt32, maxWidth: Int, fps: Int, bitrate: Int) async throws {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        let filter: SCContentFilter
        let rawW: Int
        let rawH: Int

        if windowID > 0, let targetWin = content.windows.first(where: { $0.windowID == windowID }) {
            filter = SCContentFilter(desktopIndependentWindow: targetWin)
            rawW = max(2, Int(targetWin.frame.width))
            rawH = max(2, Int(targetWin.frame.height))
        } else if let tftWin = content.windows.first(where: {
            let owner = $0.owningApplication?.applicationName ?? ""
            let bundle = $0.owningApplication?.bundleIdentifier ?? ""
            let title = $0.title ?? ""
            return (owner.localizedCaseInsensitiveContains("League")
                || owner.localizedCaseInsensitiveContains("Teamfight Tactics")
                || owner.localizedCaseInsensitiveContains("TFTClient")
                || bundle.localizedCaseInsensitiveContains("teamfighttactics")
                || title.localizedCaseInsensitiveContains("League of Legends")
                || title.localizedCaseInsensitiveContains("Teamfight Tactics"))
                && $0.frame.width >= 400 && $0.frame.height >= 300
        }) {
            filter = SCContentFilter(desktopIndependentWindow: tftWin)
            rawW = max(2, Int(tftWin.frame.width))
            rawH = max(2, Int(tftWin.frame.height))
        } else {
            throw NSError(domain: "MatchRecorder", code: 1, userInfo: [NSLocalizedDescriptionKey: "TFT game window not found"])
        }

        let safeMaxW = max(640, maxWidth)
        let safeFps = max(5, min(60, fps))
        let safeBitrate = max(300_000, bitrate)

        // Even-aligned dimensions for H.264
        let scale = min(1.0, Double(safeMaxW) / Double(max(1, rawW)))
        let encW = max(2, (Int(Double(rawW) * scale) / 2) * 2)
        let encH = max(2, (Int(Double(rawH) * scale) / 2) * 2)

        let url = URL(fileURLWithPath: outputPath)
        try? FileManager.default.removeItem(at: url)

        let assetWriter = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let videoSettings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: encW,
            AVVideoHeightKey: encH,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: safeBitrate,
                AVVideoExpectedSourceFrameRateKey: safeFps,
                AVVideoMaxKeyFrameIntervalKey: safeFps * 2,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel,
                AVVideoAllowFrameReorderingKey: false,
            ],
        ]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
        input.expectsMediaDataInRealTime = true
        guard assetWriter.canAdd(input) else {
            throw NSError(domain: "MatchRecorder", code: 2, userInfo: [NSLocalizedDescriptionKey: "Cannot add AVAssetWriterInput"])
        }
        assetWriter.add(input)

        let config = SCStreamConfiguration()
        config.width = encW
        config.height = encH
        config.scalesToFit = true
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(safeFps))
        config.queueDepth = 3
        config.showsCursor = true
        config.capturesAudio = false
        config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange

        let scStream = SCStream(filter: filter, configuration: config, delegate: self)
        try scStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)

        self.writer = assetWriter
        self.videoInput = input
        self.stream = scStream

        try await scStream.startCapture()
    }

    func stop() async {
        let scStream: SCStream? = queue.sync {
            if self.stopped { return nil }
            self.stopped = true
            return self.stream
        }
        if let s = scStream {
            try? await s.stopCapture()
        }
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            queue.async {
                guard let writer = self.writer, let input = self.videoInput else {
                    cont.resume()
                    return
                }
                if self.sessionStarted && writer.status == .writing {
                    input.markAsFinished()
                    writer.finishWriting {
                        self.stream = nil
                        self.writer = nil
                        self.videoInput = nil
                        cont.resume()
                    }
                } else {
                    writer.cancelWriting()
                    self.stream = nil
                    self.writer = nil
                    self.videoInput = nil
                    cont.resume()
                }
            }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, !stopped, sampleBuffer.isValid else { return }
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let statusRaw = attachments.first?[.status] as? Int,
              let status = SCFrameStatus(rawValue: statusRaw),
              status == .complete else {
            return
        }
        guard let writer = self.writer, let input = self.videoInput else { return }

        if !sessionStarted {
            let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
            if writer.startWriting() {
                writer.startSession(atSourceTime: pts)
                sessionStarted = true
            } else {
                return
            }
        }
        if writer.status == .writing && input.isReadyForMoreMediaData {
            input.append(sampleBuffer)
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        queue.async {
            self.stopped = true
        }
    }
}

private final class RecorderHolder: @unchecked Sendable {
    static let shared = RecorderHolder()
    let lock = NSLock()
    var sessionObj: AnyObject?

    func clearIfSame(_ session: AnyObject) {
        lock.lock()
        if sessionObj === session {
            sessionObj = nil
        }
        lock.unlock()
    }
}

@_cdecl("hexforge_start_recording")
public func hexforge_start_recording(
    _ outputPathC: UnsafePointer<CChar>?,
    _ windowId: UInt32,
    _ maxWidth: Int32,
    _ fps: Int32,
    _ bitrate: Int32
) -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 14.0, *) else {
        return encodeRecorderResult(false, "Screen recording requires macOS 14.0+")
    }
    guard let pathC = outputPathC else {
        return encodeRecorderResult(false, "Missing output path")
    }
    let outputPath = String(cString: pathC)

    RecorderHolder.shared.lock.lock()
    if RecorderHolder.shared.sessionObj != nil {
        RecorderHolder.shared.lock.unlock()
        return encodeRecorderResult(false, "Recording already in progress")
    }
    let session = MatchRecorderSession()
    RecorderHolder.shared.sessionObj = session
    RecorderHolder.shared.lock.unlock()

    let sem = DispatchSemaphore(value: 0)
    final class Box: @unchecked Sendable {
        var errorMsg: String?
    }
    let box = Box()
    Task.detached(priority: .utility) {
        do {
            try await session.start(
                outputPath: outputPath,
                windowID: windowId,
                maxWidth: Int(maxWidth),
                fps: Int(fps),
                bitrate: Int(bitrate)
            )
        } catch {
            box.errorMsg = error.localizedDescription
            RecorderHolder.shared.clearIfSame(session)
        }
        sem.signal()
    }
    sem.wait()

    if let err = box.errorMsg {
        return encodeRecorderResult(false, err)
    }
    return encodeRecorderResult(true, nil)
}

@_cdecl("hexforge_stop_recording")
public func hexforge_stop_recording() -> UnsafeMutablePointer<CChar>? {
    guard #available(macOS 14.0, *) else {
        return encodeRecorderResult(false, "Screen recording requires macOS 14.0+")
    }
    RecorderHolder.shared.lock.lock()
    let session = RecorderHolder.shared.sessionObj as? MatchRecorderSession
    RecorderHolder.shared.sessionObj = nil
    RecorderHolder.shared.lock.unlock()

    guard let s = session else {
        return encodeRecorderResult(false, "No active recording")
    }

    let sem = DispatchSemaphore(value: 0)
    Task.detached(priority: .utility) {
        await s.stop()
        sem.signal()
    }
    sem.wait()
    return encodeRecorderResult(true, nil)
}

@_cdecl("hexforge_is_recording")
public func hexforge_is_recording() -> Bool {
    RecorderHolder.shared.lock.lock()
    let active = RecorderHolder.shared.sessionObj != nil
    RecorderHolder.shared.lock.unlock()
    return active
}
