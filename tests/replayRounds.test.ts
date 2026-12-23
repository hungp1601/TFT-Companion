import assert from "node:assert/strict";
import test from "node:test";
import {
  formatClock, groupByStage, matchReplaysToMatches, nextStart, placeRound, previousStart, replayTitle, roundIndexAt,
  startedBefore, trackedByStage,
} from "../src/components/replays/replayUtils.ts";

const rounds = [
  { stage: "1-1", at_ms: 50_000, manual: false },
  { stage: "1-2", at_ms: 70_000, manual: false },
  { stage: "2-1", at_ms: 174_380, manual: false },
];

test("the playing round follows the video, even when a seek lands a frame early", () => {
  assert.equal(roundIndexAt(rounds, 10), -1);
  assert.equal(roundIndexAt(rounds, 69), 0);
  assert.equal(roundIndexAt(rounds, 174.34), 2);
  assert.equal(roundIndexAt([], 5), -1);
});

test("previous goes to the start of the round first, next stops at the last one", () => {
  assert.equal(previousStart(rounds, 100), 70);
  assert.equal(previousStart(rounds, 71), 50);
  assert.equal(previousStart(rounds, 51), 0);
  assert.equal(previousStart(rounds, 10), 0);
  assert.equal(nextStart(rounds, 10), 50);
  assert.equal(nextStart(rounds, 70), 174.38);
  assert.equal(nextStart(rounds, 200), null);
});

test("placing a round moves it and keeps the order of the video", () => {
  const moved = placeRound(rounds, "1-2", 80.25);
  assert.deepEqual(moved.map((r) => r.stage), ["1-1", "1-2", "2-1"]);
  assert.deepEqual(moved[1], { stage: "1-2", at_ms: 80_250, manual: true });
  assert.deepEqual(placeRound(rounds, "1-3", 100).map((r) => r.stage), ["1-1", "1-2", "1-3", "2-1"]);
});

test("rounds are grouped by stage, with the missing ones only while editing", () => {
  assert.deepEqual(groupByStage(rounds, false), [
    { stage: 1, names: ["1-1", "1-2"] },
    { stage: 2, names: ["2-1"] },
  ]);
  const all = groupByStage(rounds, true);
  assert.deepEqual(all.map((g) => g.names.length), [4, 7, 7]);
  assert.deepEqual(groupByStage([], false), []);
  assert.equal(groupByStage([], true).length, 2);
});

test("times and titles read well", () => {
  assert.equal(formatClock(65.9), "1:05");
  assert.equal(formatClock(3725), "1:02:05");
  assert.match(replayTitle("TFT_2026-12-17_12-29-37.mp4", "en"), /Thursday.*17\/12\/2026.*12:29/);
  assert.equal(replayTitle("my game.mp4", "en"), "my game");
});

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 17, h, m, s).getTime();
const video = (clock: string, until: number) => ({
  name: `TFT_2026-12-17_${clock}.mp4`, path: `/r/${clock}`, size_bytes: 1, created_at: until / 1000,
});
const match = (match_id: string, from: number, to: number) => ({ match_id, game_datetime: to, game_duration: (to - from) / 1000 });

test("a video is found in the match it was recorded in, not in the one before or after", () => {
  const matches = [
    match("after", at(13, 6), at(13, 41)),
    match("mine", at(12, 29, 31), at(13, 5, 40)),
    match("before", at(11, 50), at(12, 28)),
  ];
  // Knocked out before the match ended
  const first = video("12-29-37", at(13, 1, 37));
  assert.deepEqual(matchReplaysToMatches(matches, [first]), { mine: [first] });
  // The game was reopened: two videos, oldest first
  const [a, b] = [video("12-29-37", at(12, 40)), video("12-41-00", at(13, 5))];
  assert.deepEqual(matchReplaysToMatches(matches, [b, a]), { mine: [a, b] });
  // Copied later, so its last write says nothing
  assert.deepEqual(Object.keys(matchReplaysToMatches(matches, [video("12-29-37", at(23, 0))])), ["mine"]);
  // Match without a known length, in seconds
  assert.deepEqual(Object.keys(matchReplaysToMatches([{ match_id: "x", game_datetime: at(13, 5) / 1000, game_duration: 0 }], [first])), ["x"]);
});

test("a video outside every match, or with another name, belongs to none", () => {
  const matches = [match("m", at(12, 29), at(13, 5))];
  assert.deepEqual(matchReplaysToMatches(matches, [video("15-00-00", at(15, 30))]), {});
  assert.deepEqual(matchReplaysToMatches(matches, [{ ...video("12-29-37", at(13, 0)), name: "clip.mp4" }]), {});
});

test("older history is searched only for a video from before the listed matches", () => {
  const matches = [match("m", at(12, 29), at(13, 5))];
  assert.equal(startedBefore(video("11-00-00", at(11, 30)), matches), true);
  assert.equal(startedBefore(video("15-00-00", at(15, 30)), matches), false);
});

test("a round gets the result tracked in its own match only", () => {
  const start = at(12, 29, 37);
  const tracked = (stage: string, recorded_at: number) => ({ stage, recorded_at, result: "WIN" }) as never;
  const name = "TFT_2026-12-17_12-29-37.mp4";
  const own = tracked("2-1", start + 260_000);
  assert.deepEqual(trackedByStage(name, rounds, [own]), { "2-1": own });
  // Same stage of a match played an hour earlier
  assert.deepEqual(trackedByStage(name, rounds, [tracked("2-1", start - 3_600_000)]), {});
  assert.deepEqual(trackedByStage("clip.mp4", rounds, [own]), {});
});
