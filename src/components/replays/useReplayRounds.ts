import { useCallback, useEffect, useRef, useState } from "react";
import { tauriInvoke } from "../app/appUtils";
import type { ReplayRound } from "./replayUtils";

/** The rounds of one replay: saved ones at once, otherwise found by reading the video. */
export function useReplayRounds(path: string) {
  const [rounds, setRounds] = useState<ReplayRound[]>([]);
  /** 0..1 while the video is being read, else null. */
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const scan = useCallback(async (again: boolean) => {
    setProgress(0);
    setError(null);
    try {
      const found = await tauriInvoke<ReplayRound[]>("scan_replay_rounds", { path, again });
      if (alive.current) setRounds(found);
    } catch (err) {
      if (alive.current) setError(String(err));
    } finally {
      if (alive.current) setProgress(null);
    }
  }, [path]);

  const save = useCallback((next: ReplayRound[]) => {
    setRounds(next);
    setError(null);
    tauriInvoke("save_replay_rounds", { path, rounds: next }).catch((err) => {
      if (alive.current) setError(String(err));
    });
  }, [path]);

  useEffect(() => {
    alive.current = true;
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<[string, number]>("replay-scan-progress", ({ payload: [scanned, done] }) => {
          if (alive.current && scanned === path) setProgress((shown) => (shown === null ? null : done));
        })
      )
      .catch(() => undefined);
    tauriInvoke<ReplayRound[] | null>("get_replay_rounds", { path })
      .then((saved) => {
        if (!alive.current) return;
        if (saved) setRounds(saved);
        else void scan(false);
      })
      .catch((err) => {
        if (alive.current) setError(String(err));
      });
    return () => {
      alive.current = false;
      void listener.then((stop) => stop?.());
    };
  }, [path, scan]);

  return { rounds, progress, error, scan, save };
}
