import { useEffect, useRef, type ReactNode } from "react";
import { isMacOverlayWindow } from "../utils/tauri";

/**
 * A scroll box for the macOS in-game HUD.
 *
 * Over fullscreen TFT macOS slows the HUD web view to ~10 frames a second, so native
 * scrolling (which redraws every frame) stutters. Here the box never scrolls itself: the
 * wheel moves an inner layer with a CSS `transform` transition, which Core Animation plays
 * in the window server at display rate whatever rate the page draws at. The scrollbar is
 * drawn the same way. Everywhere else (dashboard, Windows) it is a plain div with the
 * given class, scrolled natively.
 */
const GLIDE_MS = 130;
const MIN_THUMB = 24;

interface Controller {
  scrollToElement: (el: Element, block: "start" | "nearest") => void;
}
const controllers = new WeakMap<Element, Controller>();

/** `el.scrollIntoView` that also works inside an `OverlayScroll` (which never scrolls natively). */
export function scrollIntoViewSmooth(el: Element | null, block: "start" | "nearest" = "nearest") {
  if (!el) return;
  const box = el.closest(".hex-oscroll");
  const ctl = box && controllers.get(box);
  if (ctl) ctl.scrollToElement(el, block);
  else el.scrollIntoView({ block, behavior: "smooth" });
}

export function OverlayScroll({ className, children }: { className: string; children: ReactNode }) {
  const enabled = useRef(isMacOverlayWindow()).current;
  if (!enabled) return <div className={className}>{children}</div>;
  return <GlideScroll className={className}>{children}</GlideScroll>;
}

function GlideScroll({ className, children }: { className: string; children: ReactNode }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    const thumb = thumbRef.current;
    if (!outer || !inner || !thumb) return;

    let x = 0;
    let y = 0;
    let maxX = 0;
    let maxY = 0;
    let trackH = 0;
    let thumbH = 0;

    const measure = () => {
      const cs = getComputedStyle(outer);
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
      maxY = Math.max(0, Math.ceil(inner.scrollHeight + padY - outer.clientHeight));
      maxX = Math.max(0, Math.ceil(inner.scrollWidth + padX - outer.clientWidth));
      trackH = outer.clientHeight - 4;
      const contentH = outer.clientHeight + maxY;
      thumbH = Math.max(MIN_THUMB, Math.round((trackH * outer.clientHeight) / contentH));
      outer.classList.toggle("has-overflow", maxY > 0);
      thumb.style.height = `${thumbH}px`;
    };

    const apply = () => {
      x = Math.min(maxX, Math.max(0, x));
      y = Math.min(maxY, Math.max(0, y));
      // Stays put while the box itself would scroll: a sticky table header counters the move.
      outer.style.setProperty("--hex-oscroll-y", `${y}px`);
      inner.style.transform = `translate3d(${-x}px, ${-y}px, 0)`;
      const top = maxY > 0 ? (y / maxY) * (trackH - thumbH) : 0;
      // The thumb lives in the box, which does not move, so place it in box coordinates.
      thumb.style.transform = `translate3d(0, ${2 + top}px, 0)`;
      // Tooltips close on scroll; this box never fires one by itself.
      outer.dispatchEvent(new Event("scroll"));
    };

    const scrollable = (el: HTMLElement, dy: number, dx: number) => {
      const cs = getComputedStyle(el);
      if (dy && /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight) {
        return dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight;
      }
      if (dx && /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth) {
        return dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth;
      }
      return false;
    };

    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || e.ctrlKey) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? outer.clientHeight : 1;
      let dy = e.deltaY * unit;
      let dx = e.deltaX * unit;
      if (e.shiftKey && !dx) [dx, dy] = [dy, 0];
      // A natively scrolling box inside (a dropdown) keeps its own wheel.
      for (let n = e.target as HTMLElement | null; n && n !== inner; n = n.parentElement) {
        if (scrollable(n, dy, dx)) return;
      }
      if (!maxY && !maxX) return;
      e.preventDefault();
      x += dx;
      y += dy;
      apply();
    };

    // Focus moves and scrollIntoView can still scroll the clipped box natively: fold that
    // into the transform so the two never add up.
    const onNativeScroll = () => {
      if (!outer.scrollTop && !outer.scrollLeft) return;
      y += outer.scrollTop;
      x += outer.scrollLeft;
      outer.scrollTop = 0;
      outer.scrollLeft = 0;
      apply();
    };

    let drag: { id: number; startY: number; startPos: number } | null = null;
    const onThumbDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      drag = { id: e.pointerId, startY: e.clientY, startPos: y };
      thumb.setPointerCapture(e.pointerId);
      outer.classList.add("is-thumb-drag");
    };
    const onThumbMove = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      const free = trackH - thumbH;
      y = drag.startPos + (free > 0 ? ((e.clientY - drag.startY) * maxY) / free : 0);
      apply();
    };
    const onThumbUp = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      outer.classList.remove("is-thumb-drag");
    };

    controllers.set(outer, {
      scrollToElement: (el, block) => {
        const pad = parseFloat(getComputedStyle(outer).paddingTop);
        // Both rects carry the same transform, so their difference is the layout offset.
        const top = el.getBoundingClientRect().top - inner.getBoundingClientRect().top;
        const h = el.getBoundingClientRect().height;
        if (block === "start") y = top;
        else if (top - y < 0) y = top;
        else if (top + h + pad * 2 - y > outer.clientHeight) y = top + h + pad * 2 - outer.clientHeight;
        apply();
      },
    });

    const ro = new ResizeObserver(() => {
      measure();
      apply();
    });
    ro.observe(outer);
    ro.observe(inner);
    measure();
    apply();

    outer.addEventListener("wheel", onWheel, { passive: false });
    outer.addEventListener("scroll", onNativeScroll);
    thumb.addEventListener("pointerdown", onThumbDown);
    thumb.addEventListener("pointermove", onThumbMove);
    thumb.addEventListener("pointerup", onThumbUp);
    thumb.addEventListener("pointercancel", onThumbUp);
    return () => {
      ro.disconnect();
      controllers.delete(outer);
      outer.removeEventListener("wheel", onWheel);
      outer.removeEventListener("scroll", onNativeScroll);
      thumb.removeEventListener("pointerdown", onThumbDown);
      thumb.removeEventListener("pointermove", onThumbMove);
      thumb.removeEventListener("pointerup", onThumbUp);
      thumb.removeEventListener("pointercancel", onThumbUp);
    };
  }, []);

  return (
    <div ref={outerRef} className={`${className} hex-oscroll`} style={{ ["--hex-oscroll-ms" as string]: `${GLIDE_MS}ms` }}>
      <div ref={innerRef} className="hex-oscroll-inner">
        {children}
      </div>
      <div ref={thumbRef} className="hex-oscroll-thumb" aria-hidden="true" />
    </div>
  );
}
