import { useCallback, useEffect, useRef, useState } from "react";
import { tauriInvoke } from "../components/app/appUtils";
import { arrivedSince } from "../components/replays/replayUtils";

const RETRY_EVERY = 2 * 60_000;
/** The longest a match goes on after you are knocked out, with room to spare. */
const GIVE_UP_AFTER = 30 * 60_000;

/** Whether the open player's stored history has the match played at `leftAt`. */
export async function hasMatchOf(leftAt: number): Promise<boolean> {
  const stored = await tauriInvoke<{ game_datetime: number }[]>("get_match_history", { limit: 20 });
  return arrivedSince(stored ?? [], leftAt);
}

/**
 * Brings in the match you just left. Riot lists it only once all 8 players are done, often minutes
 * after you were knocked out, so the history is asked again until it is there. Starts by itself when
 * a recording stops; call the returned function when a match was seen to end another way.
 */
export function useMatchArrival(enabled: boolean, onNewMatches: () => void) {
  const [leftAt, setLeftAt] = useState<number | null>(null);
  const onNewRef = useRef(onNewMatches);
  onNewRef.current = onNewMatches;

  useEffect(() => {
    if (!enabled) return;
    // The event also fires when a recording starts or a setting changes: only a stop counts.
    let recording = false;
    let alive = true;
    tauriInvoke<{ is_recording: boolean }>("get_recording_status")
      .then((status) => { if (alive) recording ||= status.is_recording; })
      .catch(() => {});
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ is_recording: boolean }>("match-recording-changed", ({ payload }) => {
          if (recording && !payload.is_recording) setLeftAt(Date.now());
          recording = payload.is_recording;
        }))
      .catch(() => undefined);
    return () => {
      alive = false;
      void listener.then((stop) => stop?.());
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || leftAt === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    const attempt = async () => {
      let found = false;
      try {
        const { new_matches } = await tauriInvoke<{ new_matches: number }>("refresh_matches", { count: 20 });
        found = await hasMatchOf(leftAt);
        if (!cancelled && (found || new_matches > 0)) onNewRef.current();
      } catch {
        // Offline or rate limited: the next attempt may get through.
      }
      if (!cancelled && !found && Date.now() - startedAt < GIVE_UP_AFTER) {
        timer = setTimeout(() => void attempt(), RETRY_EVERY);
      }
    };
    void attempt();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, leftAt]);

  return useCallback((at: number) => setLeftAt(at), []);
}
