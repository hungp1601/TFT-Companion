import { useEffect, useMemo, useState } from "react";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { IconClose, IconReset } from "./icons";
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
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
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
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  };

  useEffect(() => {
    let alive = true;
    const safeLoadComps = async () => {
      try {
        const data = await invokeCmd<MetaComp[]>("get_meta_comps", { limit: compact ? 8 : 100 });
        if (!alive) return;
        setComps(data ?? []);
        setLoadState("ready");
      } catch {
        if (alive) setLoadState("error");
      }
    };
    void safeLoadComps();
    loadDDragonAssets().then((a) => { if (alive) setAssets(a); }).catch(() => {});

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<SyncMetaResult>("meta-data-synced", (e) => {
          if (!alive) return;
          setStatus({
            text: t("meta.autoSynced")
              .replace("{comps}", String(e.payload.comps_synced))
              .replace("{set}", e.payload.tft_set),
          });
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
    setStatus(null);
    try {
      const res = await invokeCmd<SyncMetaResult>("sync_meta_data");
      setStatus({
        text: t("meta.synced")
          .replace("{comps}", String(res.comps_synced))
          .replace("{augments}", String(res.augments_synced))
          .replace("{set}", res.tft_set),
      });
      await loadComps();
    } catch (e) {
      setStatus({ text: t("meta.syncFailed").replace("{err}", String(e)), error: true });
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
          {status && !overlayMode && (
            <div
              className={`hex-meta-status ${status.error ? "hex-meta-status-error" : ""}`}
              role={status.error ? "alert" : "status"}
            >
              {status.text}
            </div>
          )}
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
              aria-label={t("action.close")}
              title={t("action.close")}
            >
              <IconClose />
            </button>
          )}
        </div>
      </div>

      {(!compact || overlayMode) && comps.length > 0 && (
        <div className="hex-comps-filter-bar">
          <div className="hex-filter-group" role="group" aria-label={t("comps.tierFilterLabel")}>
            {(["ALL", "S", "A", "B", "C"] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                className={`hex-filter-pill ${tierFilter === tier ? "active" : ""}`}
                aria-pressed={tierFilter === tier}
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
            aria-label={t("comps.playstyleLabel")}
          >
            <option value="ALL">{t("comps.playstyleAll")}</option>
            <option value="FAST8">Fast 8</option>
            <option value="FAST9">Fast 9</option>
            <option value="REROLL">{t("comps.playstyleReroll")}</option>
            <option value="STANDARD">Standard</option>
          </select>

          <button
            type="button"
            className={`hex-filter-pill ${hideSituational ? "active" : ""}`}
            aria-pressed={hideSituational}
            onClick={() => setHideSituational((v) => !v)}
          >
            {t("comps.hideSituational")}
          </button>

          <select
            className="hex-filter-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label={t("comps.sortLabel")}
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
              <IconReset size={12} /> {t("comps.resetFilters")}
            </button>
          )}
        </div>
      )}

      {comps.length === 0 ? (
        <div className="hex-meta-empty" role="status">
          {loadState === "loading"
            ? t("meta.loading")
            : loadState === "error"
              ? t("comps.loadFailed").replace("{action}", t("action.syncMeta"))
              : t("comps.empty")}
        </div>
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
              overlay={overlayMode}
              expanded={expandedId === comp.cluster_id}
              onToggleExpand={(c) =>
                setExpandedId((cur) => (cur === c.cluster_id ? null : c.cluster_id))
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}
