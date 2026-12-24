import { useEffect, useMemo, useState } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { BASE_PLATFORM } from "../../config/platforms";
import type { FlexMetaComp } from "../../utils/team-builder/flexTypes";
import { rerollPlan } from "../../utils/team-builder/reroll";
import { invokeCmd, type MetaComp } from "../meta-comps/metaCompsUtils";
import { useStarsHit } from "./StarsHitToggle";
import { useMetaSource } from "../meta-comps/metaSource";

interface SourceRows {
  /** Source the rows were ranked by, so they are never read as another one's. */
  source: string;
  rows: MetaComp[];
}

/** Cached meta comps. `null` while loading; empty in the browser, which has no app cache. */
function useMetaCompRows(source: string): SourceRows | null {
  const [loaded, setLoaded] = useState<SourceRows | null>(null);

  useEffect(() => {
    let alive = true;
    let empty = true;
    let request = 0;
    const load = async () => {
      const id = ++request;
      const rows = await invokeCmd<MetaComp[]>("get_meta_comps", { limit: 100 }).catch(() => []);
      if (!alive || id !== request) return;
      empty = !rows?.length;
      setLoaded({ source, rows: rows ?? [] });
    };
    void load();
    // Periodic syncs must not re-solve a board the player is reading; only the first one matters.
    const stop = import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("meta-data-synced", () => {
          if (empty) void load();
        })
      )
      .catch(() => null);
    return () => {
      alive = false;
      void stop.then((fn) => fn?.());
    };
  }, [source]);

  return loaded;
}

/**
 * The builder dataset with the meta comps boards are scored against: the picked platform's
 * ranking (comps it does not rank are left out), or MetaTFT's where that platform is not used
 * for team building.
 */
export function useScoredDataset(base: TeamBuilderDataset | null) {
  const { selected, platforms } = useMetaSource();
  const loaded = useMetaCompRows(selected);
  const starsHit = useStarsHit();
  const source = loaded?.source ?? selected;
  const usePicked = platforms.find((p) => p.id === source)?.teamBuilder ?? false;
  const metaComps = useMemo<FlexMetaComp[] | null>(
    () =>
      loaded &&
      base &&
      loaded.rows.flatMap(({ cluster_id, name, units, avg_placement, rank_avg, levelling, builds }) => {
        const rank = usePicked && rank_avg !== undefined ? rank_avg : avg_placement;
        if (rank === null) return [];
        const reroll = rerollPlan({ levelling, builds }, (id) => base.championById[id]?.cost);
        return [{ cluster_id, name, units, avg_placement: rank, reroll: reroll && { ...reroll, hit: starsHit } }];
      }),
    [loaded, base, usePicked, starsHit]
  );
  const dataset = useMemo(() => base && { ...base, metaComps: metaComps ?? [] }, [base, metaComps]);
  return { dataset, metaComps, metaSource: `${usePicked ? source : BASE_PLATFORM}${starsHit ? "+stars" : ""}` };
}
