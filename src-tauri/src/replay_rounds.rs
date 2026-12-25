//! Finds where each round starts in a recorded match by reading the stage text on its frames.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;

use crate::db::ReplayRound;
use crate::round_tracker::stage_to_seq;

/// Seconds between the moments looked at. The shortest rounds last about 15s.
const STEP: f64 = 5.0;
/// The first look takes every 4th of them. Rounds only move forward, so nothing has to be read
/// between two looks at the same round.
const FIRST_LOOK: usize = 4;
/// How close to the real start of a round the search stops.
const PRECISION: f64 = 0.5;
/// Videos read at once: a second one is 1.6 times as fast, more gain nothing (Apple M4).
#[cfg(target_os = "macos")]
const READERS: usize = 2;

/// The UI explains this one (`replay.noTextModel`).
#[cfg(target_os = "macos")]
const NO_TEXT_MODEL: &str = "no-text-model";
/// So does it this one (`replay.textReaderStuck`).
#[cfg(target_os = "macos")]
const TEXT_READER_STUCK: &str = "text-reader-stuck";
/// Reads that never end before the scan gives up. Each takes 10s or more, and the text reader is
/// restarted after it, so a second one means that restarting does not help.
#[cfg(target_os = "macos")]
const MAX_STALLS: i32 = 2;

struct Sample {
    at: f64,
    seq: i32,
    stage: String,
}

/// Each of `readers` returns the stage shown at a moment, `None` when it cannot be read; they work
/// side by side. `progress` gets 0..=1.
pub fn find_rounds<R: FnMut(f64) -> Option<String> + Send>(
    duration: f64,
    readers: &mut [R],
    mut progress: impl FnMut(f64),
) -> Vec<ReplayRound> {
    let samples = drop_misreads(look_through(duration, readers, |p| progress(0.7 * p)));

    /// The round starts after `before` and no later than `start`.
    struct Search {
        stage: String,
        before: f64,
        start: f64,
    }
    let mut rounds: Vec<Search> = (0..samples.len())
        .filter(|&i| i == 0 || samples[i - 1].seq != samples[i].seq)
        .map(|i| Search {
            stage: samples[i].stage.clone(),
            before: if i > 0 { samples[i - 1].at } else { (samples[i].at - STEP).max(0.0) },
            start: samples[i].at,
        })
        .collect();
    let widest = rounds.iter().map(|r| r.start - r.before).fold(PRECISION, f64::max);
    let passes = (widest / PRECISION).log2().ceil();
    let mut pass = 0.0;
    loop {
        let mut open: Vec<&mut Search> = rounds.iter_mut().filter(|r| r.start - r.before > PRECISION).collect();
        if open.is_empty() {
            break;
        }
        let mids: Vec<f64> = open.iter().map(|r| (r.before + r.start) / 2.0).collect();
        let stages = read_all(readers, &mids, |p| progress(0.7 + 0.3 * (pass + p) / passes));
        for ((round, mid), stage) in open.iter_mut().zip(mids).zip(stages) {
            if stage.as_ref() == Some(&round.stage) {
                round.start = mid;
            } else {
                round.before = mid;
            }
        }
        pass += 1.0;
    }
    progress(1.0);
    rounds
        .into_iter()
        .map(|r| ReplayRound { stage: r.stage, at_ms: (r.start * 1000.0).round() as i64, manual: false })
        .collect()
}

/// The stage shown every `STEP` seconds, reading only the moments needed to know it.
fn look_through<R: FnMut(f64) -> Option<String> + Send>(
    duration: f64,
    readers: &mut [R],
    mut progress: impl FnMut(f64),
) -> Vec<Sample> {
    let looks = (duration / STEP).ceil() as usize;
    let mut stages: Vec<Option<String>> = vec![None; looks];
    let mut todo: Vec<usize> = (0..looks).filter(|i| i % FIRST_LOOK == 0 || i + 1 == looks).collect();
    let mut gaps: Vec<(usize, usize)> = todo.windows(2).map(|w| (w[0], w[1])).collect();
    let passes = 1.0 + (FIRST_LOOK as f64).log2().ceil();
    let mut pass = 0.0;
    while !todo.is_empty() {
        let times: Vec<f64> = todo.iter().map(|&i| i as f64 * STEP).collect();
        let read = read_all(readers, &times, |p| progress((pass + p) / passes));
        for (i, stage) in todo.drain(..).zip(read) {
            stages[i] = stage.filter(|s| stage_to_seq(s).is_some());
        }
        let mut halves = Vec::new();
        for (from, to) in gaps.drain(..) {
            if stages[from].is_some() && stages[from] == stages[to] {
                let stage = stages[from].clone();
                stages[from + 1..to].fill(stage);
            } else if to - from > 1 {
                let mid = (from + to) / 2;
                todo.push(mid);
                halves.extend([(from, mid), (mid, to)]);
            }
        }
        gaps = halves;
        pass += 1.0;
    }
    stages
        .into_iter()
        .enumerate()
        .filter_map(|(i, stage)| {
            let stage = stage?;
            Some(Sample { at: i as f64 * STEP, seq: stage_to_seq(&stage)?, stage })
        })
        .collect()
}

/// The stage at each of `times`, in the same order.
fn read_all<R: FnMut(f64) -> Option<String> + Send>(
    readers: &mut [R],
    times: &[f64],
    mut progress: impl FnMut(f64),
) -> Vec<Option<String>> {
    let next = AtomicUsize::new(0);
    let mut stages = vec![None; times.len()];
    std::thread::scope(|scope| {
        let (done, results) = mpsc::channel();
        for read in readers.iter_mut() {
            let (done, next) = (done.clone(), &next);
            scope.spawn(move || {
                while let Some((i, at)) = Some(next.fetch_add(1, Ordering::Relaxed)).and_then(|i| Some((i, *times.get(i)?))) {
                    if done.send((i, read(at))).is_err() {
                        break;
                    }
                }
            });
        }
        drop(done);
        for (count, (i, stage)) in results.into_iter().enumerate() {
            stages[i] = stage;
            progress((count + 1) as f64 / times.len() as f64);
        }
    });
    stages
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

    // Used by one thread at a time: `stage_at` keeps no state outside the handle.
    unsafe impl Send for Video {}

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
    let videos = (0..READERS)
        .map(|_| video::Video::open(path))
        .collect::<Option<Vec<_>>>()
        .ok_or("This file cannot be read as a video")?;
    let stalls_before = crate::ocr_helper::stalls();
    let stalls = || crate::ocr_helper::stalls() - stalls_before;
    // Without its text model every read fails. macOS builds the model on first use, which fails on a
    // nearly full disk. A read that hung says nothing about that: look again with the new reader.
    if videos[0].stage_at(0.0).is_none() {
        if stalls() == 0 {
            return Err(NO_TEXT_MODEL.to_string());
        }
        if videos[0].stage_at(0.0).is_none() {
            return Err(TEXT_READER_STUCK.to_string());
        }
    }
    let duration = videos[0].duration;
    let failed = &AtomicUsize::new(0);
    let mut readers: Vec<_> = videos
        .into_iter()
        .map(|video| {
            move |at| {
                if stalls() >= MAX_STALLS {
                    return None;
                }
                let stage = video.stage_at(at);
                failed.fetch_add(usize::from(stage.is_none()), Ordering::Relaxed);
                stage
            }
        })
        .collect();
    let rounds = find_rounds(duration, &mut readers, progress);
    if stalls() >= MAX_STALLS {
        return Err(TEXT_READER_STUCK.to_string());
    }
    // The last frames of a cut-off recording may be missing. More than that, and an empty or
    // patchy result would be saved as if the video had been read. A stretch that fails is read at
    // every step, so failures are counted against all steps, also the ones that were skipped.
    let (failed, looks) = (failed.load(Ordering::Relaxed), (duration / STEP).ceil() as usize);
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
