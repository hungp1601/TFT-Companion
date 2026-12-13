import { useEffect, useState } from "react";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { cleanToken, type DDragonAssets } from "../components/meta-comps/metaCompsUtils";

export function useShopMatches(units: string[], assets: DDragonAssets | null) {
  const [matches, setMatches] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const names = units.map((id) => ({
      id,
      name: normalizeViSearch(assets?.champions[id]?.name ?? cleanToken(id)).replace(/ /g, ""),
    }));
    const clear = () => setMatches((last) => last.length ? [] : last);
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) => listen<string[]>("shop-visible", ({ payload }) => {
        if (!alive) return;
        window.clearTimeout(timer);
        const hits = names.filter(({ name }) => payload.includes(name)).map(({ id }) => id);
        setMatches((last) => last.length === hits.length && last.every((id, i) => id === hits[i]) ? last : hits);
        // A hidden window or ended game stops OCR ticks entirely.
        if (hits.length) timer = window.setTimeout(clear, 1800);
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
