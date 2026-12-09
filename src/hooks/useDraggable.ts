import { useState, useRef, useCallback, useEffect } from "react";

export function useDraggable(enabled: boolean, initialPos = { x: 14, y: 52 }) {
  const [pos, setPos] = useState(initialPos);
  const [dragging, setDragging] = useState(false);
  const offsetRef = useRef({ x: 0, y: 0 });

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!enabled) return;
      const target = e.target as HTMLElement;
      // Don't start dragging when clicking interactive controls inside header
      if (target.closest("input, button, select, textarea, a")) return;
      e.preventDefault();
      offsetRef.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
      setDragging(true);
    },
    [enabled, pos.x, pos.y]
  );

  useEffect(() => {
    if (!enabled) return;
    window.dispatchEvent(new CustomEvent("hex-overlay-drag", { detail: { dragging } }));
    return () => {
      if (dragging) {
        window.dispatchEvent(new CustomEvent("hex-overlay-drag", { detail: { dragging: false } }));
      }
    };
  }, [enabled, dragging]);

  useEffect(() => {
    if (!dragging) return;
    let rafId: number | null = null;
    let latestPos: { x: number; y: number } | null = null;

    const onMove = (e: PointerEvent) => {
      const nextX = Math.max(0, Math.min(window.innerWidth - 160, e.clientX - offsetRef.current.x));
      const nextY = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - offsetRef.current.y));
      latestPos = { x: nextX, y: nextY };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          if (latestPos) {
            setPos(latestPos);
          }
        });
      }
    };
    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (latestPos) {
        setPos(latestPos);
      }
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [dragging]);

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

  return { pos, dragging, onPointerDown };
}
