//! Finds where each round starts in a recorded match by reading the stage text on its frames.

use crate::db::ReplayRound;
use crate::round_tracker::stage_to_seq;

/// Seconds between the first look at the frames. The shortest rounds last about 20s.
const STEP: f64 = 5.0;
/// How close to the real start of a round the search stops.
const PRECISION: f64 = 0.5;

/// The UI explains this one (`replay.noTextModel`).
#[cfg(target_os = "macos")]
const NO_TEXT_MODEL: &str = "no-text-model";

struct Sample {
    at: f64,
    seq: i32,
    stage: String,
}

/// `read` returns the stage shown at a moment, `None` when it cannot be read. `progress` gets 0..=1.
pub fn find_rounds(
    duration: f64,
    mut read: impl FnMut(f64) -> Option<String>,
    mut progress: impl FnMut(f64),
) -> Vec<ReplayRound> {
    let looks = (duration / STEP).ceil() as usize;
    let mut samples = Vec::new();
    for i in 0..looks {
        let at = i as f64 * STEP;
        if let Some(stage) = read(at) {
            if let Some(seq) = stage_to_seq(&stage) {
                samples.push(Sample { at, seq, stage });
            }
        }
        progress(0.8 * (i + 1) as f64 / looks as f64);
    }

    let samples = drop_misreads(samples);
    let starts: Vec<usize> = (0..samples.len())
        .filter(|&i| i == 0 || samples[i - 1].seq != samples[i].seq)
        .collect();

    let mut rounds = Vec::with_capacity(starts.len());
    for (done, &i) in starts.iter().enumerate() {
        let first = &samples[i];
        let mut before = if i > 0 { samples[i - 1].at } else { (first.at - STEP).max(0.0) };
        let mut start = first.at;
        while start - before > PRECISION {
            let mid = (before + start) / 2.0;
            if read(mid).as_deref() == Some(first.stage.as_str()) {
                start = mid;
            } else {
                before = mid;
            }
        }
        rounds.push(ReplayRound {
            stage: first.stage.clone(),
            at_ms: (start * 1000.0).round() as i64,
            manual: false,
        });
        progress(0.8 + 0.2 * (done + 1) as f64 / starts.len() as f64);
    }
    rounds
}

/// Rounds only move forward, so keep the longest run of readings that never goes back. A round
/// seen once must also touch a neighbour: a lone "8-1" on the last frame breaks no order.
fn drop_misreads(samples: Vec<Sample>) -> Vec<Sample> {
    let n = samples.len();
    let mut best = vec![1usize; n];
    let mut prev = vec![usize::MAX; n];
    for i in 0..n {
        for j in 0..i {
            if samples[j].seq <= samples[i].seq && best[j] + 1 > best[i] {
                best[i] = best[j] + 1;
                prev[i] = j;
            }
        }
    }
    let mut keep = vec![false; n];
    let mut at = (0..n).max_by_key(|&i| best[i]).unwrap_or(usize::MAX);
    while at != usize::MAX {
        keep[at] = true;
        at = prev[at];
    }
    let ordered: Vec<Sample> = samples.into_iter().zip(keep).filter(|(_, k)| *k).map(|(s, _)| s).collect();
    let seqs: Vec<i32> = ordered.iter().map(|s| s.seq).collect();
    let supported = |seq: i32| {
        seqs.iter().filter(|s| **s == seq).count() > 1 || seqs.contains(&(seq - 1)) || seqs.contains(&(seq + 1))
    };
    ordered.into_iter().filter(|s| supported(s.seq)).collect()
}

/// A new scan replaces the rounds found before, never the ones the user placed.
pub fn merge_manual(found: Vec<ReplayRound>, saved: Vec<ReplayRound>) -> Vec<ReplayRound> {
    let mut rounds: Vec<ReplayRound> = saved.into_iter().filter(|r| r.manual).collect();
    for round in found {
        if !rounds.iter().any(|r| r.stage == round.stage) {
            rounds.push(round);
        }
    }
    rounds.sort_by_key(|r| r.at_ms);
    rounds
}

#[cfg(target_os = "macos")]
mod video {
    use std::ffi::{c_char, c_void, CStr, CString};
    use std::ptr::NonNull;

    extern "C" {
        fn hexforge_replay_open(path: *const c_char, duration: *mut f64) -> *mut c_void;
        fn hexforge_replay_stage_at(handle: *mut c_void, seconds: f64) -> *mut c_char;
        fn hexforge_replay_close(handle: *mut c_void);
        fn hexforge_free_string(ptr: *mut c_char);
    }

    pub struct Video {
        handle: NonNull<c_void>,
        pub duration: f64,
    }

    impl Video {
        pub fn open(path: &std::path::Path) -> Option<Self> {
            let path = CString::new(path.to_str()?).ok()?;
            let mut duration = 0.0;
            let handle = NonNull::new(unsafe { hexforge_replay_open(path.as_ptr(), &mut duration) })?;
            Some(Self { handle, duration })
        }

        /// `Some("")` when no stage can be read there, `None` when reading failed.
        pub fn stage_at(&self, seconds: f64) -> Option<String> {
            unsafe {
                let text = NonNull::new(hexforge_replay_stage_at(self.handle.as_ptr(), seconds))?;
                let stage = CStr::from_ptr(text.as_ptr()).to_string_lossy().into_owned();
                hexforge_free_string(text.as_ptr());
                Some(stage)
            }
        }
    }

    impl Drop for Video {
        fn drop(&mut self) {
            unsafe { hexforge_replay_close(self.handle.as_ptr()) }
        }
    }
}

#[cfg(target_os = "macos")]
pub fn scan_video(path: &std::path::Path, progress: impl FnMut(f64)) -> Result<Vec<ReplayRound>, String> {
    let video = video::Video::open(path).ok_or("This file cannot be read as a video")?;
    // Without its text model every read fails. macOS builds the model on first use, which fails on a
    // nearly full disk, and then keeps failing in this process until the app is restarted.
    if video.stage_at(0.0).is_none() {
        return Err(NO_TEXT_MODEL.to_string());
    }
    let (mut looks, mut failed) = (0, 0);
    let rounds = find_rounds(
        video.duration,
        |at| {
            looks += 1;
            let stage = video.stage_at(at);
            failed += usize::from(stage.is_none());
            stage
        },
        progress,
    );
    // The last frames of a cut-off recording may be missing. More than that, and an empty or
    // patchy result would be saved as if the video had been read.
    if failed * 10 > looks {
        return Err(format!("macOS could not read {failed} of {looks} frames, try again"));
    }
    Ok(rounds)
}

#[cfg(not(target_os = "macos"))]
pub fn scan_video(_path: &std::path::Path, _progress: impl FnMut(f64)) -> Result<Vec<ReplayRound>, String> {
    Err("Finding rounds in a video is currently supported on macOS only".to_string())
}

#[cfg(test)]
#[path = "replay_rounds_tests.rs"]
mod tests;
