import Foundation
import CoreGraphics
import CoreText
import ImageIO
@preconcurrency import ScreenCaptureKit

/// How every text read runs: one at a time, in a helper process (see OcrWorker.swift) that is
/// replaced when a read never ends. Scans run on threads of their own: on the system's shared ones,
/// several at once could take the threads Vision itself was waiting for.
enum Ocr {
    /// Separate helper lanes so background round-tracker HUD strips never block interactive
    /// augment or shop reads behind a single mutex.
    enum Lane {
        case realtime
        case background
    }

    private final class HelperLane: @unchecked Sendable {
        let turn = NSLock()
        var helper: OcrHelper?
    }

    static let boardQueue = DispatchQueue(label: "hexforge.board-ocr", qos: .userInitiated)
    static let augmentQueue = DispatchQueue(label: "hexforge.augment-ocr", qos: .userInitiated)
    /// How long a scan's caller waits. A scan still queued by then is skipped: nobody wants it.
    static let scanTimeout: TimeInterval = 8.0
    /// Far above a normal read (well under a second).
    private static let readLimit: TimeInterval = 10.0
    /// A new helper loads the text model again: under a second when macOS has it compiled.
    private static let reloadLimit: TimeInterval = 30.0
    /// A helper whose reads fail is replaced, but not more often than this.
    private static let failedHelperAge: TimeInterval = 30.0

    private static let configLock = NSLock()
    // Guarded by `configLock`
    private static var command: [String] = []
    private static var report = ""
    private static var log: (String) -> Void = { _ in }
    /// macOS compiles the text model on the first read of every new app build: measured at ~29s,
    /// and over a minute on a busy Neural Engine. Cutting that short only makes it start again.
    private static var firstReadLimit: TimeInterval = 180.0
    private static var modelsReady: Set<String> = []

    private static let realtimeLane = HelperLane()
    private static let backgroundLane = HelperLane()

    private static let stallLock = NSLock()
    private static var stalls: Int32 = 0
    static var stallCount: Int32 { stallLock.withLock { stalls } }

    static func useHelper(command: [String], report: String, firstReadLimit: TimeInterval, log: @escaping (String) -> Void) {
        configLock.withLock {
            self.command = command
            self.report = report
            self.firstReadLimit = firstReadLimit
            self.log = log
        }
    }

    static func read(_ image: CGImage, _ options: TextOptions, lane: Lane = .realtime) throws -> [TextLine] {
        let slot = (lane == .background) ? backgroundLane : realtimeLane
        slot.turn.lock()
        defer { slot.turn.unlock() }

        let (cmd, rep, firstLimit, logFn, ready) = configLock.withLock {
            (command, report, firstReadLimit, log, modelsReady.contains(options.model))
        }
        if cmd.isEmpty { return try readTextHere(in: image, options) }

        let current: OcrHelper
        if let helper = slot.helper {
            current = helper
        } else {
            current = try OcrHelper(command: cmd)
            slot.helper = current
        }
        let limit = current.hasRead.contains(options.model) ? readLimit : ready ? min(reloadLimit, firstLimit) : firstLimit
        do {
            let lines = try current.read(image, options, limit: limit)
            configLock.withLock { _ = modelsReady.insert(options.model) }
            return lines
        } catch OcrError.timedOut(let limit) {
            stallLock.withLock { stalls += 1 }
            // A new helper that is too slow may still be compiling the model: give the next one longer
            if !current.hasRead.contains(options.model) {
                configLock.withLock { _ = modelsReady.remove(options.model) }
            }
            logFn("WARN OCR: a \(image.width)x\(image.height) read never ended (\(Int(limit))s), text reader restarted. Its threads: \(rep)")
            current.stop(report: rep)
            slot.helper = nil
            throw OcrError.timedOut(limit)
        } catch OcrError.helperGone {
            logFn("WARN OCR: the text reader stopped by itself")
            current.stop(report: nil)
            slot.helper = nil
            throw OcrError.helperGone
        } catch OcrError.badPicture {
            throw OcrError.badPicture
        } catch {
            // Once macOS failed to load the model (a nearly full disk), it keeps failing in that process
            if Date().timeIntervalSince(current.started) > failedHelperAge {
                logFn("WARN OCR: read failed, text reader restarted: \(error.localizedDescription)")
                current.stop(report: nil)
                slot.helper = nil
            }
            throw error
        }
    }

    /// Read a small drawn text at launch, so the model is compiled before a match needs it.
    static func warmUp(_ language: ScreenLanguage) throws {
        let (w, h) = (320, 80)
        guard let ctx = CGContext(
            data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: ocrPixelLayout
        ) else { return }
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let text = NSAttributedString(string: language.sample, attributes: [
            NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName("Helvetica" as CFString, 40, nil),
        ])
        ctx.textPosition = CGPoint(x: 20, y: 25)
        CTLineDraw(CTLineCreateWithAttributedString(text), ctx)
        guard let image = ctx.makeImage() else { return }
        _ = try read(image, TextOptions(languages: language.vision, correction: false), lane: .realtime)
    }

    /// Runs `scan` on `queue`, or returns nil when its caller stopped waiting before its turn came.
    static func run<T>(on queue: DispatchQueue, since start: Date, _ scan: @escaping () -> T) async -> T? {
        await withCheckedContinuation { done in
            queue.async {
                let wanted = Date().timeIntervalSince(start) < scanTimeout
                done.resume(returning: wanted ? autoreleasepool { scan() } : nil)
            }
        }
    }
}

struct CropBox {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

/// Crop using a 16:9 HUD safe-frame centered both horizontally and vertically.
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

/// Crop using full-image normalized coordinates (0..1 on width and height).
func cropFullNormalized(_ image: CGImage, box: CropBox) -> CGImage? {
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

func computeRegionFingerprint(_ image: CGImage) -> UInt64 {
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

@available(macOS 14.0, *)
func findBestTftWindow(in sc: SCShareableContent, preferredWindowID: UInt32, allowLobby: Bool) -> SCWindow? {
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
final class CaptureCache: @unchecked Sendable {
    static let shared = CaptureCache()
    private let lock = NSLock()

    struct CachedFilter {
        let windowID: UInt32
        let filter: SCContentFilter
        let width: Int
        let height: Int
        let targetFrame: CGRect?
        let isDisplayFallback: Bool
        let expiresAt: Date
    }

    struct CachedFrame {
        let windowID: UInt32
        let image: CGImage
        let isDisplayFallback: Bool
        let capturedAt: Date
    }

    private var cachedFilter: CachedFilter?
    private var cachedFrame: CachedFrame?

    func getFreshFrame(windowID: UInt32, maxAge: TimeInterval = 0.85, allowDisplayFallback: Bool = true) -> CGImage? {
        lock.lock()
        defer { lock.unlock() }
        if let f = cachedFrame {
            if Date().timeIntervalSince(f.capturedAt) <= maxAge {
                if f.windowID == windowID && (!f.isDisplayFallback || allowDisplayFallback) {
                    return f.image
                }
            } else {
                // Release expired CGImage immediately instead of holding ~6MB in RAM
                cachedFrame = nil
            }
        }
        return nil
    }

    func storeFrame(windowID: UInt32, image: CGImage, isDisplayFallback: Bool = false) {
        lock.lock()
        cachedFrame = CachedFrame(windowID: windowID, image: image, isDisplayFallback: isDisplayFallback, capturedAt: Date())
        lock.unlock()
    }

    func getFilter(windowID: UInt32, allowDisplayFallback: Bool = true) -> CachedFilter? {
        lock.lock()
        defer { lock.unlock() }
        if let cf = cachedFilter,
           cf.windowID == windowID,
           (!cf.isDisplayFallback || allowDisplayFallback),
           Date() < cf.expiresAt {
            return cf
        }
        return nil
    }

    func storeFilter(windowID: UInt32, filter: SCContentFilter, width: Int, height: Int, targetFrame: CGRect?, isDisplayFallback: Bool = false) {
        lock.lock()
        cachedFilter = CachedFilter(
            windowID: windowID,
            filter: filter,
            width: width,
            height: height,
            targetFrame: targetFrame,
            isDisplayFallback: isDisplayFallback,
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

/// Passes on the first result it gets and drops any later one.
private final class Reply<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: CheckedContinuation<T, Error>?
    init(_ waiting: CheckedContinuation<T, Error>) { self.waiting = waiting }
    func send(_ result: Result<T, Error>) {
        let first = lock.withLock { () -> CheckedContinuation<T, Error>? in
            defer { waiting = nil }
            return waiting
        }
        first?.resume(with: result)
    }
}

/// Waits for a ScreenCaptureKit call, but not for good: now and then macOS never answers one
/// (mostly the first ones after launch), and the scan would sit out its whole timeout.
private func answered<T>(within seconds: TimeInterval = 2.0, _ call: @escaping () async throws -> T) async throws -> T {
    return try await withCheckedThrowingContinuation { waiting in
        let reply = Reply(waiting)
        Task.detached(priority: .userInitiated) {
            do { reply.send(.success(try await call())) } catch { reply.send(.failure(error)) }
        }
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + seconds) {
            reply.send(.failure(NSError(domain: "AugmentScanner", code: 2, userInfo: [NSLocalizedDescriptionKey: "macOS did not answer the screen capture"])))
        }
    }
}

/// One screenshot at a time. The board and augment scans start together, and two captures at once
/// are what macOS tends to drop; the second scan then usually reuses the first one's frame.
private final class CaptureTurn: @unchecked Sendable {
    static let shared = CaptureTurn()
    private let lock = NSLock()
    private var last: Task<Void, Never>?

    func take(_ capture: @escaping () async throws -> CGImage) async throws -> CGImage {
        let mine: Task<CGImage, Error> = lock.withLock {
            let before = last
            let task = Task.detached(priority: .userInitiated) {
                await before?.value
                return try await capture()
            }
            last = Task.detached(priority: .userInitiated) { _ = try? await task.value }
            return task
        }
        return try await mine.value
    }
}

@available(macOS 14.0, *)
func captureWindowOrDisplay(windowID: UInt32, allowFrameReuse: Bool = true, maxFrameAge: TimeInterval = 0.85, allowDisplayFallback: Bool = true) async throws -> CGImage {
    try await CaptureTurn.shared.take {
        try await captureNow(windowID: windowID, allowFrameReuse: allowFrameReuse, maxFrameAge: maxFrameAge, allowDisplayFallback: allowDisplayFallback)
    }
}

@available(macOS 14.0, *)
private func captureNow(windowID: UInt32, allowFrameReuse: Bool, maxFrameAge: TimeInterval, allowDisplayFallback: Bool) async throws -> CGImage {
    if allowFrameReuse, let reused = CaptureCache.shared.getFreshFrame(windowID: windowID, maxAge: maxFrameAge, allowDisplayFallback: allowDisplayFallback) {
        return reused
    }
    // While the shop watcher streams the window, its newest frame is the freshest screenshot there is.
    if allowFrameReuse, let live = ShopStream.shared.frame(windowID: windowID, maxAge: min(maxFrameAge, 0.3)) {
        return live
    }

    let filter: SCContentFilter
    let width: Int
    let height: Int
    var targetFrame: CGRect? = nil
    var fetchedContent: SCShareableContent? = nil
    var usedDisplayFallback = false

    if let cached = CaptureCache.shared.getFilter(windowID: windowID, allowDisplayFallback: allowDisplayFallback) {
        filter = cached.filter
        width = cached.width
        height = cached.height
        targetFrame = cached.targetFrame
        usedDisplayFallback = cached.isDisplayFallback
    } else {
        var content = try await answered { try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) }
        var matchedWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: false)
        if matchedWin == nil {
            // Retry including off-screen/fullscreen Space windows (important on MacBook Pro fullscreen),
            // but only allow falling back to the League lobby window for manual captures.
            content = try await answered { try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false) }
            matchedWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: allowDisplayFallback)
        }
        fetchedContent = content

        if let targetWin = matchedWin {
            filter = SCContentFilter(desktopIndependentWindow: targetWin)
            width = max(2, Int(targetWin.frame.width))
            height = max(2, Int(targetWin.frame.height))
            targetFrame = targetWin.frame
        } else if allowDisplayFallback, let display = content.displays.first {
            filter = SCContentFilter(display: display, excludingWindows: [])
            width = max(2, display.width)
            height = max(2, display.height)
            usedDisplayFallback = true
        } else {
            throw NSError(domain: "AugmentScanner", code: 1, userInfo: [NSLocalizedDescriptionKey: "No active TFT game window found"])
        }
        CaptureCache.shared.storeFilter(windowID: windowID, filter: filter, width: width, height: height, targetFrame: targetFrame, isDisplayFallback: usedDisplayFallback)
    }

    let config = SCStreamConfiguration()
    // Cap capture resolution to 1600px wide (crisp Retina OCR on 3024x1964 while keeping bandwidth low)
    let scale = min(1.0, 1600.0 / Double(max(1, width)))
    config.width = max(2, (Int(Double(width) * scale) / 2) * 2)
    config.height = max(2, (Int(Double(height) * scale) / 2) * 2)
    config.scalesToFit = true
    config.showsCursor = false

    do {
        let img = try await answered { try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) }
        CaptureCache.shared.storeFrame(windowID: windowID, image: img, isDisplayFallback: usedDisplayFallback)
        return img
    } catch {
        // A one-off screenshot refused while the shop stream runs on this same filter says nothing
        // against the filter: dropping it would leave the shop watcher blind until it is rebuilt.
        if !ShopStream.shared.isRunning(windowID: windowID) {
            CaptureCache.shared.invalidateFilter()
        }
        // Never retry on TCC permission denial (SCStreamError.userDeclined = -3801)
        // and never fall back to full-display capture during background polling (prevents OCR-ing Chrome/IDE on Alt-Tab).
        if (error as NSError).code == -3801 || !allowDisplayFallback {
            throw error
        }
        // Fallback to capturing the display containing TFT if single-window Metal surface is transiently busy
        let content: SCShareableContent
        if let existing = fetchedContent {
            content = existing
        } else {
            content = try await answered { try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false) }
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
            let img = try await answered { try await SCScreenshotManager.captureImage(contentFilter: dispFilter, configuration: config) }
            CaptureCache.shared.storeFrame(windowID: windowID, image: img, isDisplayFallback: true)
            return img
        }
        throw error
    }
}

func loadImageFromFile(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

@_cdecl("hexforge_free_string")
public func hexforge_free_string(_ ptr: UnsafeMutablePointer<CChar>?) {
    if let p = ptr {
        free(p)
    }
}

/// Blocks until the text model is ready; returns false when Vision failed.
@_cdecl("hexforge_warm_up_ocr")
public func hexforge_warm_up_ocr(_ langC: UnsafePointer<CChar>?) -> Bool {
    autoreleasepool { (try? Ocr.warmUp(.named(langC))) != nil }
}
