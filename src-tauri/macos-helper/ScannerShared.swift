import Foundation
import CoreGraphics
import ImageIO
@preconcurrency import ScreenCaptureKit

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

@available(macOS 14.0, *)
func captureWindowOrDisplay(windowID: UInt32, allowFrameReuse: Bool = true, maxFrameAge: TimeInterval = 0.85, allowDisplayFallback: Bool = true) async throws -> CGImage {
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
        var content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        var matchedWin = findBestTftWindow(in: content, preferredWindowID: windowID, allowLobby: false)
        if matchedWin == nil {
            // Retry including off-screen/fullscreen Space windows (important on MacBook Pro fullscreen),
            // but only allow falling back to the League lobby window for manual captures.
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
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
        let img = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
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
