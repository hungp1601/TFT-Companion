import Foundation
import CoreGraphics
@preconcurrency import ScreenCaptureKit

private struct SlotResult: Codable {
    let index: Int
    let text: String
    /// What the scan caught of the description under the title.
    let detail: String
    let confidence: Float
    let anchor_x: Double?
    let anchor_y: Double?
}

private struct ScanOutput: Codable {
    let ok: Bool
    let error: String?
    let is_augment_screen: Bool
    let is_bottom_armory: Bool
    let skipped_unchanged: Bool
    let header_hash: String
    let header_text: String
    let slots: [SlotResult]
    let elapsed_ms: Int
}

private func recognizeHeaderWithMidY(in image: CGImage, languages: [String], fast: Bool) -> (String, Float, Double?) {
    var recognizedLines: [String] = []
    var totalConf: Float = 0
    var count: Int = 0
    var matchedMidYFromTop: Double? = nil
    var firstMidYFromTop: Double? = nil

    let lines = (try? Ocr.read(image, TextOptions(languages: languages, fast: fast, correction: !fast))) ?? []
    for line in lines {
        let yFromTop = 1.0 - Double(line.box.midY)
        if firstMidYFromTop == nil {
            firstMidYFromTop = yFromTop
        }
        if matchedMidYFromTop == nil && looksLikeAugmentHeader(line.text) {
            matchedMidYFromTop = yFromTop
        }
        recognizedLines.append(line.text)
        totalConf += line.confidence
        count += 1
    }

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
        // Augment headers (EN + VI + KO)
        "choose one", "choose an augment", "select an augment",
        "chọn một", "chon mot", "chọn lõi", "chon loi", "nâng cấp", "nang cap",
        "하나 선택", "증강 선택", "증강을 선택", "증강",
        // Item Anvil / Artifact / Radiant Armory headers (EN + VI + KO)
        "choose an item", "select an item", "armory", "artifact", "radiant", "anvil",
        "chọn 1", "chon 1", "trang bị", "trang bi", "tạo tác", "tao tac",
        "vật phẩm", "vat pham", "vũ khí", "vu khi", "lò rèn", "lo ren", "búa rèn", "bua ren",
        "아이템 선택", "아이템을 선택", "무기고", "유물", "찬란한", "모루", "완성 아이템", "조합 아이템"
    ]
    return keywords.contains { lower.contains($0) }
}

/// Loose pre-filter for 2-stage header gating: decides if `.fast` OCR output could possibly be
/// a Vietnamese/English/Korean augment or armory header that warrants `.accurate` confirmation.
private func mightBeAugmentHeader(_ text: String) -> Bool {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty || trimmed.count > 64 {
        return false
    }
    let lower = trimmed.lowercased()
    // Avoid short 3-letter ASCII stems ("ren", "cap", "tao", "mot", "vu") that match opponent names
    let stems = [
        "chọn", "chon", "lõi", "nâng", "cấp", "tạo", "tác", "vật", "vũ", "rèn",
        "choose", "select", "augment", "armory", "artifact", "radiant", "anvil",
        "선택", "증강", "무기고", "유물", "찬란", "모루", "아이템"
    ]
    return stems.contains { lower.contains($0) }
}

private func readsKorean(_ languages: [String]) -> Bool {
    languages.first == "ko-KR"
}

/// Two-stage header recognition: uses `.fast` OCR first during background polling (~6-10ms),
/// escalating to `.accurate` only when `.fast` sees header-like text that needs diacritic confirmation.
/// `.fast` cannot read Hangul ("증강 선택" comes out as "X7FA-IEH"), so for Korean any text at all counts.
private func recognizeHeaderGated(in image: CGImage, languages: [String], fastGate: Bool) -> (String, Float, Double?, Bool) {
    if !fastGate {
        let (txt, conf, midY) = recognizeHeaderWithMidY(in: image, languages: languages, fast: false)
        return (txt, conf, midY, looksLikeAugmentHeader(txt))
    }
    let (fastTxt, fastConf, fastMidY) = recognizeHeaderWithMidY(in: image, languages: languages, fast: true)
    if looksLikeAugmentHeader(fastTxt) {
        return (fastTxt, fastConf, fastMidY, true)
    }
    if mightBeAugmentHeader(fastTxt) || (readsKorean(languages) && !fastTxt.isEmpty) {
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

    let allObs = ((try? Ocr.read(ocrInputImg, TextOptions(languages: languages))) ?? []).map { line in
        ObsItem(
            text: line.text,
            conf: line.confidence,
            height: line.box.height,
            midX: Double(line.box.midX),
            midYFromTop: 1.0 - Double(line.box.midY)
        )
    }

    if allObs.isEmpty {
        return []
    }

    // Cluster observations left-to-right by horizontal center gap
    let gapThreshold = isBottomArmory ? 0.08 : 0.16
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

    var rawSlots: [(text: String, detail: String, conf: Float, x: Double, y: Double)] = []
    for cluster in clusters {
        let ordered = cluster.sorted { $0.midYFromTop < $1.midYFromTop }
        let topLineY = ordered.first?.midYFromTop ?? 0.0
        // Keep only the card title band near the top line; exclude description body lines below
        let titleBand = isBottomArmory ? 0.28 : 0.235
        let nearTop = ordered.filter { $0.midYFromTop <= topLineY + titleBand }
        let pool = nearTop.isEmpty ? ordered : nearTop
        let maxH = pool.map { $0.height }.max() ?? 0
        let titleItems = pool.filter { $0.height >= maxH * 0.72 }
        let chosen = titleItems.isEmpty ? pool : titleItems
        let text = chosen.map { $0.text }.joined(separator: " ")
        let titleBottom = chosen.map { $0.midYFromTop }.max() ?? topLineY
        let detail = ordered.filter { $0.midYFromTop > titleBottom }
            .map { $0.text }.joined(separator: " ")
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
        rawSlots.append((text, detail, conf, normX, badgeNormY))
    }

    let sharedY = rawSlots.reduce(0.0) { $0 + $1.y } / Double(rawSlots.count)
    return rawSlots.enumerated().map { (idx, s) in
        SlotResult(
            index: idx,
            text: s.text,
            detail: s.detail,
            confidence: s.conf,
            anchor_x: s.x,
            anchor_y: sharedY
        )
    }
}

/// Vision skips two-letter Korean titles ("초월") in the wide band but reads them in a crop of one
/// card: look again at each third of the band that gave nothing.
private func addMissedCards(to found: [SlotResult], image: CGImage, bandBox: CropBox, languages: [String]) -> [SlotResult] {
    let width = bandBox.w / 3
    var cards = found
    for i in 0..<3 {
        let box = CropBox(x: bandBox.x + Double(i) * width, y: bandBox.y, w: width, h: bandBox.h)
        if found.contains(where: { (box.x..<box.x + width).contains($0.anchor_x ?? 0) }) { continue }
        guard let cardImg = cropFullNormalized(image, box: box) else { continue }
        cards += recognizeCardSlotsSinglePass(
            in: cardImg,
            fullImage: image,
            bandBox: box,
            languages: languages,
            isBottomArmory: false,
            useFullNormalized: true
        ).prefix(1)
    }
    let anchorY = found[0].anchor_y
    return cards.sorted { ($0.anchor_x ?? 0) < ($1.anchor_x ?? 0) }.enumerated().map { (idx, s) in
        SlotResult(index: idx, text: s.text, detail: s.detail, confidence: s.confidence, anchor_x: s.anchor_x, anchor_y: anchorY)
    }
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

/// Reuse a recognized header while its region is unchanged. Rerolls then need
/// only the card-title pass, and an unchanged band can skip both Vision passes.
private final class MatchedHeaderCache: @unchecked Sendable {
    struct Hit {
        let topHash: UInt64
        let armoryHash: UInt64
        let yOffset: Double
        let text: String
        let isArmory: Bool
        let headerY: Double?
    }
    static let shared = MatchedHeaderCache()
    private let lock = NSLock()
    private var last: Hit? = nil

    func lookup(topHash: UInt64, armoryHash: UInt64, yOffset: Double) -> Hit? {
        lock.lock()
        defer { lock.unlock() }
        guard let hit = last, topHash != 0, hit.topHash == topHash, hit.yOffset == yOffset else { return nil }
        // The armory header sits in its own region: it must be unchanged too.
        if hit.isArmory && (armoryHash == 0 || hit.armoryHash != armoryHash) { return nil }
        return hit
    }

    func store(_ hit: Hit) {
        lock.lock()
        last = hit
        lock.unlock()
    }

    func clear() {
        lock.lock()
        last = nil
        lock.unlock()
    }
}

/// Augment card-title band: TFT scales the modal vertically with window height across 16:9, 16:10
/// and 3024x1964, card titles sit ~0.252 below the "Chọn Một" / "Choose One" header. The band also
/// takes in the first two lines of the description, which tell augments with one title apart.
private func augmentBandBox(headerFullNormY: Double?, yOffset: Double) -> CropBox {
    let baseHeaderY = headerFullNormY ?? 0.215
    let bandY = max(0.34, min(0.64, baseHeaderY + 0.252 + yOffset))
    return CropBox(x: 0.14, y: bandY, w: 0.72, h: 0.125)
}

/// Item Anvil / Artifact Armory title band below the bottom header (full-image coordinates, so it
/// stays accurate across 16:9, 16:10 and 3024x1964), plus the badge row used for anchors.
private func armoryBandGeometry(armoryHeaderY: Double?) -> (CropBox, Double) {
    let baseArmoryY = armoryHeaderY ?? 0.755
    let bandY = max(0.74, min(0.86, baseArmoryY + 0.040))
    let bandH = min(0.145, max(0.08, 0.99 - bandY))
    let badgeY = max(0.55, min(0.74, baseArmoryY - 0.075))
    return (CropBox(x: 0.12, y: bandY, w: 0.76, h: bandH), badgeY)
}

private func scanCGImage(_ image: CGImage, yOffset: Double, languages: [String], fastGate: Bool, carefulHeader: Bool, prevHash: UInt64?, startTime: Date) -> ScanOutput {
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
        return ScanOutput(ok: true, error: nil, is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: true, header_hash: curHashHex, header_text: "", slots: [], elapsed_ms: elapsed)
    }

    let cachedHeader = fastGate ? MatchedHeaderCache.shared.lookup(
        topHash: topHash, armoryHash: armoryHash, yOffset: yOffset
    ) : nil

    let allowRegionSkip = fastGate && prevHash != nil

    var headerText = cachedHeader?.text ?? ""
    var headerMatched = cachedHeader != nil
    var isBottomArmory = cachedHeader?.isArmory ?? false
    var headerFullNormY = cachedHeader?.headerY

    // 1. Check top Augment header using 2-stage gate (.fast first in background, .accurate confirmation if needed)
    if !headerMatched, let hImg = topHeaderImg, !(allowRegionSkip && HeaderRegionSkipCache.shared.shouldSkipTop(topHash)) {
        var (txt, _, midYInCrop, matched) = recognizeHeaderGated(in: hImg, languages: languages, fastGate: fastGate)
        var readBox = topHeaderBox
        // `.fast` misses about a third of real "Chọn Một" headers, which showed the cards late and
        // closed them mid-choice. When an offer is due, look again closely, just around the header.
        if !matched && fastGate && carefulHeader {
            let closeBox = CropBox(x: 0.38, y: max(0.02, 0.12 + yOffset), w: 0.24, h: 0.14)
            if let closeImg = cropUiCentered(image, box: closeBox) {
                let close = recognizeHeaderWithMidY(in: closeImg, languages: languages, fast: false)
                if looksLikeAugmentHeader(close.0) {
                    (txt, midYInCrop, matched, readBox) = (close.0, close.2, true, closeBox)
                }
            }
        }
        HeaderRegionSkipCache.shared.recordTop(topHash, matched: matched)
        if matched {
            headerText = txt
            headerMatched = true
            if let relY = midYInCrop {
                let imgW = max(1.0, Double(image.width))
                let imgH = max(1.0, Double(image.height))
                let uiH = min(imgH, imgW * (9.0 / 16.0))
                let uiTop = (imgH - uiH) * 0.5
                let frameHeaderY = readBox.y + relY * readBox.h
                headerFullNormY = (uiTop + frameHeaderY * uiH) / imgH
            }
        }
    }

    // 2. If no top Augment header, check bottom Item Anvil / Artifact Armory header ("Chọn Một" at y ≈ 0.72..0.80)
    if !headerMatched, let aImg = armoryHeaderImg, !(allowRegionSkip && HeaderRegionSkipCache.shared.shouldSkipArmory(armoryHash)) {
        let (txt, _, midYInCrop, matched) = recognizeHeaderGated(in: aImg, languages: languages, fastGate: fastGate)
        HeaderRegionSkipCache.shared.recordArmory(armoryHash, matched: matched)
        if matched {
            headerText = txt
            headerMatched = true
            isBottomArmory = true
            if let relY = midYInCrop {
                headerFullNormY = armoryHeaderBox.y + relY * armoryHeaderBox.h
            }
        }
    }

    if headerMatched {
        MatchedHeaderCache.shared.store(MatchedHeaderCache.Hit(
            topHash: topHash,
            armoryHash: armoryHash,
            yOffset: yOffset,
            text: headerText,
            isArmory: isBottomArmory,
            headerY: headerFullNormY
        ))
    } else {
        MatchedHeaderCache.shared.clear()
    }

    if fastGate && !headerMatched {
        CardBandCache.shared.clear()
        let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)
        return ScanOutput(ok: true, error: nil, is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: false, header_hash: curHashHex, header_text: headerText, slots: [], elapsed_ms: elapsed)
    }

    let slots: [SlotResult]
    if isBottomArmory {
        let (bandBox, badgeY) = armoryBandGeometry(armoryHeaderY: headerFullNormY)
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
        let bandBox = augmentBandBox(headerFullNormY: headerFullNormY, yOffset: yOffset)
        if let bandImg = cropFullNormalized(image, box: bandBox) {
            let bandHash = computeRegionFingerprint(bandImg)
            if fastGate, let cachedSlots = CardBandCache.shared.lookup(bandHash, isArmory: false) {
                slots = cachedSlots
            } else {
                var parsed = recognizeCardSlotsSinglePass(
                    in: bandImg,
                    fullImage: image,
                    bandBox: bandBox,
                    languages: languages,
                    isBottomArmory: false,
                    useFullNormalized: true
                )
                if headerMatched && readsKorean(languages) && (1...2).contains(parsed.count) {
                    parsed = addMissedCards(to: parsed, image: image, bandBox: bandBox, languages: languages)
                }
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

    return ScanOutput(ok: true, error: nil, is_augment_screen: isAugment, is_bottom_armory: isBottomArmory, skipped_unchanged: false, header_hash: curHashHex, header_text: headerText, slots: slots, elapsed_ms: elapsed)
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
    _ carefulHeader: Bool,
    _ prevHashC: UnsafePointer<CChar>?,
    _ langC: UnsafePointer<CChar>?
) -> UnsafeMutablePointer<CChar>? {
    let startTime = Date()
    let imagePath = imagePathC.map { String(cString: $0) }
    let prevHashStr = prevHashC.map { String(cString: $0) }
    let prevHash = prevHashStr.flatMap { UInt64($0, radix: 16) }
    let langStr = langC.map { String(cString: $0) }
    let languages: [String]
    switch langStr {
    case "ko":
        languages = ["ko-KR", "en-US"]
    case "en":
        languages = ["en-US", "vi-VN"]
    default:
        // No "ko-KR" here: Vision reads no Hangul unless Korean comes first
        languages = ["vi-VN", "en-US"]
    }

    if let path = imagePath, !path.isEmpty {
        guard let img = loadImageFromFile(path) else {
            return encodeOutput(ScanOutput(ok: false, error: "Could not load image at \(path)", is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0))
        }
        return encodeOutput(scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, carefulHeader: carefulHeader, prevHash: prevHash, startTime: startTime))
    }

    if #available(macOS 14.0, *) {
        let sem = DispatchSemaphore(value: 0)
        final class Box: @unchecked Sendable {
            let lock = NSLock()
            var output: ScanOutput?
        }
        let box = Box()
        Task.detached(priority: .userInitiated) {
            let res: ScanOutput
            do {
                // Reuse only a recent shared board capture, never the preceding
                // scanner tick (400 ms in game, 180 ms while choosing).
                let frameAge: TimeInterval = prevHash == nil ? 0.06 : 0.12
                let img = try await captureWindowOrDisplay(windowID: windowId, allowFrameReuse: fastGate, maxFrameAge: frameAge, allowDisplayFallback: !fastGate)
                guard let scanned = await Ocr.run(on: Ocr.augmentQueue, since: startTime, {
                    scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, carefulHeader: carefulHeader, prevHash: prevHash, startTime: startTime)
                }) else { return }
                res = scanned
            } catch {
                res = ScanOutput(ok: false, error: error.localizedDescription, is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0)
            }
            box.lock.withLock { box.output = res }
            sem.signal()
        }
        if sem.wait(timeout: .now() + Ocr.scanTimeout) == .timedOut {
            return encodeOutput(ScanOutput(ok: false, error: "Augment scan timed out", is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: Int(Date().timeIntervalSince(startTime) * 1000)))
        }
        box.lock.lock()
        let out = box.output
        box.lock.unlock()
        if let out = out {
            return encodeOutput(out)
        }
    }

    return encodeOutput(ScanOutput(ok: false, error: "ScreenCaptureKit requires macOS 14.0+", is_augment_screen: false, is_bottom_armory: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0))
}
