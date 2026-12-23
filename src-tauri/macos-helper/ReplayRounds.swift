import AVFoundation
import Foundation

/// Reads the "4-5" stage text out of a recorded match, one moment at a time.
private final class ReplayReader {
    let duration: Double
    private let frames: AVAssetImageGenerator

    init?(path: String) {
        let asset = AVURLAsset(url: URL(fileURLWithPath: path))
        guard let track = asset.tracks(withMediaType: .video).first else { return nil }
        duration = CMTimeGetSeconds(track.timeRange.end)
        guard duration.isFinite, duration > 0 else { return nil }
        frames = AVAssetImageGenerator(asset: asset)
        let tolerance = CMTime(value: 1, timescale: 10)
        frames.requestedTimeToleranceBefore = tolerance
        frames.requestedTimeToleranceAfter = tolerance
    }

    /// Throws when the frame could not be looked at, which says nothing about what it shows.
    func stage(at seconds: Double) throws -> String? {
        let time = CMTime(seconds: seconds, preferredTimescale: 600)
        let frame = try frames.copyCGImage(at: time, actualTime: nil)
        // Vision misses the badge in about 1 frame in 10 whichever way it is cropped, but rarely the
        // same frame, so another crop is tried before giving up on it.
        let narrow = CropBox(x: stageBadgeBox.x, y: stageBadgeBox.y, w: 0.085, h: stageBadgeBox.h)
        return try read(frame, stageBadgeBox, framed: (height: 160, margin: 60))
            ?? read(frame, narrow, framed: (height: 160, margin: 60))
            ?? read(frame, stageBadgeBox, framed: (height: 120, margin: 0))
    }

    private func read(_ frame: CGImage, _ box: CropBox, framed: (height: Int, margin: Int)) throws -> String? {
        guard let badge = cropFullNormalized(frame, box: box) else { return nil }
        var lines: [BoardOcrLine] = []
        try runVisionOnCroppedStrip(
            badge, box: box, languages: ["en-US"], fast: false,
            usesLanguageCorrection: false, framedForOcr: framed, out: &lines
        )
        for line in lines {
            if let found = line.text.range(of: "[1-8]-[1-7]", options: .regularExpression) {
                return String(line.text[found])
            }
        }
        return nil
    }
}

/// Returns null when the file cannot be read as a video. Free with `hexforge_replay_close`.
@_cdecl("hexforge_replay_open")
public func hexforge_replay_open(_ path: UnsafePointer<CChar>, _ duration: UnsafeMutablePointer<Double>) -> UnsafeMutableRawPointer? {
    guard let reader = ReplayReader(path: String(cString: path)) else { return nil }
    duration.pointee = reader.duration
    return Unmanaged.passRetained(reader).toOpaque()
}

/// The stage shown at that moment, "" when none can be read, or null when reading failed. Free with `hexforge_free_string`.
@_cdecl("hexforge_replay_stage_at")
public func hexforge_replay_stage_at(_ handle: UnsafeMutableRawPointer, _ seconds: Double) -> UnsafeMutablePointer<CChar>? {
    autoreleasepool {
        let reader = Unmanaged<ReplayReader>.fromOpaque(handle).takeUnretainedValue()
        return (try? reader.stage(at: seconds) ?? "").flatMap { strdup($0) }
    }
}

@_cdecl("hexforge_replay_close")
public func hexforge_replay_close(_ handle: UnsafeMutableRawPointer) {
    Unmanaged<ReplayReader>.fromOpaque(handle).release()
}
