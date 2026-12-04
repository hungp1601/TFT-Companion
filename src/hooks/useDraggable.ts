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
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const nextX = Math.max(0, Math.min(window.innerWidth - 160, e.clientX - offsetRef.current.x));
      const nextY = Math.max(0, Math.min(window.innerHeight - 60, e.clientY - offsetRef.current.y));
      setPos({ x: nextX, y: nextY });
    };
    const onUp = () => setDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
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
