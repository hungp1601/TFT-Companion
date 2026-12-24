import type { MatchRoundSession } from "../round-detail/roundDetailUtils";
import { matchSpan, replaySpan, type PlayedMatch, type ReplayFile } from "../replays/replayUtils";

/** Riot's clock and this computer's may differ a little. */
const CLOCK_SLACK = 60_000;

const fold = (name: string) => name.normalize("NFC").trim().toLowerCase();

/** Same account. A name recorded without its tag is compared by name only. */
function sameAccount(a: string, b: string): boolean {
  const [x, y] = [fold(a), fold(b)];
  return x.includes("#") && y.includes("#") ? x === y : x.split("#")[0] === y.split("#")[0];
}

function isPlayedBy(session: MatchRoundSession, riotId: string): boolean {
  if (session.self_riot_id) return sameAccount(session.self_riot_id, riotId);
  return session.lobby_players.some((p) => sameAccount(p, riotId));
}

const roundsWithin = (session: MatchRoundSession, from: number, to: number): number =>
  session.rounds.filter((r) => r.recorded_at >= from && r.recorded_at <= to).length;

/**
 * The tracked session of each of `riotId`'s matches: played on that account, with most of its rounds
 * recorded during the match. Of several (the app was restarted mid-match), the one with the most rounds.
 */
export function matchSessionsToMatches(
  matches: PlayedMatch[],
  sessions: MatchRoundSession[],
  riotId: string
): Record<string, MatchRoundSession> {
  const found: Record<string, MatchRoundSession> = {};
  for (const session of sessions) {
    if (session.rounds.length === 0 || !isPlayedBy(session, riotId)) continue;
    let best: { id: string; inside: number; start: number } | null = null;
    for (const m of matches) {
      const [start, end] = matchSpan(m);
      const inside = roundsWithin(session, start - CLOCK_SLACK, end + CLOCK_SLACK);
      if (inside * 2 <= session.rounds.length) continue;
      // A match goes on after you are knocked out, so your next one can overlap it: the later one is yours.
      if (!best || inside > best.inside || (inside === best.inside && start > best.start)) {
        best = { id: m.match_id, inside, start };
      }
    }
    if (best && session.rounds.length > (found[best.id]?.rounds.length ?? 0)) found[best.id] = session;
  }
  return found;
}

/** Without the videos known to show another account: only that one had rounds tracked while recording. */
export function replaysOfAccount(replays: ReplayFile[], sessions: MatchRoundSession[], riotId: string): ReplayFile[] {
  return replays.filter((replay) => {
    const span = replaySpan(replay);
    const during = span ? sessions.filter((s) => roundsWithin(s, ...span) > 0) : [];
    return during.length === 0 || during.some((s) => isPlayedBy(s, riotId));
  });
}
