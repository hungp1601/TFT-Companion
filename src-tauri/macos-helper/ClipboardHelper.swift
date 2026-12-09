import Foundation
import AppKit

// ── Zero-subprocess macOS NSPasteboard helpers ──────────────────────────────

private final class ClipboardCache: @unchecked Sendable {
    static let shared = ClipboardCache()
    private let lock = NSLock()
    private var lastChangeCount: Int = -1
    private var lastText: String = ""

    func readString() -> String {
        return autoreleasepool {
            lock.lock()
            defer { lock.unlock() }
            let pb = NSPasteboard.general
            let count = pb.changeCount
            if count == lastChangeCount {
                return lastText
            }
            let text = pb.string(forType: .string) ?? ""
            lastChangeCount = pb.changeCount
            lastText = text
            return text
        }
    }

    func writeString(_ text: String) -> Bool {
        return autoreleasepool {
            lock.lock()
            defer { lock.unlock() }
            let pb = NSPasteboard.general
            pb.clearContents()
            let ok = pb.setString(text, forType: .string)
            if ok {
                lastChangeCount = pb.changeCount
                lastText = text
            }
            return ok
        }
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
