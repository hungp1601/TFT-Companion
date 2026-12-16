import { useState, useRef, useCallback, useEffect } from "react";
import { isMacOverlayWindow } from "../utils/tauri";

/** Fired on window when any overlay drag starts or ends: `detail.dragging`. */
export const OVERLAY_DRAG_EVENT = "hex-overlay-drag";

interface GhostEvent {
  kind: "shown" | "released" | "cancelled";
  x: number;
  y: number;
}

/**
 * Over fullscreen TFT the HUD web view draws ~10 frames a second, so a dragged panel lags
 * the cursor. On the macOS HUD a native snapshot window (src-tauri/macos-helper/DragGhost.swift)
 * follows the mouse at display rate instead, and the page only places the panel on release.
 */
const canUseNativeGhost = isMacOverlayWindow;

/**
 * Drag a fixed-position element by a handle.
 *
 * On the macOS HUD, a native ghost carries the element while the mouse is down (see
 * `canUseNativeGhost`). Until the ghost shows, and everywhere else, the element moves itself.
 * While it does, nothing goes through React: the element is shifted with the
 * compositor-only `translate` property and the handle gets the `hex-dragging` class
 * directly. The new position is committed to state once, on release, so a big panel
 * (Team Builder, item list) is not re-rendered on every frame or at drag start.
 */
export function useDraggable(enabled: boolean, initialPos = { x: 14, y: 52 }) {
  const [pos, setPos] = useState(initialPos);
  const posRef = useRef(pos);
  posRef.current = pos;
  const nodeRef = useRef<HTMLElement | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  /** Attach to the positioned element so drags can move it without re-rendering. */
  const ref = useCallback((el: HTMLElement | null) => {
    nodeRef.current = el;
  }, []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled || e.button !== 0) return;
      const target = e.target as HTMLElement;
      // Don't start dragging when clicking interactive controls inside header
      if (target.closest("input, button, select, textarea, a")) return;
      e.preventDefault();
      stopRef.current?.();

      const el = nodeRef.current;
      const handle = e.currentTarget as HTMLElement;
      const start = posRef.current;
      const offset = { x: e.clientX - start.x, y: e.clientY - start.y };
      let latest: { x: number; y: number } | null = null;
      const clamp = (x: number, y: number) => ({
        x: Math.max(0, Math.min(window.innerWidth - 160, x)),
        y: Math.max(0, Math.min(window.innerHeight - 60, y)),
      });

      // Native ghost: "pending" until its snapshot is up, then "shown" until release.
      let ghost: "off" | "pending" | "shown" = "off";
      let finished = false;
      let unlistenGhost: (() => void) | null = null;
      let releaseTimer: number | null = null;
      const prevOpacity = el?.style.opacity ?? "";
      const box = el?.getBoundingClientRect();
      // The box can sit off `pos` (e.g. the pill bar's edge transform): keep that shift.
      const shift = box ? { x: box.left - start.x, y: box.top - start.y } : { x: 0, y: 0 };

      handle.classList.add("hex-dragging");
      if (el) el.style.willChange = "translate";
      window.dispatchEvent(new CustomEvent(OVERLAY_DRAG_EVENT, { detail: { dragging: true } }));

      const onMove = (ev: PointerEvent) => {
        const next = clamp(ev.clientX - offset.x, ev.clientY - offset.y);
        latest = next;
        // The ghost is carrying the element: leave the page alone.
        if (ghost === "shown") return;
        // The browser already coalesces pointermove to one per frame; write straight away.
        if (el) el.style.translate = `${next.x - start.x}px ${next.y - start.y}px`;
        else setPos(next);
      };

      const removeDomListeners = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        window.removeEventListener("blur", onUp);
      };

      const finish = (final: { x: number; y: number } | null) => {
        if (finished) return;
        finished = true;
        stopRef.current = null;
        removeDomListeners();
        if (releaseTimer !== null) window.clearTimeout(releaseTimer);
        unlistenGhost?.();
        handle.classList.remove("hex-dragging");
        if (el) {
          el.style.translate = "";
          el.style.willChange = "";
          if (final) {
            // Apply the final spot now so there is no one-frame jump before React renders it.
            el.style.left = `${final.x}px`;
            el.style.top = `${final.y}px`;
          }
          el.style.opacity = prevOpacity;
        }
        if (final) setPos(final);
        window.dispatchEvent(new CustomEvent(OVERLAY_DRAG_EVENT, { detail: { dragging: false } }));
        if (ghost !== "off") {
          // Drop the ghost once the page has drawn the element at its new spot.
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              void import("@tauri-apps/api/core").then(({ invoke }) => invoke("drag_ghost_dismiss")).catch(() => {});
            })
          );
        }
      };

      const onUp = () => {
        if (ghost === "shown") {
          // Native reports the exact release spot; don't wait forever if it never comes.
          removeDomListeners();
          releaseTimer = window.setTimeout(() => finish(latest), 600);
          return;
        }
        finish(latest);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      window.addEventListener("blur", onUp);
      stopRef.current = () => finish(latest);

      if (el && box && canUseNativeGhost()) {
        ghost = "pending";
        const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
        void Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")])
          .then(async ([{ listen }, { invoke }]) => {
            const un = await listen<GhostEvent>("drag-ghost", ({ payload }) => {
              if (payload.kind === "shown") {
                if (finished) return; // finish() already asks for a dismiss
                ghost = "shown";
                el.style.translate = "";
                el.style.opacity = "0";
              } else if (payload.kind === "released") {
                finish(clamp(payload.x - shift.x, payload.y - shift.y));
              } else if (ghost === "pending") {
                ghost = "off"; // no ghost: the page keeps dragging the element itself
              }
            });
            if (finished) {
              un();
              return;
            }
            unlistenGhost = un;
            await invoke("drag_ghost_begin", {
              rect: { x: box.left, y: box.top, width: box.width, height: box.height },
              grabX: e.clientX - box.left,
              grabY: e.clientY - box.top,
              minX: shift.x,
              minY: shift.y,
              maxX: window.innerWidth - 160 + shift.x,
              maxY: window.innerHeight - 60 + shift.y,
              radius,
            });
          })
          .catch(() => {
            if (ghost === "pending") ghost = "off";
          });
      }
    },
    [enabled]
  );

  // End a drag cleanly if the panel unmounts mid-drag (e.g. Esc closes it).
  useEffect(() => () => stopRef.current?.(), []);

  // Keep dragged overlay bars/drawers inside viewport when TFT window resizes or changes monitor
  useEffect(() => {
    if (!enabled) return;
    const onResize = () => {
      setPos((prev) => ({
        x: Math.max(0, Math.min(Math.max(0, window.innerWidth - 160), prev.x)),
        y: Math.max(0, Math.min(Math.max(0, window.innerHeight - 60), prev.y)),
      }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [enabled]);

  return { pos, onPointerDown, ref };
}
