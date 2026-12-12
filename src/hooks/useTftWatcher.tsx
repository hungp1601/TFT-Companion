import { useEffect, useState } from "react";

export type TftConnectionState = "searching" | "attached" | "detached";

/**
 * Detect which Tauri window we're running in.
 * Returns "dashboard", "overlay", or "unknown" (browser preview / error).
 */
export function useWindowLabel(): string {
  const [label, setLabel] = useState("unknown");

  useEffect(() => {
    async function detect() {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const win = getCurrentWindow();
        setLabel(win.label);
      } catch {
        // Not in Tauri — browser preview mode
        setLabel("unknown");
      }
    }
    detect();
  }, []);

  return label;
}

// Rust owns the windows. Subscribe before reading the snapshot so a dashboard
// loaded after the first watcher tick still displays the current game state.
export function useTftWatcher(enabled: boolean): TftConnectionState {
  const [state, setState] = useState<TftConnectionState>("searching");

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let receivedEvent = false;
    const stops: (() => void)[] = [];

    async function subscribe() {
      const { listen } = await import("@tauri-apps/api/event");
      for (const status of ["attached", "detached"] as const) {
        const stop = await listen(`tft-${status}`, () => {
          receivedEvent = true;
          if (!cancelled) setState(status);
        });
        if (cancelled) return stop();
        stops.push(stop);
      }
      const { invoke } = await import("@tauri-apps/api/core");
      // A detach could have landed between the two listener registrations.
      // Only events after this point supersede the snapshot.
      receivedEvent = false;
      const attached = await invoke<boolean>("is_tft_attached");
      if (!cancelled && !receivedEvent) setState(attached ? "attached" : "detached");
    }

    subscribe().catch(() => {
      if (!cancelled && !receivedEvent) setState("detached");
    });
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, [enabled]);

  return state;
}
