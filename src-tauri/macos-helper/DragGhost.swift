import AppKit
import QuartzCore
import WebKit

// ── Native drag ghost for the HUD ────────────────────────────────────────────
//
// Over fullscreen TFT the HUD's WKWebView only gets ~10 frames a second, so a dragged panel
// lags behind the cursor. A native window is moved by WindowServer at display rate (tested
// over TFT). While a panel is dragged, a snapshot of it rides in a small native panel that
// follows the mouse; on release, the final spot goes back to the page, and the ghost is
// removed once the page has drawn the panel there.
//
// All entry points run on the main thread (called from Tauri's `with_webview` /
// `run_on_main_thread`). Coordinates passed in and out are the web view's own (CSS px,
// top-left origin).

/// kind: 0 = ghost shown, 1 = mouse released at (x, y), 2 = cancelled (nothing shown).
public typealias DragGhostCallback = @convention(c) (Int32, Double, Double) -> Void

private final class DragGhost: NSObject {
    let webView: WKWebView
    let rect: NSRect          // dragged element at press, web view coords
    let grab: NSPoint         // pointer offset inside the element
    let minPt: NSPoint
    let maxPt: NSPoint
    let callback: DragGhostCallback
    var panel: NSPanel?
    var link: AnyObject?      // CADisplayLink (macOS 14+) or Timer
    var cancelled = false
    var released = false
    var last = NSPoint.zero

    init(webView: WKWebView, rect: NSRect, grab: NSPoint, minPt: NSPoint, maxPt: NSPoint, callback: @escaping DragGhostCallback) {
        self.webView = webView
        self.rect = rect
        self.grab = grab
        self.minPt = minPt
        self.maxPt = maxPt
        self.callback = callback
        self.last = rect.origin
    }

    static func mouseIsDown() -> Bool { NSEvent.pressedMouseButtons & 1 != 0 }

    func begin(radius: Double) {
        let config = WKSnapshotConfiguration()
        // WKSnapshotConfiguration.rect is in view coordinates.
        config.rect = webView.isFlipped
            ? rect
            : NSRect(x: rect.minX, y: webView.bounds.height - rect.maxY, width: rect.width, height: rect.height)
        config.afterScreenUpdates = false
        webView.takeSnapshot(with: config) { [weak self] image, _ in
            guard let self else { return }
            guard !self.cancelled, let image, DragGhost.mouseIsDown() else {
                self.finishCancelled()
                return
            }
            self.show(image: image, radius: radius)
        }
    }

    private func show(image: NSImage, radius: Double) {
        guard let window = webView.window else { finishCancelled(); return }
        let p = NSPanel(
            contentRect: screenFrame(origin: currentOrigin(), in: window),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        // Same placement as HexForgeOverlayPanel (src-tauri/src/overlay.rs), one level up.
        p.level = NSWindow.Level(rawValue: 1001)
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        p.isFloatingPanel = true
        p.hidesOnDeactivate = false
        p.isOpaque = false
        p.backgroundColor = .clear
        p.hasShadow = false
        p.ignoresMouseEvents = true // the page keeps the pointer; the game never loses focus

        let view = NSImageView(frame: NSRect(origin: .zero, size: rect.size))
        view.image = image
        view.imageScaling = .scaleAxesIndependently
        view.wantsLayer = true
        // CSS caps a radius at half the box (a 999px pill); CALayer does not and masks everything away.
        view.layer?.cornerRadius = min(CGFloat(radius), rect.width / 2, rect.height / 2)
        view.layer?.masksToBounds = true
        p.contentView = view
        p.orderFrontRegardless()
        panel = p
        callback(0, Double(rect.minX), Double(rect.minY))

        if #available(macOS 14.0, *) {
            let l = view.displayLink(target: self, selector: #selector(tick))
            l.add(to: .main, forMode: .common)
            link = l
        } else {
            let t = Timer(timeInterval: 1.0 / 120.0, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
            RunLoop.main.add(t, forMode: .common)
            link = t
        }
    }

    /// Element origin for the current mouse position, clamped like the page clamps it.
    private func currentOrigin() -> NSPoint {
        guard let window = webView.window else { return last }
        let inWindow = window.convertPoint(fromScreen: NSEvent.mouseLocation)
        var p = webView.convert(inWindow, from: nil)
        if !webView.isFlipped { p.y = webView.bounds.height - p.y }
        let x = min(max(p.x - grab.x, minPt.x), maxPt.x)
        let y = min(max(p.y - grab.y, minPt.y), maxPt.y)
        return NSPoint(x: x.rounded(), y: y.rounded())
    }

    /// Screen frame of an element at `origin` (web view coords, top-left).
    private func screenFrame(origin: NSPoint, in window: NSWindow) -> NSRect {
        var r = NSRect(origin: origin, size: rect.size)
        if !webView.isFlipped { r.origin.y = webView.bounds.height - r.maxY }
        return window.convertToScreen(webView.convert(r, to: nil))
    }

    @objc private func tick() {
        guard let panel, let window = webView.window, !released else { return }
        let origin = currentOrigin()
        if origin != last {
            last = origin
            panel.setFrame(screenFrame(origin: origin, in: window), display: false)
        }
        if !DragGhost.mouseIsDown() {
            released = true
            stopTicking()
            callback(1, Double(origin.x), Double(origin.y))
        }
    }

    private func stopTicking() {
        if let t = link as? Timer {
            t.invalidate()
        } else if #available(macOS 14.0, *), let l = link as? CADisplayLink {
            l.invalidate()
        }
        link = nil
    }

    private func finishCancelled() {
        cancelled = true
        stopTicking()
        panel?.orderOut(nil)
        panel = nil
        callback(2, 0, 0)
        if DragGhostHolder.current === self { DragGhostHolder.current = nil }
    }

    func dismiss() {
        cancelled = true
        stopTicking()
        panel?.orderOut(nil)
        panel = nil
    }
}

private enum DragGhostHolder {
    static var current: DragGhost?
}

/// Start a ghost for the element at `rect`. Returns false if the web view pointer is unusable.
@_cdecl("hexforge_drag_ghost_begin")
public func hexforge_drag_ghost_begin(
    _ webViewPtr: UnsafeMutableRawPointer?,
    _ x: Double, _ y: Double, _ w: Double, _ h: Double,
    _ grabX: Double, _ grabY: Double,
    _ minX: Double, _ minY: Double, _ maxX: Double, _ maxY: Double,
    _ radius: Double,
    _ callback: DragGhostCallback
) -> Bool {
    guard Thread.isMainThread, let webViewPtr, w >= 1, h >= 1 else { return false }
    let obj = Unmanaged<AnyObject>.fromOpaque(webViewPtr).takeUnretainedValue()
    guard let webView = obj as? WKWebView, webView.window != nil else { return false }
    DragGhostHolder.current?.dismiss()
    let ghost = DragGhost(
        webView: webView,
        rect: NSRect(x: x, y: y, width: w, height: h),
        grab: NSPoint(x: grabX, y: grabY),
        minPt: NSPoint(x: minX, y: minY),
        maxPt: NSPoint(x: max(minX, maxX), y: max(minY, maxY)),
        callback: callback
    )
    DragGhostHolder.current = ghost
    ghost.begin(radius: radius)
    return true
}

/// Remove the ghost (the page has drawn the panel at its new spot), or cancel a pending one.
@_cdecl("hexforge_drag_ghost_dismiss")
public func hexforge_drag_ghost_dismiss() {
    guard Thread.isMainThread else { return }
    DragGhostHolder.current?.dismiss()
    DragGhostHolder.current = nil
}
