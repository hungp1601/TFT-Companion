import { useEffect, useState, useCallback, useRef } from "react";

export interface TftWindowInfo {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TftConnectionState = "searching" | "attached" | "detached";

interface TftStatePayload {
  state:
    | "Detached"
    | { Attached?: { x?: number; y?: number; width?: number; height?: number } }
    | {
        state?: string;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      };
}

// —— Window label detection ———————————————————————————————————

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

// —— Overlay window manager ———————————————————————————————————

/**
 * Resize and reposition the Tauri overlay window to match the
 * TFT game window geometry, then ensure it's visible.
 */
async function snapToGameWindow(info: TftWindowInfo): Promise<void> {
  try {
    const { getCurrentWindow, LogicalSize, LogicalPosition } =
      await import("@tauri-apps/api/window");

    const win = getCurrentWindow();

    await win.setPosition(new LogicalPosition(info.x, info.y));
    await win.setSize(new LogicalSize(info.width, info.height));
  } catch {
    // Not in Tauri or API unavailable — silent
  }
}

/**
 * Hide the overlay window when TFT is not running.
 */
async function hideOverlay(): Promise<void> {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    await win.hide();
  } catch {
    // Not in Tauri — silent
  }
}

// —— Hook —————————————————————————————————————————

/**
 * Hook that listens for TFT process attach/detach events from the
 * Rust backend's process watcher thread.
 *
 * On mount, starts listening for `tft-attached` and `tft-detached`
 * events. When attached with geometry info, automatically resizes
 * and repositions the Tauri overlay to match the TFT game window.
 * When detached, hides the overlay.
 *
 * Returns the current connection state + window geometry.
 */
export function useTftWatcher(options?: { autoManageWindow?: boolean; enabled?: boolean }) {
  const autoManage = options?.autoManageWindow ?? true;
  const enabled = options?.enabled ?? true;
  const [state, setState] = useState<TftConnectionState>("searching");
  const [windowInfo, setWindowInfo] = useState<TftWindowInfo | null>(null);
  const lastAttachedRef = useRef<TftWindowInfo | null>(null);

  const handleAttached = useCallback(
    (payload: TftStatePayload) => {
      const raw = payload?.state;
      const s =
        raw && typeof raw === "object" && "Attached" in raw && raw.Attached
          ? raw.Attached
          : raw && typeof raw === "object"
          ? raw
          : null;
      setState("attached");
      if (s && "x" in s && typeof s.x === "number" && (s.width ?? 0) >= 400 && (s.height ?? 0) >= 300) {
        const info: TftWindowInfo = {
          x: s.x ?? 0,
          y: s.y ?? 0,
          width: s.width ?? 1920,
          height: s.height ?? 1080,
        };
        setWindowInfo(info);

        // Only snap if geometry actually changed
        const prev = lastAttachedRef.current;
        if (
          autoManage &&
          (!prev ||
            prev.x !== info.x ||
            prev.y !== info.y ||
            prev.width !== info.width ||
            prev.height !== info.height)
        ) {
          lastAttachedRef.current = info;
          snapToGameWindow(info);
        }
      }
    },
    [autoManage]
  );

  const handleDetached = useCallback(() => {
    setState("detached");
    setWindowInfo(null);
    lastAttachedRef.current = null;

    if (autoManage) {
      hideOverlay();
    }
  }, [autoManage]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let unlistenAttach: (() => void) | undefined;
    let unlistenDetach: (() => void) | undefined;
    let unlistenClear: (() => void) | undefined;

    async function setup() {
      try {
        const { listen } = await import("@tauri-apps/api/event");

        const fnAttach = await listen<TftStatePayload>(
          "tft-attached",
          (event) => handleAttached(event.payload)
        );
        if (!active) { fnAttach(); return; }
        unlistenAttach = fnAttach;

        const fnDetach = await listen<TftStatePayload>(
          "tft-detached",
          () => handleDetached()
        );
        if (!active) { fnDetach(); return; }
        unlistenDetach = fnDetach;

        // Listen for cache-clear events (PUUID cleared after 30s detach)
        const fnClear = await listen<{ reason: string }>("clear-puuid", () => {
          setWindowInfo(null);
        });
        if (!active) { fnClear(); return; }
        unlistenClear = fnClear;
      } catch {
        // Not running inside Tauri — skip event listening
        if (active) setState("detached");
      }
    }

    setup();

    return () => {
      active = false;
      unlistenAttach?.();
      unlistenDetach?.();
      unlistenClear?.();
    };
  }, [enabled, handleAttached, handleDetached]);

  return { state, windowInfo };
}

/**
 * Simple visual indicator for TFT connection status.
 */
export function TftConnectionBadge({ state }: { state: TftConnectionState }) {
  const colors: Record<TftConnectionState, string> = {
    searching: "var(--text-muted)",
    attached: "var(--status-ok)",
    detached: "var(--status-danger)",
  };

  const labels: Record<TftConnectionState, string> = {
    searching: "Searching for TFT...",
    attached: "TFT Detected",
    detached: "TFT Not Running",
  };

  return (
    <div
      className="hex-inline-indicator"
      style={{ fontSize: 10, opacity: 0.7 }}
    >
      <span
        className={`hex-pulse-dot ${
          state === "attached" ? "hex-pulse-green" : state === "searching" ? "hex-pulse-off" : "hex-pulse-red"
        }`}
        style={{ background: colors[state] }}
      />
      {labels[state]}
    </div>
  );
}