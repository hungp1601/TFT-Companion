import { useEffect, useRef, useState } from "react";

const SHOW_DELAY_MS = 350;
const GAP = 8;
const EDGE = 8;

interface Hint {
  text: string;
  x: number;
  y: number;
  above: boolean;
}

/**
 * Hover hints for the whole overlay. Native `title` tooltips rarely appear there, because the
 * overlay panel floats over the game and is usually not the key window. This reads the same
 * `title` text, moves it to `data-hex-tip` so the native one can't double up, and draws it itself.
 */
export function OverlayHint({ root }: { root: string }) {
  const [hint, setHint] = useState<Hint | null>(null);
  // Hiding only flips this: the text and position stay put while the hint fades out.
  const [visible, setVisible] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  useEffect(() => {
    const container = document.querySelector(root);
    if (!container) return;
    let timer: number | null = null;
    let current: Element | null = null;

    const clear = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      current = null;
      setVisible(false);
    };

    const tipOf = (el: Element) => {
      const title = el.getAttribute("title");
      if (title) {
        el.setAttribute("data-hex-tip", title);
        el.removeAttribute("title");
      }
      return el.getAttribute("data-hex-tip") ?? "";
    };

    const onOver = (e: Event) => {
      const target = (e.target as Element | null)?.closest("[title], [data-hex-tip]");
      if (target === current) return;
      clear();
      if (!target || !container.contains(target)) return;
      const text = tipOf(target);
      if (!text) return;
      current = target;
      timer = window.setTimeout(() => {
        timer = null;
        const r = target.getBoundingClientRect();
        // Prefer below (the pill bar sits at the top); flip above near the bottom edge.
        const above = window.innerHeight - r.bottom < 60 && r.top > 60;
        setShift(0);
        setHint({ text, x: r.left + r.width / 2, y: above ? r.top - GAP : r.bottom + GAP, above });
        setVisible(true);
      }, SHOW_DELAY_MS);
    };

    const onOut = (e: Event) => {
      const next = (e as PointerEvent).relatedTarget as Element | null;
      if (current && next && current.contains(next)) return;
      clear();
    };

    container.addEventListener("pointerover", onOver);
    container.addEventListener("pointerout", onOut);
    container.addEventListener("pointerdown", clear, true);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("blur", clear);
    return () => {
      clear();
      container.removeEventListener("pointerover", onOver);
      container.removeEventListener("pointerout", onOut);
      container.removeEventListener("pointerdown", clear, true);
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("blur", clear);
    };
  }, [root]);

  // Keep the box on screen once its real width is known.
  useEffect(() => {
    const box = boxRef.current;
    if (!hint || !box) return;
    const r = box.getBoundingClientRect();
    if (r.left < EDGE) setShift(EDGE - r.left);
    else if (r.right > window.innerWidth - EDGE) setShift(window.innerWidth - EDGE - r.right);
  }, [hint]);

  // Always mounted so showing a hint is a style/text change, not a DOM insertion
  // (the overlay watches DOM insertions to recompute its clickable areas).
  return (
    <div
      ref={boxRef}
      className={`hex-overlay-hint${visible ? " is-visible" : ""}${hint?.above ? " is-above" : ""}`}
      role="tooltip"
      aria-hidden={!visible}
      style={hint ? { left: hint.x + shift, top: hint.y } : undefined}
    >
      {hint?.text}
    </div>
  );
}
