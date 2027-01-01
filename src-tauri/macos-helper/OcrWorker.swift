import CoreGraphics
import Foundation
import Vision

// Text is read in a helper process: this same app started again with a flag. A Vision read can hang
// for good, and cancelling it does nothing. Inside the app that blocked every later read until the
// app restarted; a helper is simply killed, and the next read starts a new one.

/// How to read a picture.
struct TextOptions: Codable {
    let languages: [String]
    var fast = false
    var correction = true
    /// Vision's own default when nil.
    var minHeight: Float?

    var model: String { ScreenLanguage.model(vision: languages, quick: fast) }
}

/// A piece of text. `box` is in Vision's units: 0..1 from the bottom left.
struct TextLine: Codable {
    let text: String
    let confidence: Float
    let box: CGRect
}

private struct ReadRequest: Codable {
    let options: TextOptions
    let width: Int
    let height: Int
    let icc: Data?
}

private struct ReadReply: Codable {
    let error: String?
    let lines: [TextLine]
}

enum OcrError: LocalizedError {
    case timedOut(TimeInterval)
    case helperGone
    case badPicture
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .timedOut(let limit): return "Text reader did not answer in \(Int(limit))s"
        case .helperGone: return "Text reader stopped"
        case .badPicture: return "Picture could not be prepared for the text reader"
        case .failed(let why): return why
        }
    }
}

/// Runs Vision in this process.
func readTextHere(in image: CGImage, _ options: TextOptions) throws -> [TextLine] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = options.fast ? .fast : .accurate
    request.usesLanguageCorrection = options.correction
    request.recognitionLanguages = options.languages
    if let height = options.minHeight { request.minimumTextHeight = height }
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { found in
        guard let top = found.topCandidates(1).first else { return nil }
        let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : TextLine(text: text, confidence: top.confidence, box: found.boundingBox)
    }
}

// ── Pictures and messages on the socket ─────────────────────────────────────

let ocrPixelLayout = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue

private final class IccCache: @unchecked Sendable {
    static let shared = IccCache()
    private let lock = NSLock()
    private var cache: [String: Data] = [:]

    func iccData(for space: CGColorSpace) -> Data? {
        if let name = space.name as String? {
            lock.lock()
            let hit = cache[name]
            lock.unlock()
            if let hit { return hit }
            guard let data = space.copyICCData() as Data? else { return nil }
            lock.lock()
            cache[name] = data
            lock.unlock()
            return data
        }
        return space.copyICCData() as Data?
    }
}

/// Tightly packed BGRA in the picture's own colors, so both processes hand Vision the same thing.
private func pixels(of image: CGImage) -> (bytes: Data, icc: Data?)? {
    let own = image.colorSpace.flatMap { $0.model == .rgb ? $0 : nil }
    let (w, h) = (image.width, image.height)
    let expectedBytes = w * h * 4

    // Fast path: images already laid out as tightly-packed 32-bit BGRA (e.g. our own 2x upscales,
    // framed strips, and ShopStream copies) avoid an extra CGContext.draw pass.
    if image.bitsPerComponent == 8,
       image.bitsPerPixel == 32,
       image.bytesPerRow == w * 4,
       image.bitmapInfo.rawValue == ocrPixelLayout,
       let raw = image.dataProvider?.data as Data?,
       raw.count == expectedBytes {
        let icc = own.flatMap { IccCache.shared.iccData(for: $0) }
        return (raw, icc)
    }

    var bytes = Data(count: expectedBytes)
    func draw(_ space: CGColorSpace) -> Bool {
        bytes.withUnsafeMutableBytes { buffer in
            guard let ctx = CGContext(
                data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                space: space, bitmapInfo: ocrPixelLayout
            ) else { return false }
            ctx.interpolationQuality = .none
            ctx.setBlendMode(.copy)
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
    }
    if let own, let icc = IccCache.shared.iccData(for: own), draw(own) { return (bytes, icc) }
    return draw(CGColorSpaceCreateDeviceRGB()) ? (bytes, nil) : nil
}

private func picture(_ bytes: Data, _ request: ReadRequest) -> CGImage? {
    guard let provider = CGDataProvider(data: bytes as CFData) else { return nil }
    let space = request.icc.flatMap { CGColorSpace(iccData: $0 as CFData) } ?? CGColorSpaceCreateDeviceRGB()
    return CGImage(
        width: request.width, height: request.height, bitsPerComponent: 8, bitsPerPixel: 32,
        bytesPerRow: request.width * 4, space: space, bitmapInfo: CGBitmapInfo(rawValue: ocrPixelLayout),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
    )
}

/// One end of the socket. Throws `helperGone` when the other side closed, `timedOut` past `limit`.
private struct Channel {
    let fd: Int32
    var limit: TimeInterval = 0

    func send(_ data: Data) throws {
        try data.withUnsafeBytes { buffer in
            var done = 0
            while done < buffer.count {
                done += try check(Darwin.write(fd, buffer.baseAddress! + done, buffer.count - done))
            }
        }
    }

    func receive(_ count: Int) throws -> Data {
        var data = Data(count: count)
        try data.withUnsafeMutableBytes { buffer in
            var done = 0
            while done < count {
                done += try check(Darwin.read(fd, buffer.baseAddress! + done, count - done))
            }
        }
        return data
    }

    func sendMessage<T: Encodable>(_ value: T) throws {
        let body = try JSONEncoder().encode(value)
        try send(withUnsafeBytes(of: UInt32(body.count)) { Data($0) } + body)
    }

    func receiveMessage<T: Decodable>(_ type: T.Type) throws -> T {
        let size = try receive(4).withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }
        return try JSONDecoder().decode(type, from: receive(Int(size)))
    }

    private func check(_ moved: Int) throws -> Int {
        if moved > 0 { return moved }
        if moved < 0, errno == EINTR { return 0 }
        if moved < 0, errno == EAGAIN { throw OcrError.timedOut(limit) }
        throw OcrError.helperGone
    }
}

// ── The app's side ──────────────────────────────────────────────────────────

/// One running helper. Used by one thread at a time.
final class OcrHelper {
    let started = Date()
    /// The text models it has loaded: the first read with each takes long.
    var hasRead: Set<String> = []
    private let process = Process()
    private let fd: Int32

    init(command: [String]) throws {
        var ends: [Int32] = [-1, -1]
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &ends) == 0 else { throw OcrError.helperGone }
        fd = ends[0]
        for end in ends {
            // Other programs the app starts must not keep the socket open
            _ = fcntl(end, F_SETFD, FD_CLOEXEC)
            var (yes, size) = (Int32(1), Int32(1 << 20))
            setsockopt(end, SOL_SOCKET, SO_NOSIGPIPE, &yes, 4)
            setsockopt(end, SOL_SOCKET, SO_SNDBUF, &size, 4)
            setsockopt(end, SOL_SOCKET, SO_RCVBUF, &size, 4)
        }
        process.executableURL = URL(fileURLWithPath: command[0])
        process.arguments = Array(command.dropFirst())
        process.standardInput = FileHandle(fileDescriptor: ends[1], closeOnDealloc: false)
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.qualityOfService = .userInitiated
        defer { close(ends[1]) }
        do {
            try process.run()
        } catch {
            close(fd)
            throw error
        }
    }

    func read(_ image: CGImage, _ options: TextOptions, limit: TimeInterval) throws -> [TextLine] {
        guard let (bytes, icc) = pixels(of: image) else { throw OcrError.badPicture }
        var time = timeval(tv_sec: Int(limit), tv_usec: Int32(limit.truncatingRemainder(dividingBy: 1) * 1e6))
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &time, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &time, socklen_t(MemoryLayout<timeval>.size))
        let channel = Channel(fd: fd, limit: limit)
        try channel.sendMessage(ReadRequest(options: options, width: image.width, height: image.height, icc: icc))
        try channel.send(bytes)
        let reply = try channel.receiveMessage(ReadReply.self)
        if let error = reply.error { throw OcrError.failed(error) }
        hasRead.insert(options.model)
        return reply.lines
    }

    /// Kill the helper. With `report`, first save what each of its threads is doing there: the only
    /// way to learn where Vision got stuck.
    func stop(report: String?) {
        close(fd)
        let process = self.process
        DispatchQueue.global(qos: .utility).async {
            if let report, process.isRunning {
                let sample = Process()
                sample.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
                sample.arguments = ["\(process.processIdentifier)", "1", "-file", report]
                sample.standardOutput = FileHandle.nullDevice
                sample.standardError = FileHandle.nullDevice
                if (try? sample.run()) != nil {
                    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 20) {
                        if sample.isRunning { sample.terminate() }
                    }
                    sample.waitUntilExit()
                }
            }
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
    }
}

public typealias OcrLog = @convention(c) (UnsafePointer<CChar>) -> Void

/// Read text in a helper from now on. `command` is the program and its arguments, one per line.
/// Without this call text is read in this process, as the unit tests do.
@_cdecl("hexforge_ocr_use_helper")
public func hexforge_ocr_use_helper(
    _ command: UnsafePointer<CChar>, _ report: UnsafePointer<CChar>, _ firstReadLimit: Double, _ log: @escaping OcrLog
) {
    Ocr.useHelper(
        command: String(cString: command).components(separatedBy: "\n"),
        report: String(cString: report), firstReadLimit: firstReadLimit, log: { $0.withCString(log) }
    )
}

/// How many reads never ended since launch.
@_cdecl("hexforge_ocr_stalls")
public func hexforge_ocr_stalls() -> Int32 { Ocr.stallCount }

// ── The helper's side ───────────────────────────────────────────────────────

/// Answers reads on stdin (a socket) until the app closes it or goes away.
@_cdecl("hexforge_ocr_helper_main")
public func hexforge_ocr_helper_main() {
    // The read loop cannot notice that the app is gone while Vision hangs
    let parent = getppid()
    let watch = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .global())
    watch.setEventHandler { exit(0) }
    watch.resume()
    if getppid() != parent { exit(0) }

    let channel = Channel(fd: 0)
    while true {
        let goOn = autoreleasepool { () -> Bool in
            do {
                let request = try channel.receiveMessage(ReadRequest.self)
                let bytes = try channel.receive(request.width * request.height * 4)
                let reply: ReadReply
                do {
                    guard let image = picture(bytes, request) else { throw OcrError.badPicture }
                    reply = ReadReply(error: nil, lines: try readTextHere(in: image, request.options))
                } catch {
                    reply = ReadReply(error: error.localizedDescription, lines: [])
                }
                try channel.sendMessage(reply)
                return true
            } catch {
                return false
            }
        }
        if !goOn { break }
    }
    watch.cancel()
}
