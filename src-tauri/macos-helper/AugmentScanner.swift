import Foundation
import CoreGraphics
import ImageIO
import Vision
@preconcurrency import ScreenCaptureKit

struct SlotResult: Codable {
    let index: Int
    let text: String
    let confidence: Float
}

struct ScanOutput: Codable {
    let ok: Bool
    let error: String?
    let is_augment_screen: Bool
    let skipped_unchanged: Bool
    let header_hash: String
    let header_text: String
    let slots: [SlotResult]
    let elapsed_ms: Int
}

struct PermissionOutput: Codable {
    let screen_recording: Bool
}

// Normalized crop boxes (top-left origin: x, y, w, h in 0..1)
// Calibrated for TFT 16:9 / 16:10 augment selection screen
struct CropBox {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

/// Crop using a 16:9 HUD safe-frame centered both horizontally and vertically.
/// Automatically adapts to 16:9 (1080p/2K/4K), MacBook 16:10 / 15.4:10, and 21:9 / 32:9 Ultrawide.
func cropUiCentered(_ image: CGImage, box: CropBox) -> CGImage? {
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

func recognizeTextWithMidY(in image: CGImage, languages: [String], fast: Bool = false) -> (String, Float, Double?) {
    var recognizedLines: [String] = []
    var totalConf: Float = 0
    var count: Int = 0
    var firstMidYFromTop: Double? = nil

    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            if let top = obs.topCandidates(1).first {
                let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    if firstMidYFromTop == nil {
                        // Vision origin is bottom-left; convert to top-left normalized Y
                        firstMidYFromTop = 1.0 - Double(obs.boundingBox.midY)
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
    return (text, avgConf, firstMidYFromTop)
}

func looksLikeAugmentHeader(_ text: String) -> Bool {
    let lower = text.lowercased()
    let keywords = [
        "choose one", "choose an augment", "select an augment",
        "chọn một", "chon mot", "chọn lõi", "chon loi", "nâng cấp", "nang cap",
        "armory", "anvil", "kho vũ khí", "kho vu khi", "rương trang bị", "ruong trang bi",
        "búa rèn", "bua ren", "tạo tác", "tao tac", "trang bị"
    ]
    return keywords.contains { lower.contains($0) }
}

func looksLikeItemArmoryHeader(_ text: String) -> Bool {
    let lower = text.lowercased()
    let keywords = [
        "armory", "anvil", "kho vũ khí", "kho vu khi", "rương trang bị", "ruong trang bi",
        "búa rèn", "bua ren", "tạo tác", "tao tac", "trang bị"
    ]
    return keywords.contains { lower.contains($0) }
}

func recognizeCardsSinglePass(in image: CGImage, languages: [String], forceFour: Bool) -> [SlotResult] {
    var obsList: [(String, Float, CGFloat, CGFloat)] = []

    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        let sorted = observations.sorted { $0.boundingBox.midY > $1.boundingBox.midY }
        for obs in sorted {
            guard let top = obs.topCandidates(1).first else { continue }
            let trimmed = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty { continue }
            obsList.append((trimmed, top.confidence, obs.boundingBox.height, obs.boundingBox.midX))
        }
    }
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = languages

    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    try? handler.perform([request])

    let slotCount = forceFour ? 4 : 3
    var buckets: [[(String, Float, CGFloat)]] = Array(repeating: [], count: slotCount)

    for (text, conf, h, midX) in obsList {
        let idx = min(slotCount - 1, max(0, Int(midX * CGFloat(slotCount))))
        buckets[idx].append((text, conf, h))
    }

    return (0..<slotCount).map { idx in
        let items = buckets[idx]
        let maxH = items.map { $0.2 }.max() ?? 0
        let titleItems = items.filter { $0.2 >= maxH * 0.72 }
        let chosen = titleItems.isEmpty ? items : titleItems
        let text = chosen.map { $0.0 }.joined(separator: " ")
        let conf = chosen.isEmpty ? Float(0) : chosen.reduce(Float(0)) { $0 + $1.1 } / Float(chosen.count)
        return SlotResult(index: idx, text: text, confidence: conf)
    }
}

/// Compute a fast 64-bit quantized perceptual fingerprint on a 32x16 grayscale downsample (<0.5ms).
/// Quantizes each pixel to 16 levels (>> 4) so minor compression/animation noise is ignored,
/// while text appearing/disappearing on a dark background changes the hash reliably.
func computeRegionFingerprint(_ image: CGImage) -> UInt64 {
    let w = 32
    let h = 16
    var pixels = [UInt8](repeating: 0, count: w * h)
    let colorSpace = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: &pixels,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: w,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else {
        return 0
    }
    ctx.interpolationQuality = .medium
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))

    var hash: UInt64 = 14695981039346656037 // FNV-1a offset basis
    for p in pixels {
        let q = UInt64(p >> 4)
        hash ^= q
        hash = hash &* 1099511628211 // FNV-1a prime
    }
    return hash
}

func scanCGImage(_ image: CGImage, yOffset: Double, languages: [String], fastGate: Bool, prevHash: UInt64?, startTime: Date) async -> ScanOutput {
    // Header region ("Choose One" / "Select An Augment" / "Chọn Một") — slightly wider vertically for standalone TFT
    let headerBox = CropBox(x: 0.30, y: max(0.04, 0.08 + yOffset), w: 0.40, h: 0.20)

    let headerImg = cropUiCentered(image, box: headerBox)
    let curHash: UInt64 = headerImg.map { computeRegionFingerprint($0) } ?? 0
    let curHashHex = String(format: "%016llx", curHash)

    // Pre-filter (<1ms): in --fast-gate mode, if quantized header fingerprint is identical
    // to previous frame, skip Vision OCR completely!
    if fastGate, let prev = prevHash, curHash == prev {
        let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)
        return ScanOutput(
            ok: true,
            error: nil,
            is_augment_screen: false,
            skipped_unchanged: true,
            header_hash: curHashHex,
            header_text: "",
            slots: [],
            elapsed_ms: elapsed
        )
    }

    // Stage 1: Fast header OCR in --fast-gate mode + auto Y-offset calibration from header position
    var headerText = ""
    var headerMatched = false
    var effectiveYOffset = yOffset
    if fastGate {
        if let hImg = headerImg {
            let (txt, _, midYInCrop) = recognizeTextWithMidY(in: hImg, languages: languages, fast: true)
            headerText = txt
            headerMatched = looksLikeAugmentHeader(headerText)
            if headerMatched, let relY = midYInCrop, abs(yOffset) < 0.0001 {
                // Empirical TFT baseline: header midY = 0.210, augment titles midY = 0.504 (+0.294 below header)
                let frameHeaderY = headerBox.y + relY * headerBox.h
                effectiveYOffset = max(-0.06, min(0.06, frameHeaderY - 0.210))
            }
        }
        if !headerMatched {
            let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)
            return ScanOutput(
                ok: true,
                error: nil,
                is_augment_screen: false,
                skipped_unchanged: false,
                header_hash: curHashHex,
                header_text: headerText,
                slots: [],
                elapsed_ms: elapsed
            )
        }
    }

    // Tight horizontal band covering the 3 augment titles (real TFT 1920x1080: x=0.217..0.781, y=0.492..0.519)
    let bandBox = CropBox(x: 0.19, y: max(0.10, 0.476 + effectiveYOffset), w: 0.62, h: 0.068)

    // Stage 2: Single-pass accurate OCR across the 3 augment titles
    let slots: [SlotResult]
    if let bandImg = cropUiCentered(image, box: bandBox) {
        slots = recognizeCardsSinglePass(
            in: bandImg,
            languages: languages,
            forceFour: false
        )
    } else {
        slots = (0..<3).map { SlotResult(index: $0, text: "", confidence: 0) }
    }

    let nonEmptySlots = slots.filter { !$0.text.isEmpty }.count
    let isAugment = headerMatched || nonEmptySlots >= 2
    let elapsed = Int(Date().timeIntervalSince(startTime) * 1000.0)

    return ScanOutput(
        ok: true,
        error: nil,
        is_augment_screen: isAugment,
        skipped_unchanged: false,
        header_hash: curHashHex,
        header_text: headerText,
        slots: slots,
        elapsed_ms: elapsed
    )
}

@available(macOS 14.0, *)
func captureWindowOrDisplay(windowID: UInt32?) async throws -> CGImage {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)

    let filter: SCContentFilter
    let width: Int
    let height: Int

    if let wid = windowID, let targetWin = content.windows.first(where: { $0.windowID == wid }) {
        filter = SCContentFilter(desktopIndependentWindow: targetWin)
        // Capture at 1x logical resolution (75% less memory/GPU than 2x Retina; plenty for large augment titles)
        width = max(1, Int(targetWin.frame.width))
        height = max(1, Int(targetWin.frame.height))
    } else if let leagueWin = content.windows.first(where: {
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
        filter = SCContentFilter(desktopIndependentWindow: leagueWin)
        width = max(1, Int(leagueWin.frame.width))
        height = max(1, Int(leagueWin.frame.height))
    } else if let display = content.displays.first {
        filter = SCContentFilter(display: display, excludingWindows: [])
        width = display.width
        height = display.height
    } else {
        throw NSError(domain: "AugmentScanner", code: 1, userInfo: [NSLocalizedDescriptionKey: "No capturable display or window found"])
    }

    let config = SCStreamConfiguration()
    config.width = width
    config.height = height
    config.showsCursor = false

    return try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
}

func loadImageFromFile(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

struct DaemonRequest: Codable {
    let image: String?
    let window_id: UInt32?
    let y_offset: Double?
    let fast_gate: Bool?
    let prev_hash: String?
    let lang: String?
}

func printJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    if let data = try? encoder.encode(value), let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
}

func handleSingleRequest(
    imagePath: String?,
    windowID: UInt32?,
    yOffset: Double,
    fastGate: Bool,
    prevHash: UInt64?,
    languages: [String]
) async -> ScanOutput {
    let startTime = Date()

    if let path = imagePath {
        guard let img = loadImageFromFile(path) else {
            return ScanOutput(ok: false, error: "Could not load image at \(path)", is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0)
        }
        return await scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, prevHash: prevHash, startTime: startTime)
    }

    if #available(macOS 14.0, *) {
        do {
            let img = try await captureWindowOrDisplay(windowID: windowID)
            return await scanCGImage(img, yOffset: yOffset, languages: languages, fastGate: fastGate, prevHash: prevHash, startTime: startTime)
        } catch {
            return ScanOutput(ok: false, error: error.localizedDescription, is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0)
        }
    } else {
        return ScanOutput(ok: false, error: "ScreenCaptureKit screenshot requires macOS 14.0+", is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0)
    }
}

@main
struct AugmentScannerCLI {
    static func main() async {
        let args = CommandLine.arguments

        if args.contains("--check-permission") {
            let granted = CGPreflightScreenCaptureAccess()
            printJSON(PermissionOutput(screen_recording: granted))
            return
        }

        if args.contains("--request-permission") {
            let granted = CGRequestScreenCaptureAccess()
            printJSON(PermissionOutput(screen_recording: granted))
            return
        }

        // Persistent --daemon mode: keeps Vision Neural Engine model warm in RAM (zero cold-start)
        if args.contains("--daemon") {
            let decoder = JSONDecoder()
            while let line = readLine() {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                if trimmed == "quit" || trimmed == "exit" { break }
                guard let data = trimmed.data(using: .utf8),
                      let req = try? decoder.decode(DaemonRequest.self, from: data) else {
                    printJSON(ScanOutput(ok: false, error: "Invalid daemon JSON request", is_augment_screen: false, skipped_unchanged: false, header_hash: "", header_text: "", slots: [], elapsed_ms: 0))
                    continue
                }
                let langs: [String]
                if req.lang == "en" { langs = ["en-US", "vi-VN"] }
                else { langs = ["vi-VN", "en-US"] }
                let prev = req.prev_hash.flatMap { UInt64($0, radix: 16) }
                let out = await handleSingleRequest(
                    imagePath: req.image,
                    windowID: req.window_id,
                    yOffset: req.y_offset ?? 0.0,
                    fastGate: req.fast_gate ?? false,
                    prevHash: prev,
                    languages: langs
                )
                printJSON(out)
            }
            return
        }

        var imagePath: String? = nil
        var windowID: UInt32? = nil
        var yOffset: Double = 0.0
        var fastGate: Bool = false
        var prevHash: UInt64? = nil
        var languages = ["vi-VN", "en-US"]

        var i = 1
        while i < args.count {
            switch args[i] {
            case "--image":
                if i + 1 < args.count { imagePath = args[i + 1]; i += 1 }
            case "--window-id":
                if i + 1 < args.count { windowID = UInt32(args[i + 1]); i += 1 }
            case "--y-offset":
                if i + 1 < args.count { yOffset = Double(args[i + 1]) ?? 0.0; i += 1 }
            case "--prev-hash":
                if i + 1 < args.count { prevHash = UInt64(args[i + 1], radix: 16); i += 1 }
            case "--fast-gate":
                fastGate = true
            case "--lang":
                if i + 1 < args.count {
                    let l = args[i + 1]
                    if l == "en" { languages = ["en-US", "vi-VN"] }
                    else if l == "vi" { languages = ["vi-VN", "en-US"] }
                    i += 1
                }
            default:
                break
            }
            i += 1
        }

        let out = await handleSingleRequest(
            imagePath: imagePath,
            windowID: windowID,
            yOffset: yOffset,
            fastGate: fastGate,
            prevHash: prevHash,
            languages: languages
        )
        printJSON(out)
    }
}
