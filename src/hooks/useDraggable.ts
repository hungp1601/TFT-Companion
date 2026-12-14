import { useState, useRef, useCallback, useEffect } from "react";

/** Fired on window when any overlay drag starts or ends: `detail.dragging`. */
export const OVERLAY_DRAG_EVENT = "hex-overlay-drag";

/**
 * Drag a fixed-position element by a handle.
 *
 * While the pointer moves, nothing goes through React: the element is shifted with the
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

      handle.classList.add("hex-dragging");
      if (el) el.style.willChange = "translate";
      window.dispatchEvent(new CustomEvent(OVERLAY_DRAG_EVENT, { detail: { dragging: true } }));

      const onMove = (ev: PointerEvent) => {
        const x = Math.max(0, Math.min(window.innerWidth - 160, ev.clientX - offset.x));
        const y = Math.max(0, Math.min(window.innerHeight - 60, ev.clientY - offset.y));
        latest = { x, y };
        // The browser already coalesces pointermove to one per frame; write straight away.
        if (el) el.style.translate = `${x - start.x}px ${y - start.y}px`;
        else setPos(latest);
      };

      const stop = () => {
        stopRef.current = null;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("blur", stop);
        handle.classList.remove("hex-dragging");
        if (el) {
          el.style.translate = "";
          el.style.willChange = "";
          if (latest) {
            // Apply the final spot now so there is no one-frame jump before React renders it.
            el.style.left = `${latest.x}px`;
            el.style.top = `${latest.y}px`;
          }
        }
        if (latest) setPos(latest);
        window.dispatchEvent(new CustomEvent(OVERLAY_DRAG_EVENT, { detail: { dragging: false } }));
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("blur", stop);
      stopRef.current = stop;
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
