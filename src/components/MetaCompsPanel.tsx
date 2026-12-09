import { useEffect, useMemo, useState } from "react";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { MetaCompRow } from "./meta-comps/MetaCompRow";
import {
  buildTeamPlannerCode,
  copyTextToClipboard,
  getCompTier,
  invokeCmd,
  loadDDragonAssets,
  type DDragonAssets,
  type MetaComp,
  type SyncMetaResult,
} from "./meta-comps/metaCompsUtils";

export {
  copyTextToClipboard,
  hexAssetUrl,
  loadDDragonAssets,
  toCachedCdnUrl,
  type ChampionLookupMeta,
  type DDragonAsset,
  type DDragonAssets,
  type TraitEffectTier,
  type TraitLookupMeta,
} from "./meta-comps/metaCompsUtils";

let savedOverlayCompsFilter = "";

export function MetaCompsPanel({
  compact = false,
  overlayMode = false,
  onClose,
}: {
  compact?: boolean;
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { t } = useI18n();
  const [comps, setComps] = useState<MetaComp[]>([]);
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [filter, setFilter] = useState(() => (overlayMode ? savedOverlayCompsFilter : ""));
  const [tierFilter, setTierFilter] = useState<"ALL" | "S" | "A" | "B" | "C">("ALL");
  const [playstyleFilter, setPlaystyleFilter] = useState<
    "ALL" | "FAST8" | "FAST9" | "REROLL" | "STANDARD"
  >("ALL");
  const [hideSituational, setHideSituational] = useState(true);
  const [sortBy, setSortBy] = useState<"avg" | "games">("avg");
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const handleCopyCode = async (comp: MetaComp) => {
    const code = buildTeamPlannerCode(comp.units, comp.tft_set, assets?.plannerCodes ?? {});
    if (!code) return;
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopiedId(comp.cluster_id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === comp.cluster_id ? null : cur));
    }, 1500);
  };

  const loadComps = async () => {
    try {
      const data = await invokeCmd<MetaComp[]>("get_meta_comps", { limit: compact ? 8 : 100 });
      setComps(data ?? []);
    } catch {
      // Not in Tauri or empty
    }
  };

  useEffect(() => {
    let alive = true;
    const safeLoadComps = async () => {
      try {
        const data = await invokeCmd<MetaComp[]>("get_meta_comps", { limit: compact ? 8 : 100 });
        if (alive) setComps(data ?? []);
      } catch {
        // Not in Tauri or empty
      }
    };
    void safeLoadComps();
    loadDDragonAssets().then((a) => { if (alive) setAssets(a); }).catch(() => {});

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<SyncMetaResult>("meta-data-synced", (e) => {
          if (!alive) return;
          setStatusMsg(`Auto-synced ${e.payload.comps_synced} comps (${e.payload.tft_set})`);
          void safeLoadComps();
        })
      )
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [compact]);

  const handleSync = async () => {
    setSyncing(true);
    setStatusMsg(null);
    try {
      const res = await invokeCmd<SyncMetaResult>("sync_meta_data");
      setStatusMsg(
        `Synced ${res.comps_synced} comps (${res.tft_set}) • ${res.augments_synced} augments`
      );
      await loadComps();
    } catch (e) {
      setStatusMsg(`Sync failed: ${e}`);
    } finally {
      setSyncing(false);
    }
  };

  const indexedComps = useMemo(() => {
    return comps.map((c) => {
      const isSituational =
        /heroaugment|situational/i.test(c.name) ||
        c.units.some((u) => /heroaugment/i.test(u)) ||
        c.traits.some((tr) => /heroaugment/i.test(tr));
      const parts = [normalizeViSearch(c.name), normalizeViSearch(c.levelling)];
      for (const rawT of c.traits) {
        const baseId = rawT.lastIndexOf("_") > 0 ? rawT.slice(0, rawT.lastIndexOf("_")) : rawT;
        parts.push(normalizeViSearch(baseId));
        const tName = assets?.traits[baseId]?.name;
        if (tName) parts.push(normalizeViSearch(tName));
      }
      for (const u of c.units) {
        parts.push(normalizeViSearch(u));
        const uName = assets?.champions[u]?.name;
        if (uName) parts.push(normalizeViSearch(uName));
      }
      return {
        comp: c,
        isSituational,
        tierLetter: getCompTier(c.avg_placement).letter,
        lvlLower: c.levelling.toLowerCase(),
        searchText: parts.join(" "),
      };
    });
  }, [comps, assets]);

  const visibleComps = useMemo(() => {
    const q = normalizeViSearch(filter);
    const filtered: MetaComp[] = [];
    for (const row of indexedComps) {
      if (hideSituational && row.isSituational) continue;
      if (tierFilter !== "ALL" && row.tierLetter !== tierFilter) continue;
      if (playstyleFilter !== "ALL") {
        if (playstyleFilter === "FAST8" && !row.lvlLower.includes("fast 8")) continue;
        if (playstyleFilter === "FAST9" && !row.lvlLower.includes("fast 9")) continue;
        if (playstyleFilter === "REROLL" && !/lvl\s*[567]/i.test(row.lvlLower)) continue;
        if (playstyleFilter === "STANDARD" && !row.lvlLower.includes("standard")) continue;
      }
      if (q && !row.searchText.includes(q)) continue;
      filtered.push(row.comp);
    }

    if (sortBy === "games") {
      return filtered.sort((a, b) => b.pick_count - a.pick_count);
    }
    return filtered.sort((a, b) => a.avg_placement - b.avg_placement);
  }, [indexedComps, filter, tierFilter, playstyleFilter, hideSituational, sortBy]);

  return (
    <section
      className={
        overlayMode
          ? "hex-comps-overlay-drawer hex-hud-interactive"
          : `hex-meta-card ${compact ? "hex-meta-compact" : ""}`
      }
      style={overlayMode ? { left: drag.pos.x, top: drag.pos.y } : undefined}
    >
      <div
        className={`hex-meta-header ${overlayMode ? "hex-drag-handle" : ""} ${
          drag.dragging ? "hex-dragging" : ""
        }`}
        onPointerDown={drag.onPointerDown}
      >
        <div>
          <h3 className="hex-meta-title">
            {t("comps.title")} {assets ? `(Patch ${assets.version})` : ""}
          </h3>
          {statusMsg && !overlayMode && <div className="hex-meta-status">{statusMsg}</div>}
        </div>
        <div className="hex-meta-actions">
          {(!compact || overlayMode) && (
            <input
              type="text"
              aria-label={t("comps.searchPlaceholder")}
              className="hex-meta-filter"
              placeholder={t("comps.searchPlaceholder")}
              value={filter}
              onChange={(e) => {
                const v = e.target.value;
                setFilter(v);
                if (overlayMode) savedOverlayCompsFilter = v;
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
              }}
              autoFocus={overlayMode}
            />
          )}
          <button type="button" className="hex-small-btn" onClick={handleSync} disabled={syncing}>
            {syncing ? t("action.syncing") : t("action.syncMeta")}
          </button>
          {overlayMode && onClose && (
            <button
              type="button"
              className="hex-augment-close"
              onClick={onClose}
              aria-label="Close Comps Overlay"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {(!compact || overlayMode) && comps.length > 0 && (
        <div className="hex-comps-filter-bar">
          <div className="hex-filter-group">
            {(["ALL", "S", "A", "B", "C"] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                className={`hex-filter-pill ${tierFilter === tier ? "active" : ""}`}
                onClick={() => setTierFilter(tier)}
              >
                {tier === "ALL" ? t("comps.filterAll") : tier}
              </button>
            ))}
          </div>

          <select
            className="hex-filter-select"
            value={playstyleFilter}
            onChange={(e) => setPlaystyleFilter(e.target.value as typeof playstyleFilter)}
            aria-label="Playstyle filter"
          >
            <option value="ALL">{t("comps.filterAll")}</option>
            <option value="FAST8">Fast 8</option>
            <option value="FAST9">Fast 9</option>
            <option value="REROLL">{t("comps.playstyleReroll")}</option>
            <option value="STANDARD">Standard</option>
          </select>

          <button
            type="button"
            className={`hex-filter-pill ${hideSituational ? "active" : ""}`}
            onClick={() => setHideSituational((v) => !v)}
          >
            {t("comps.hideSituational")}
          </button>

          <select
            className="hex-filter-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label="Sort comps"
          >
            <option value="avg">{t("comps.sortAvg")}</option>
            <option value="games">{t("comps.sortGames")}</option>
          </select>

          {(filter ||
            tierFilter !== "ALL" ||
            playstyleFilter !== "ALL" ||
            !hideSituational ||
            sortBy !== "avg") && (
            <button
              type="button"
              className="hex-filter-pill"
              onClick={() => {
                setFilter("");
                if (overlayMode) savedOverlayCompsFilter = "";
                setTierFilter("ALL");
                setPlaystyleFilter("ALL");
                setHideSituational(true);
                setSortBy("avg");
              }}
            >
              ↺ {t("comps.resetFilters")}
            </button>
          )}
        </div>
      )}

      {comps.length === 0 ? (
        <div className="hex-meta-empty">{t("comps.empty")}</div>
      ) : visibleComps.length === 0 ? (
        <div className="hex-meta-empty">{t("comps.noMatches")}</div>
      ) : (
        <div className="hex-meta-list">
          {visibleComps.map((comp) => (
            <MetaCompRow
              key={comp.cluster_id}
              comp={comp}
              assets={assets}
              compact={compact}
              copied={copiedId === comp.cluster_id}
              onCopyCode={handleCopyCode}
            />
          ))}
        </div>
      )}
    </section>
  );
}
