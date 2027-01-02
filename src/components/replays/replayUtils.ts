import { LANGUAGES, type Locale } from "../../i18n/languages.ts";
import type { MatchRoundRecord } from "../round-detail/roundDetailUtils";

export interface ReplayFile {
  name: string;
  path: string;
  size_bytes: number;
  created_at: number;
}

/** Where a round starts in the video. `manual` ones were placed by the user. */
export interface ReplayRound {
  stage: string;
  at_ms: number;
  manual: boolean;
}

/** Stage 1 has 4 rounds, every later one 7. */
export function stageRounds(stage: number): string[] {
  return Array.from({ length: stage === 1 ? 4 : 7 }, (_, i) => `${stage}-${i + 1}`);
}

export const stageOf = (round: string): number => Number(round.split("-")[0]);

/** Rounds by stage. `all` adds the rounds without a time, up to one stage past the last found one. */
export function groupByStage(rounds: ReplayRound[], all: boolean): { stage: number; names: string[] }[] {
  const last = Math.max(0, ...rounds.map((r) => stageOf(r.stage)));
  const count = all ? Math.min(8, Math.max(2, last + 1)) : last;
  return Array.from({ length: count }, (_, i) => i + 1)
    .map((stage) => ({
      stage,
      names: stageRounds(stage).filter((name) => all || rounds.some((r) => r.stage === name)),
    }))
    .filter((group) => group.names.length > 0);
}

/** Index of the round playing at `seconds`, -1 before the first one. */
export function roundIndexAt(rounds: ReplayRound[], seconds: number): number {
  // A seek lands on the nearest frame, which can be slightly before the asked time.
  const ms = seconds * 1000 + 100;
  let index = -1;
  rounds.forEach((r, i) => {
    if (r.at_ms <= ms) index = i;
  });
  return index;
}

/** Like the previous button of a music player: back to the start of this round, then to the one before. */
export function previousStart(rounds: ReplayRound[], seconds: number): number {
  const index = roundIndexAt(rounds, seconds);
  if (index < 0) return 0;
  const start = rounds[index].at_ms / 1000;
  if (seconds - start > 3) return start;
  return index > 0 ? rounds[index - 1].at_ms / 1000 : 0;
}

export function nextStart(rounds: ReplayRound[], seconds: number): number | null {
  const next = rounds[roundIndexAt(rounds, seconds) + 1];
  return next ? next.at_ms / 1000 : null;
}

export function placeRound(rounds: ReplayRound[], stage: string, seconds: number): ReplayRound[] {
  return [
    ...rounds.filter((r) => r.stage !== stage),
    { stage, at_ms: Math.round(seconds * 1000), manual: true },
  ].sort((a, b) => a.at_ms - b.at_ms);
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

/** The recorder names files after the moment recording started (local time). Null for any other name. */
export function replayStart(name: string): number | null {
  const m = /^TFT_(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)\.mp4$/.exec(name);
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

export function replayTitle(name: string, locale: Locale): string {
  const start = replayStart(name);
  if (start === null) return name.replace(/\.mp4$/i, "");
  return new Intl.DateTimeFormat(LANGUAGES[locale].dates, {
    weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(start);
}

export interface PlayedMatch {
  match_id: string;
  /** When the match ended. */
  game_datetime: number;
  /** Seconds, 0 when unknown. */
  game_duration: number;
}

const MINUTE = 60_000;
const USUAL_MATCH = 38 * MINUTE;

export function matchSpan(m: PlayedMatch): [number, number] {
  const end = m.game_datetime < 1e12 ? m.game_datetime * 1000 : m.game_datetime;
  return [end - (m.game_duration > 0 ? m.game_duration * 1000 : USUAL_MATCH), end];
}

export function replaySpan(replay: ReplayFile): [number, number] | null {
  const start = replayStart(replay.name);
  if (start === null) return null;
  // The file was last written when recording stopped, unless it was copied or edited since
  const end = replay.created_at * 1000;
  return [start, end > start && end - start < 90 * MINUTE ? end : start + USUAL_MATCH];
}

/** Whether `matches` has the one left at `leftAt`, or a later one. A match ends when you leave it or after. */
export function arrivedSince(matches: Pick<PlayedMatch, "game_datetime">[], leftAt: number): boolean {
  // You see the end of a match a little after Riot's clock does
  return matches.some((m) => matchSpan({ ...m, match_id: "", game_duration: 0 })[1] >= leftAt - 2 * MINUTE);
}

/** The videos of each match, oldest first. A video belongs to the match that most of it was recorded during. */
export function matchReplaysToMatches(matches: PlayedMatch[], replays: ReplayFile[]): Record<string, ReplayFile[]> {
  const found: Record<string, ReplayFile[]> = {};
  for (const replay of [...replays].sort((a, b) => a.name.localeCompare(b.name))) {
    const span = replaySpan(replay);
    if (!span) continue;
    const [from, to] = span;
    let best: { id: string; shared: number } | null = null;
    for (const m of matches) {
      const [start, end] = matchSpan(m);
      const shared = Math.min(to, end) - Math.max(from, start);
      if (shared > (to - from) / 2 && shared > (best?.shared ?? 0)) best = { id: m.match_id, shared };
    }
    if (best) (found[best.id] ??= []).push(replay);
  }
  return found;
}

/** Whether the video is older than every listed match, so its own match may be further back. */
export function startedBefore(replay: ReplayFile, matches: PlayedMatch[]): boolean {
  const start = replayStart(replay.name);
  return start !== null && matches.every((m) => matchSpan(m)[0] > start);
}

/** The round tracker saves a round as it ends, within minutes of where the video shows it starting. */
const TRACKED_NEAR = 4 * MINUTE;

/** What the round tracker recorded for each round of the video. Rounds of another match are left out. */
export function trackedByStage(name: string, rounds: ReplayRound[], tracked: MatchRoundRecord[]): Record<string, MatchRoundRecord> {
  const start = replayStart(name);
  const found: Record<string, MatchRoundRecord> = {};
  if (start === null) return found;
  for (const { stage, at_ms } of rounds) {
    const record = tracked.find((r) => r.stage === stage);
    if (record && Math.abs(record.recorded_at - (start + at_ms)) < TRACKED_NEAR) found[stage] = record;
  }
  return found;
}
