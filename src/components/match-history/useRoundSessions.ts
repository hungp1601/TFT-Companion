import { useEffect, useState } from "react";
import type { MatchRoundSession } from "../MatchRoundDetail";

/** Matches recorded by the round tracker, kept up to date while one is being played. */
export function useRoundSessions(): MatchRoundSession[] {
  const [roundSessions, setRoundSessions] = useState<MatchRoundSession[]>([]);

  // Load recorded local round sessions (SQLite) + listen for live updates
  useEffect(() => {
    let alive = true;
    let unlisten: (() => void) | undefined;
    let reqSeq = 0;
    const loadSessions = async () => {
      const seq = ++reqSeq;
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<MatchRoundSession[]>("get_round_sessions", { limit: 50 });
        if (alive && seq === reqSeq) {
          setRoundSessions(Array.isArray(list) ? list : []);
        }
      } catch {
        // Ignore in browser preview
      }
    };
    const syncActiveSession = async () => {
      const seq = ++reqSeq;
      try {
        if (!(window as any).__TAURI_INTERNALS__) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const active = await invoke<MatchRoundSession | null>("get_active_round_session");
        if (!alive || seq !== reqSeq) return;
        if (!active) {
          void loadSessions();
          return;
        }
        setRoundSessions((prev) => {
          const idx = prev.findIndex((s) => s.session_id === active.session_id);
          if (idx >= 0) {
            const next = prev.slice();
            next[idx] = active;
            return next;
          }
          return [active, ...prev];
        });
      } catch {
        // Ignore in browser preview
      }
    };
    void loadSessions();
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingWhileHidden = false;
    const scheduleSync = () => {
      if (document.visibilityState === "hidden") {
        pendingWhileHidden = true;
        return;
      }
      if (syncTimer) return;
      syncTimer = setTimeout(() => {
        syncTimer = null;
        if (alive) void syncActiveSession();
      }, 400);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && pendingWhileHidden) {
        pendingWhileHidden = false;
        void syncActiveSession();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("round-tracker-updated", () => {
          scheduleSync();
        })
      )
      .then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (syncTimer) clearTimeout(syncTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unlisten?.();
    };
  }, []);

  return roundSessions;
}
