import Foundation
import AppKit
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

/// Loose pre-filter for 2-stage header gating: decides if `.fast` OCR output could possibly be
/// a Vietnamese/English augment or armory header that warrants `.accurate` confirmation.
private func mightBeAugmentHeader(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed.count > 64 {
        return false
    }
    let lower = trimmed.lowercased()
    // Avoid short 3-letter ASCII stems ("ren", "cap", "tao", "mot", "vu") that match opponent names
    let stems = [
        "chọn", "chon", "lõi", "nâng", "cấp", "tạo", "tác", "vật", "vũ", "rèn",
        "choose", "select", "augment", "armory", "artifact", "radiant", "anvil"
    ]
    return stems.contains { lower.contains($0) }
}

/// Two-stage header recognition: uses `.fast` OCR first during background polling (~6-10ms),
/// escalating to `.accurate` only when `.fast` sees header-like text that needs diacritic confirmation.
private func recognizeHeaderGated(in image: CGImage, languages: [String], fastGate: Bool) -> (String, Float, Double?, Bool) {
    if !fastGate {
        let (txt, conf, midY) = recognizeHeaderWithMidY(in: image, languages: languages, fast: false)
        return (txt, conf, midY, looksLikeAugmentHeader(txt))
    }
    let (fastTxt, fastConf, fastMidY) = recognizeHeaderWithMidY(in: image, languages: languages, fast: true)
    if looksLikeAugmentHeader(fastTxt) {
        return (fastTxt, fastConf, fastMidY, true)
    }
    if mightBeAugmentHeader(fastTxt) {
        let (accTxt, accConf, accMidY) = recognizeHeaderWithMidY(in: image, languages: languages, fast: false)
        return (accTxt, accConf, accMidY, looksLikeAugmentHeader(accTxt))
    }
    return (fastTxt, fastConf, fastMidY, false)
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

private final class HeaderRegionSkipCache: @unchecked Sendable {
    static let shared = HeaderRegionSkipCache()
    private let lock = NSLock()
    private var lastNonMatchTopHash: UInt64 = 0
    private var lastNonMatchArmoryHash: UInt64 = 0

    func shouldSkipTop(_ hash: UInt64) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return hash != 0 && hash == lastNonMatchTopHash
    }

    func shouldSkipArmory(_ hash: UInt64) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return hash != 0 && hash == lastNonMatchArmoryHash
    }

    func recordTop(_ hash: UInt64, matched: Bool) {
        lock.lock()
        lastNonMatchTopHash = matched ? 0 : hash
        lock.unlock()
    }

    func recordArmory(_ hash: UInt64, matched: Bool) {
        lock.lock()
        lastNonMatchArmoryHash = matched ? 0 : hash
        lock.unlock()
    }
}

private final class CardBandCache: @unchecked Sendable {
    static let shared = CardBandCache()
    private let lock = NSLock()
    private var lastHash: UInt64 = 0
    private var lastIsArmory: Bool = false
    private var lastSlots: [SlotResult] = []

    func lookup(_ hash: UInt64, isArmory: Bool) -> [SlotResult]? {
        lock.lock()
        defer { lock.unlock() }
        if hash != 0 && hash == lastHash && isArmory == lastIsArmory && !lastSlots.isEmpty {
            return lastSlots
        }
        return nil
    }

    func store(_ hash: UInt64, isArmory: Bool, slots: [SlotResult]) {
        lock.lock()
        lastHash = hash
        lastIsArmory = isArmory
        lastSlots = slots
        lock.unlock()
    }

    func clear() {
        lock.lock()
        lastHash = 0
        lastSlots = []
        lock.unlock()
    }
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

    let allowRegionSkip = fastGate && prevHash != nil

    var headerText = ""
    var headerMatched = false
    var isBottomArmory = false
    var headerFullNormY: Double? = nil

    // 1. Check top Augment header using 2-stage gate (.fast first in background, .accurate confirmation if needed)
    if let hImg = topHeaderImg, !(allowRegionSkip && HeaderRegionSkipCache.shared.shouldSkipTop(topHash)) {
        let (txt, _, midYInCrop, matched) = recognizeHeaderGated(in: hImg, languages: languages, fastGate: fastGate)
        HeaderRegionSkipCache.shared.recordTop(topHash, matched: matched)
        if matched {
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
    if !headerMatched, let aImg = armoryHeaderImg, !(allowRegionSkip && HeaderRegionSkipCache.shared.shouldSkipArmory(armoryHash)) {
        let (txt, _, midYInCrop, matched) = recognizeHeaderGated(in: aImg, languages: languages, fastGate: fastGate)
        HeaderRegionSkipCache.shared.recordArmory(armoryHash, matched: matched)
        if matched {
            headerText = txt
            headerMatched = true
            isBottomArmory = true
            if let relY = midYInCrop {
                armoryHeaderFullNormY = armoryHeaderBox.y + relY * armoryHeaderBox.h
            }
        }
    }

    if fastGate && !headerMatched {
        CardBandCache.shared.clear()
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
            let bandHash = computeRegionFingerprint(bandImg)
            if fastGate, let cachedSlots = CardBandCache.shared.lookup(bandHash, isArmory: true) {
                slots = cachedSlots
            } else {
                let parsed = recognizeCardSlotsSinglePass(
                    in: bandImg,
                    fullImage: image,
                    bandBox: bandBox,
                    languages: languages,
                    isBottomArmory: true,
                    useFullNormalized: true,
                    armoryBadgeNormY: badgeY
                )
                if !parsed.isEmpty {
                    CardBandCache.shared.store(bandHash, isArmory: true, slots: parsed)
                }
                slots = parsed
            }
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
            let bandHash = computeRegionFingerprint(bandImg)
            if fastGate, let cachedSlots = CardBandCache.shared.lookup(bandHash, isArmory: false) {
                slots = cachedSlots
            } else {
                let parsed = recognizeCardSlotsSinglePass(
                    in: bandImg,
                    fullImage: image,
                    bandBox: bandBox,
                    languages: languages,
                    isBottomArmory: false,
                    useFullNormalized: true
                )
                if !parsed.isEmpty {
                    CardBandCache.shared.store(bandHash, isArmory: false, slots: parsed)
                }
                slots = parsed
            }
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
private func findBestTftWindow(in sc: SCShareableContent, preferredWindowID: UInt32, allowLobby: Bool) -> SCWindow? {
    if preferredWindowID > 0, let w = sc.windows.first(where: { $0.windowID == preferredWindowID }) {
        return w
    }
    var bestGame: (SCWindow, CGFloat)? = nil
    var bestLobby: (SCWindow, CGFloat)? = nil

    for w in sc.windows {
        guard w.windowLayer == 0, w.frame.width >= 400, w.frame.height >= 300 else { continue }
        let owner = w.owningApplication?.applicationName ?? ""
        let bundle = w.owningApplication?.bundleIdentifier ?? ""
        let ownerLower = owner.lowercased()
        let bundleLower = bundle.lowercased()
        if ownerLower.contains("helper") || ownerLower.contains("crash")
            || bundleLower.contains("helper") || bundleLower.contains("crash") {
            continue
        }

        let isLobby = ownerLower.contains("leagueclient") || bundleLower.contains("leagueclient")
        let isGame = !isLobby && (
            bundleLower.contains("com.riotgames.league")
            || ownerLower == "league of legends"
            || ownerLower == "leagueoflegends"
            || ownerLower == "teamfight tactics"
            || ownerLower.contains("tftclient")
            || owner.contains("Đấu Trường Chân Lý")
        )

        let area = w.frame.width * w.frame.height
        if isGame {
            if bestGame == nil || area > bestGame!.1 {
                bestGame = (w, area)
            }
        } else if allowLobby && isLobby {
            if bestLobby == nil || area > bestLobby!.1 {
                bestLobby = (w, area)
            }
        }
    }
    return bestGame?.0 ?? bestLobby?.0
}

@available(macOS 14.0, *)
private final class CaptureCache: @unchecked Sendable {
    static let shared = CaptureCache()
    private let lock = NSLock()

    struct CachedFilter {
        let windowID: UInt32
        let filter: SCContentFilter
        let width: Int
        let height: Int
        let targetFrame: CGRect?
        let expiresAt: Date
    }

    struct CachedFrame {
        let windowID: UInt32
        let image: CGImage
        let capturedAt: Date
    }

    private var cachedFilter: CachedFilter?
    private var cachedFrame: CachedFrame?

    func getFreshFrame(windowID: UInt32, maxAge: TimeInterval = 0.85) -> CGImage? {
        lock.lock()
        defer { lock.unlock() }
        if let f = cachedFrame {
            if Date().timeIntervalSince(f.capturedAt) <= maxAge {
                if f.windowID == windowID {
                    return f.image
                }
            } else {
                // Release expired CGImage immediately instead of holding ~6MB in RAM
                cachedFrame = nil
            }
        }
        return nil
    }

    func storeFrame(windowID: UInt32, image: CGImage) {
        lock.lock()
        cachedFrame = CachedFrame(windowID: windowID, image: image, capturedAt: Date())
        lock.unlock()
    }

    func getFilter(windowID: UInt32) -> CachedFilter? {
        lock.lock()
        defer { lock.unlock() }
        if let cf = cachedFilter,
           cf.windowID == windowID,
           Date() < cf.expiresAt {
            return cf
        }
        return nil
    }

    func storeFilter(windowID: UInt32, filter: SCContentFilter, width: Int, height: Int, targetFrame: CGRect?) {
        lock.lock()
        cachedFilter = CachedFilter(
            windowID: windowID,
            filter: filter,
            width: width,
            height: height,
            targetFrame: targetFrame,
            expiresAt: Date().addingTimeInterval(5.0)
        )
        lock.unlock()
    }

    func invalidateFilter() {
        lock.lock()
        cachedFilter = nil
        lock.unlock()
    }
}

@available(macOS 14.0, *)
private func captureWindowOrDisplay(windowID: UInt32, allowFrameReuse: Bool = true, maxFrameAge: TimeInterval = 0.85) async throws -> CGImage {
    if allowFrameReuse, let reused = CaptureCache.shared.getFreshFrame(windowID: windowID, maxAge: maxFrameAge) {
        return reused
    }

    let filter: SCContentFilter
    let width: Int
    let height: Int
    var targetFrame: CGRect? = nil
    var fetchedContent: SCShareableContent? = nil

    if let cached = CaptureCache.shared.getFilter(windowID: windowID) {
        filter = cached.filter
        width = cached.width
        height = cached.height
        targetFrame = cached.targetFrame
    } else {
        var content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        var matchedWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: false)
        if matchedWin == nil {
            // Retry including off-screen/fullscreen Space windows (important on MacBook Pro fullscreen)
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
            matchedWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: true)
        }
        fetchedContent = content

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
        CaptureCache.shared.storeFilter(windowID: windowID, filter: filter, width: width, height: height, targetFrame: targetFrame)
    }

    let config = SCStreamConfiguration()
    // Cap capture resolution to 1600px wide (crisp Retina OCR on 3024x1964 while keeping bandwidth low)
    let scale = min(1.0, 1600.0 / Double(max(1, width)))
    config.width = max(2, (Int(Double(width) * scale) / 2) * 2)
    config.height = max(2, (Int(Double(height) * scale) / 2) * 2)
    config.scalesToFit = true
    config.showsCursor = false

    do {
        let img = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        CaptureCache.shared.storeFrame(windowID: windowID, image: img)
        return img
    } catch {
        CaptureCache.shared.invalidateFilter()
        // Never retry on TCC permission denial (SCStreamError.userDeclined = -3801)
        if (error as NSError).code == -3801 {
            throw error
        }
        // Fallback to capturing the display containing TFT if single-window Metal surface is transiently busy
        let content: SCShareableContent
        if let existing = fetchedContent {
            content = existing
        } else {
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
        }
        let fallbackDisplay = targetFrame.flatMap { tf in
            content.displays.first(where: { $0.frame.intersects(tf) })
        } ?? content.displays.first
        if let display = fallbackDisplay {
            let dispFilter = SCContentFilter(display: display, excludingWindows: [])
            let dScale = min(1.0, 1600.0 / Double(max(1, display.width)))
            config.width = max(2, (Int(Double(display.width) * dScale) / 2) * 2)
            config.height = max(2, (Int(Double(display.height) * dScale) / 2) * 2)
            config.scalesToFit = true
            let img = try await SCScreenshotManager.captureImage(contentFilter: dispFilter, configuration: config)
            CaptureCache.shared.storeFrame(windowID: windowID, image: img)
            return img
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
                let img = try await captureWindowOrDisplay(windowID: windowId, allowFrameReuse: fastGate)
                box.output = autoreleasepool {
                    scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, prevHash: prevHash, startTime: startTime)
                }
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

    func lookupStrip(_ idx: Int, hash: UInt64, minInterval: TimeInterval, now: Date) -> [BoardOcrLine]? {
        lock.lock()
        defer { lock.unlock() }
        guard idx >= 0 && idx < stripHashes.count else { return nil }
        if hash != 0 && hash == stripHashes[idx] {
            return stripLines[idx]
        }
        if minInterval > 0 && stripLastRunAt[idx] != .distantPast && now.timeIntervalSince(stripLastRunAt[idx]) < minInterval {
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
    // Upscale narrow OR short HUD strips (e.g. 1280x720 top stage bar or thin shop name band)
    // so Apple Vision reliably detects small 1-2 digit gold/stage/HP badges.
    if !fast && cropped.width > 0 && cropped.height > 0 && (cropped.width < 650 || cropped.height < 160) {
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

private func scanBoardOcrImage(_ image: CGImage, languages: [String], fast: Bool, startTime: Date) -> BoardOcrOutput {
    return autoreleasepool {
        var lines: [BoardOcrLine] = []

        if fast {
            // Background round-tracker mode: 5 targeted HUD strips with pixel-fingerprint caching.
            // Splitting Gold and Shop Champion Name strip into tight boxes ensures 2x upscaling on
            // 720p-1080p/16:10 screens and zero trait-row noise, while keeping hash-hit cost at 0ms.
            let hudStrips: [(box: CropBox, useFast: Bool, langs: [String], minInterval: TimeInterval)] = [
                // 0: Top stage badge & opponent banner
                (CropBox(x: 0.24, y: 0.00, w: 0.52, h: 0.14), false, ["en-US"], 1.5),
                // 1: Bottom-left level & XP
                (CropBox(x: 0.06, y: 0.78, w: 0.30, h: 0.12), false, languages, 1.2),
                // 2: Bottom-center gold badge (hash-cached, 0ms when unchanged, instant during roll-downs)
                (CropBox(x: 0.38, y: 0.76, w: 0.22, h: 0.14), false, ["en-US"], 0.0),
                // 3: Bottom shop champion names (generous top/bottom margin so Vision detects text cleanly; Rust filters y >= 0.950)
                (CropBox(x: 0.20, y: 0.935, w: 0.68, h: 0.065), false, ["en-US"], 0.0),
                // 4: Right lobby HP sidebar
                (CropBox(x: 0.73, y: 0.09, w: 0.27, h: 0.82), false, ["en-US"], 1.2),
            ]
            let now = Date()
            do {
                for (idx, cfg) in hudStrips.enumerated() {
                    guard let strip = cropFullNormalized(image, box: cfg.box) else { continue }
                    let stripHash = computeRegionFingerprint(strip)
                    if let cached = BoardOcrFastCache.shared.lookupStrip(idx, hash: stripHash, minInterval: cfg.minInterval, now: now) {
                        lines.append(contentsOf: cached)
                    } else {
                        var stripOut: [BoardOcrLine] = []
                        try runVisionOnCroppedStrip(
                            strip,
                            box: cfg.box,
                            languages: cfg.langs,
                            fast: cfg.useFast,
                            usesLanguageCorrection: false,
                            out: &stripOut
                        )
                        BoardOcrFastCache.shared.storeStrip(idx, hash: stripHash, lines: stripOut, now: now)
                        lines.append(contentsOf: stripOut)
                    }
                }
            } catch {
                let elapsed = Int(Date().timeIntervalSince(startTime) * 1000)
                return BoardOcrOutput(
                    ok: false,
                    error: error.localizedDescription,
                    lines: [],
                    portrait_patches: [],
                    image_width: image.width,
                    image_height: image.height,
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
    _ fast: Bool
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
        return encodeBoardOcrOutput(scanBoardOcrImage(img, languages: languages, fast: fast, startTime: startTime))
    }

    if #available(macOS 14.0, *) {
        let sem = DispatchSemaphore(value: 0)
        final class Box: @unchecked Sendable {
            var output: BoardOcrOutput?
        }
        let box = Box()
        Task.detached(priority: .userInitiated) {
            do {
                let img = try await captureWindowOrDisplay(windowID: windowId, allowFrameReuse: fast, maxFrameAge: 0.20)
                box.output = scanBoardOcrImage(img, languages: languages, fast: fast, startTime: startTime)
            } catch {
                box.output = BoardOcrOutput(
                    ok: false,
                    error: error.localizedDescription,
                    lines: [],
                    portrait_patches: [],
                    image_width: 0,
                    image_height: 0,
                    elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)
                )
            }
            sem.signal()
        }
        sem.wait()
        if let out = box.output {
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

        if let targetWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: false) {
            filter = SCContentFilter(desktopIndependentWindow: targetWin)
            rawW = max(2, Int(targetWin.frame.width))
            rawH = max(2, Int(targetWin.frame.height))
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

// ── Zero-subprocess macOS NSPasteboard helpers ──────────────────────────────

private final class ClipboardCache: @unchecked Sendable {
    static let shared = ClipboardCache()
    private let lock = NSLock()
    private var lastChangeCount: Int = -1
    private var lastText: String = ""

    func readString() -> String {
        let pb = NSPasteboard.general
        let count = pb.changeCount
        lock.lock()
        if count == lastChangeCount {
            let cached = lastText
            lock.unlock()
            return cached
        }
        lock.unlock()

        let text = pb.string(forType: .string) ?? ""
        lock.lock()
        lastChangeCount = count
        lastText = text
        lock.unlock()
        return text
    }

    func writeString(_ text: String) -> Bool {
        let pb = NSPasteboard.general
        pb.clearContents()
        let ok = pb.setString(text, forType: .string)
        if ok {
            lock.lock()
            lastChangeCount = pb.changeCount
            lastText = text
            lock.unlock()
        }
        return ok
    }
}

@_cdecl("hexforge_read_clipboard")
public func hexforge_read_clipboard() -> UnsafeMutablePointer<CChar>? {
    let text = ClipboardCache.shared.readString()
    return strdup(text)
}

@_cdecl("hexforge_copy_clipboard")
public func hexforge_copy_clipboard(_ textC: UnsafePointer<CChar>?) -> Bool {
    guard let ptr = textC else { return false }
    return ClipboardCache.shared.writeString(String(cString: ptr))
}
