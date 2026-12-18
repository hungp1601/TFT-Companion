import { useEffect, useRef, useState } from "react";
import { useShopMatches } from "../../hooks/useShopMatches";
import { tauriInvoke } from "../app/appUtils";
import type { DDragonAssets, MetaComp } from "./metaCompsUtils";
import { fitHudModel, shopCardBox, shopSlotIndex, type HudModel } from "./shopSlots";

function useWindowSize() {
  const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** The diamond of the HexForge icon, without its tile. */
function EmblemGem() {
  return (
    <svg className="hex-shop-mark-gem" viewBox="0 0 20 28" aria-hidden="true">
      <path d="M10 1 2 9.5l8 2.5Z" fill="var(--brand-gem-light)" />
      <path d="m10 1 8 8.5-8 2.5Z" fill="var(--brand-gem-mid)" />
      <path d="M2 9.5 10 12v15Z" fill="var(--brand-gem-mid)" />
      <path d="m18 9.5-8 2.5v15Z" fill="var(--brand-gem-deep)" />
      <path d="M10 1 18 9.5 10 27 2 9.5Z" fill="none" stroke="var(--brand-gem-edge)" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Marks the shop cards that hold a champion of the pinned comp. The overlay window covers the
 * game window. OCR boxes drift by a few pixels from read to read, so each name is snapped to its
 * card slot and the mark is drawn over the slot's computed box (see `shopSlots`), which also
 * keeps it right on other window sizes. Click-through, no animation, so marks keep up with rolls.
 */
export function ShopMarkers({ comp, assets }: { comp: MetaComp; assets: DDragonAssets | null }) {
  const { slots } = useShopMatches(comp.units, assets);
  const { width, height } = useWindowSize();
  const model = useRef<HudModel>("height");

  // Read the shop at a fast cadence while marks are wanted.
  useEffect(() => {
    tauriInvoke("set_shop_watch", { enabled: true }).catch(() => {});
    return () => { tauriInvoke("set_shop_watch", { enabled: false }).catch(() => {}); };
  }, []);

  if (slots.length) model.current = fitHudModel(slots.map((s) => s.x), width, height, model.current);
  const marked = new Set<number>();
  const placed = slots.map((slot) => {
    const index = shopSlotIndex(slot.x, width, height, model.current);
    if (index !== null) marked.add(index);
    return `${slot.id}@${slot.x.toFixed(3)}→${index ?? "none"}`;
  });
  const summary = `[${placed.join(", ")}] ${width}x${height} ${model.current}`;
  useEffect(() => {
    tauriInvoke("log_shop_marks", { marks: summary }).catch(() => {});
  }, [summary]);

  if (!marked.size) return null;
  return (
    <div className="hex-shop-markers" aria-hidden="true">
      {[...marked].map((index) => {
        const box = shopCardBox(index, width, height, model.current);
        return (
          <div key={index} className="hex-shop-mark"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height, "--card-h": `${box.height}px` } as React.CSSProperties}>
            <EmblemGem />
          </div>
        );
      })}
    </div>
  );
}
