import Foundation
import AVFoundation
import CoreMedia
import CoreVideo
import VideoToolbox
@preconcurrency import ScreenCaptureKit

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

/// HEVC only when the Mac encodes it in hardware: software HEVC would cost far more CPU than
/// hardware H.264. Checked once per launch.
private let hasHardwareHevcEncoder: Bool = {
    var listRef: CFArray?
    guard VTCopyVideoEncoderList(nil, &listRef) == noErr,
          let list = listRef as? [[String: Any]] else { return false }
    return list.contains { enc in
        (enc[kVTVideoEncoderList_CodecType as String] as? UInt32) == kCMVideoCodecType_HEVC
            && (enc[kVTVideoEncoderList_IsHardwareAccelerated as String] as? Bool) == true
    }
}()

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
        // Write a movie fragment every 10s so a crash, force-quit or dev restart mid-match
        // still leaves a playable file instead of one with no moov atom.
        assetWriter.movieFragmentInterval = CMTime(seconds: 10, preferredTimescale: 600)
        // HEVC keeps the same picture at ~60% of the H.264 bitrate, so presets are scaled down.
        let useHevc = hasHardwareHevcEncoder
        var compression: [String: Any] = [
            AVVideoAverageBitRateKey: useHevc ? max(300_000, safeBitrate * 6 / 10) : safeBitrate,
            AVVideoExpectedSourceFrameRateKey: safeFps,
            AVVideoMaxKeyFrameIntervalKey: safeFps * 2,
            AVVideoAllowFrameReorderingKey: false,
        ]
        compression[AVVideoProfileLevelKey] = useHevc
            ? (kVTProfileLevel_HEVC_Main_AutoLevel as String)
            : AVVideoProfileLevelH264MainAutoLevel
        let videoSettings: [String: Any] = [
            AVVideoCodecKey: useHevc ? AVVideoCodecType.hevc : AVVideoCodecType.h264,
            AVVideoWidthKey: encW,
            AVVideoHeightKey: encH,
            AVVideoCompressionPropertiesKey: compression,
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

        let cancelledBeforeStart: Bool = queue.sync {
            if self.stopped {
                return true
            }
            self.writer = assetWriter
            self.videoInput = input
            self.stream = scStream
            return false
        }
        if cancelledBeforeStart {
            throw NSError(domain: "MatchRecorder", code: 2, userInfo: [NSLocalizedDescriptionKey: "Recording cancelled during startup"])
        }

        do {
            try await scStream.startCapture()
        } catch {
            queue.sync {
                self.stream = nil
                self.writer = nil
                self.videoInput = nil
                self.stopped = true
            }
            throw error
        }

        let stoppedDuringStart: Bool = queue.sync { self.stopped }
        if stoppedDuringStart {
            try? await scStream.stopCapture()
            queue.sync {
                self.stream = nil
                self.writer = nil
                self.videoInput = nil
            }
        }
    }

    func stop() async {
        let scStream: SCStream? = queue.sync {
            if self.stopped { return nil }
            self.stopped = true
            let s = self.stream
            self.stream = nil
            return s
        }
        if let s = scStream {
            try? await s.stopCapture()
        }
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            queue.async {
                guard let writer = self.writer, let input = self.videoInput else {
                    self.stream = nil
                    cont.resume()
                    return
                }
                let started = self.sessionStarted
                self.stream = nil
                self.writer = nil
                self.videoInput = nil
                if started && writer.status == .writing {
                    input.markAsFinished()
                    writer.finishWriting {
                        cont.resume()
                    }
                } else {
                    writer.cancelWriting()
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
            if self.stopped { return }
            self.stopped = true
            RecorderHolder.shared.clearIfSame(self)
            guard let writer = self.writer, let input = self.videoInput else {
                self.stream = nil
                return
            }
            let started = self.sessionStarted
            self.stream = nil
            self.writer = nil
            self.videoInput = nil
            if started && writer.status == .writing {
                input.markAsFinished()
                writer.finishWriting {}
            } else {
                writer.cancelWriting()
            }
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
        let lock = NSLock()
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
            box.lock.lock()
            box.errorMsg = error.localizedDescription
            box.lock.unlock()
            RecorderHolder.shared.clearIfSame(session)
        }
        sem.signal()
    }
    if sem.wait(timeout: .now() + 8.0) == .timedOut {
        RecorderHolder.shared.clearIfSame(session)
        // start() may still finish later; stop it so no stream keeps capturing without an owner.
        Task.detached(priority: .utility) { await session.stop() }
        return encodeRecorderResult(false, "Timed out starting screen recording")
    }

    box.lock.lock()
    let err = box.errorMsg
    box.lock.unlock()
    if let err = err {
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
    if sem.wait(timeout: .now() + 10.0) == .timedOut {
        return encodeRecorderResult(false, "Timed out finalizing recording")
    }
    return encodeRecorderResult(true, nil)
}

@_cdecl("hexforge_is_recording")
public func hexforge_is_recording() -> Bool {
    RecorderHolder.shared.lock.lock()
    let active = RecorderHolder.shared.sessionObj != nil
    RecorderHolder.shared.lock.unlock()
    return active
}
