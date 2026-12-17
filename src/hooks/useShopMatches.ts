import { useEffect, useState } from "react";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { cleanToken, type DDragonAssets } from "../components/meta-comps/metaCompsUtils";

/** A champion name read off a shop card: its OCR box, 0..1 of the game window, top-left origin. */
interface ShopSlot {
  token: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShopMatch {
  id: string;
  x: number;
  y: number;
}

export interface ShopMatches {
  ids: string[];
  slots: ShopMatch[];
}

const none: ShopMatches = { ids: [], slots: [] };

// The tracker reads the shop every 250ms while marks are shown. Without a read for this long the
// game is hidden or the match ended (no more ticks): drop the marks rather than leave them on
// cards that may have changed.
const STALE_MS = 1200;

// Vision sometimes swaps one letter for a lookalike ("kayп" with a Cyrillic п): allow one edit on
// names long enough that a single edit cannot turn one champion into another.
function closeEnough(token: string, name: string) {
  if (token === name) return true;
  if (name.length < 4 || Math.abs(token.length - name.length) > 1) return false;
  let prev = Array.from({ length: name.length + 1 }, (_, j) => j);
  for (let i = 1; i <= token.length; i++) {
    const cur = [i];
    for (let j = 1; j <= name.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (token[i - 1] === name[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[name.length] <= 1;
}

function same(a: ShopMatches, b: ShopMatches) {
  return a.slots.length === b.slots.length &&
    a.slots.every((s, i) => s.id === b.slots[i].id && s.x === b.slots[i].x && s.y === b.slots[i].y);
}

export function useShopMatches(units: string[], assets: DDragonAssets | null) {
  const [matches, setMatches] = useState<ShopMatches>(none);
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const names = units.map((id) => ({
      id,
      name: normalizeViSearch(assets?.champions[id]?.name ?? cleanToken(id)).replace(/ /g, ""),
    }));
    const clear = () => setMatches((last) => last.slots.length ? none : last);
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) => listen<ShopSlot[]>("shop-visible", ({ payload }) => {
        if (!alive) return;
        window.clearTimeout(timer);
        const slots: ShopMatch[] = [];
        for (const slot of payload ?? []) {
          const unit = names.find(({ name }) => name === slot.token) ??
            names.find(({ name }) => closeEnough(slot.token, name));
          if (unit) slots.push({ id: unit.id, x: slot.x, y: slot.y });
        }
        const ids = [...new Set(slots.map((s) => s.id))];
        const next = slots.length ? { ids, slots } : none;
        setMatches((last) => same(last, next) ? last : next);
        if (slots.length) timer = window.setTimeout(clear, STALE_MS);
      }))
      .catch(() => undefined);
    clear();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      void listener.then((stop) => stop?.());
    };
  }, [units, assets]);
  return matches;
}
