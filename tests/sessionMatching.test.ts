import "./helpers/resolveTs.ts";
import assert from "node:assert/strict";
import test from "node:test";

const { matchSessionsToMatches, replayAccount, replaysOfAccount } = await import("../src/components/match-history/sessionMatching.ts");
const { arrivedSince } = await import("../src/components/replays/replayUtils.ts");

const at = (h: number, m: number) => new Date(2026, 11, 21, h, m).getTime();
const match = (match_id: string, from: number, to: number) => ({ match_id, game_datetime: to, game_duration: (to - from) / 1000 });
const session = (session_id: string, self_riot_id: string, times: number[], lobby_players: string[] = []) =>
  ({ session_id, self_riot_id, lobby_players, rounds: times.map((recorded_at) => ({ recorded_at })) }) as never;
const ids = (found: Record<string, { session_id: string }>) =>
  Object.fromEntries(Object.entries(found).map(([id, s]) => [id, s.session_id]));

test("rounds tracked on one account never show in a match of another played at the same time", () => {
  const matches = [match("m", at(12, 38), at(13, 16))];
  const sessions = [session("s", "Đạt#6969", [at(12, 40), at(12, 50), at(13, 8)])];
  assert.deepEqual(ids(matchSessionsToMatches(matches, sessions, "Other#2008")), {});
  assert.deepEqual(ids(matchSessionsToMatches(matches, sessions, "đạt#6969")), { m: "s" });
  assert.deepEqual(ids(matchSessionsToMatches(matches, sessions, "Đạt#1")), {});
});

test("switching accounts between matches keeps each session with its own", () => {
  const sessions = [
    session("a1", "A#1", [at(10, 5), at(10, 30)]),
    session("b", "B#1", [at(10, 45), at(11, 10)]),
    session("a2", "A#1", [at(11, 25), at(11, 50)]),
  ];
  const ofA = [match("A1", at(10, 0), at(10, 38)), match("A2", at(11, 20), at(11, 58))];
  assert.deepEqual(ids(matchSessionsToMatches(ofA, sessions, "A#1")), { A1: "a1", A2: "a2" });
  assert.deepEqual(ids(matchSessionsToMatches([match("B1", at(10, 40), at(11, 18))], sessions, "B#1")), { B1: "b" });
});

test("a session is not given to a neighbouring match", () => {
  const matches = [match("early", at(16, 50), at(17, 16))];
  assert.deepEqual(matchSessionsToMatches(matches, [session("s", "A#1", [at(17, 43), at(17, 44)])], "A#1"), {});
});

test("after an early knock-out the next match overlaps the old one", () => {
  const matches = [match("next", at(16, 33), at(17, 6)), match("old", at(16, 7), at(16, 48))];
  const sessions = [session("s2", "A#1", [at(16, 35), at(16, 45)]), session("s1", "A#1", [at(16, 13), at(16, 21)])];
  assert.deepEqual(ids(matchSessionsToMatches(matches, sessions, "A#1")), { next: "s2", old: "s1" });
});

test("of the pieces of a restarted match, the longest is shown", () => {
  const sessions = [session("short", "A#1", [at(10, 5)]), session("long", "A#1", [at(10, 10), at(10, 20)])];
  assert.deepEqual(ids(matchSessionsToMatches([match("m", at(10, 0), at(10, 38))], sessions, "A#1")), { m: "long" });
});

test("a session without a name goes by its lobby, a name without a tag by the name", () => {
  const matches = [match("m", at(10, 0), at(10, 38))];
  assert.deepEqual(ids(matchSessionsToMatches(matches, [session("s", "", [at(10, 5)], ["A#1", "X#2"])], "A#1")), { m: "s" });
  assert.deepEqual(matchSessionsToMatches(matches, [session("s", "", [at(10, 5)])], "A#1"), {});
  assert.deepEqual(ids(matchSessionsToMatches(matches, [session("s", "A", [at(10, 5)])], "A#1")), { m: "s" });
});

test("a video of another account is left out, one nothing was tracked in stays", () => {
  const video = (clock: string, until: number) =>
    ({ name: `TFT_2026-12-21_${clock}.mp4`, path: clock, size_bytes: 1, created_at: until / 1000 });
  const tracked = video("10-00-00", at(10, 38));
  const untracked = video("12-00-00", at(12, 38));
  const sessions = [session("s", "A#1", [at(10, 5)])];
  assert.deepEqual(replaysOfAccount([tracked, untracked], sessions, "A#1", true), [tracked, untracked]);
  assert.deepEqual(replaysOfAccount([tracked, untracked], sessions, "B#1", true), [untracked]);
});

test("a video played on a second account goes to that account, never to an opponent or a stranger", () => {
  const video = { name: "TFT_2026-12-21_10-00-00.mp4", path: "v", size_bytes: 1, created_at: at(10, 38) / 1000 };
  const sessions = [session("s", "Second#1", [at(10, 5), at(10, 30)], ["Second#1", "Foe#2"])];
  assert.equal(replayAccount(video, sessions), "Second#1");
  assert.deepEqual(replaysOfAccount([video], sessions, "second#1", false), [video]);
  assert.deepEqual(replaysOfAccount([video], sessions, "Main#1", true), []);
  assert.deepEqual(replaysOfAccount([video], sessions, "Foe#2", false), []);
  // Nothing says whose it is: only the user's own profile may show it
  const unnamed = [session("s", "", [at(10, 5)], ["Second#1", "Foe#2"])];
  assert.equal(replayAccount(video, unnamed), null);
  assert.deepEqual(replaysOfAccount([video], unnamed, "Foe#2", false), []);
  assert.deepEqual(replaysOfAccount([video], [], "Foe#2", false), []);
  assert.deepEqual(replaysOfAccount([video], [], "Main#1", true), [video]);
});

test("the history is complete once it has the match that was left, which can end much later", () => {
  const before = { game_datetime: at(13, 6) };
  const leftAt = at(13, 24);
  assert.equal(arrivedSince([before], leftAt), false);
  assert.equal(arrivedSince([{ game_datetime: at(13, 41) }, before], leftAt), true);
  assert.equal(arrivedSince([{ game_datetime: leftAt - 5_000 }], leftAt), true);
  assert.equal(arrivedSince([{ game_datetime: at(13, 41) / 1000 }], leftAt), true);
});
