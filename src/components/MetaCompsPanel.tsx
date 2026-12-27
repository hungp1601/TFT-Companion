import { useMemo, useState } from "react";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { IconReset } from "./icons";
import { MetaMessage, MetaPanelHeader } from "./meta-comps/MetaPanelHeader";
import { useMetaRows } from "./meta-comps/useMetaRows";
import { IconSelect } from "./IconSelect";
import { IconActivity, IconGrid, IconLevelUp, IconRankings, IconRefresh, IconUsers } from "./icons";
import { usePersistentState } from "../hooks/usePersistentState";
import { MetaSampleFilter } from "./meta-comps/MetaSampleFilter";
import { useMetaSample } from "./meta-comps/metaSample";
import { useOnSourceSwitch, usePlatformFilters } from "./meta-comps/metaSource";
import { compKey, setPinnedComp, usePinnedCompKey } from "./meta-comps/compPin";
import { compRankValue, rankedCompTier } from "./meta-comps/compTier";
import { MetaCompRow } from "./meta-comps/MetaCompRow";
import {
  buildTeamPlannerCode,
  compName,
  copyTextToClipboard,
  useDDragonAssets,
  useMetaGamePatch,
  type MetaComp,
} from "./meta-comps/metaCompsUtils";
import { OverlayScroll } from "./OverlayScroll";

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
  const { t, tx } = useI18n();
  const { rows: comps, loadState, syncing, refresh, status } = useMetaRows("comps", compact ? 8 : 100);
  const { syncing: sampleSyncing } = useMetaSample();
  const allowed = usePlatformFilters("comps");
  const assets = useDDragonAssets();
  const gamePatch = useMetaGamePatch();
  const pinnedKey = usePinnedCompKey();
  const [filter, setFilter] = useState(() => (overlayMode ? savedOverlayCompsFilter : ""));
  // Rankings-page filters are remembered across restarts; overlay/compact lists keep their defaults.
  const saveKey = (name: string) => (overlayMode || compact ? null : `rankings.comps.${name}`);
  const [savedTier, setTierFilter] = usePersistentState<"ALL" | "S" | "A" | "B" | "C">(
    saveKey("tier"), "ALL", (v) => (["ALL", "S", "A", "B", "C"] as unknown[]).includes(v)
  );
  const [savedPlaystyle, setPlaystyleFilter] = usePersistentState<
    "ALL" | "FAST8" | "FAST9" | "REROLL" | "STANDARD"
  >(saveKey("playstyle"), "ALL", (v) => (["ALL", "FAST8", "FAST9", "REROLL", "STANDARD"] as unknown[]).includes(v));
  const [savedHide, setHideSituational] = usePersistentState(
    saveKey("hideSituational"), true, (v) => typeof v === "boolean"
  );
  const [savedSort, setSortBy] = usePersistentState<"avg" | "games">(saveKey("sort"), "avg", (v) => (["avg", "games"] as unknown[]).includes(v));
  // A filter the platform does not offer must not apply either.
  const tierFilter = allowed.tier ? savedTier : "ALL";
  const playstyleFilter = allowed.playstyle ? savedPlaystyle : "ALL";
  const hideSituational = Boolean(allowed.situational) && savedHide;
  const sortBy = allowed.sort ? savedSort : "avg";
  // A tier means something else on the other platform.
  useOnSourceSwitch(() => setTierFilter("ALL"));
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

  const updateSearch = (value: string) => {
    setFilter(value);
    if (overlayMode) savedOverlayCompsFilter = value;
  };

  const resetFilters = () => {
    updateSearch("");
    setTierFilter("ALL");
    setPlaystyleFilter("ALL");
    setHideSituational(true);
    setSortBy("avg");
  };

  const indexedComps = useMemo(() => {
    return comps.map((c) => {
      const isSituational =
        /heroaugment|situational/i.test(c.name) ||
        c.units.some((u) => /heroaugment/i.test(u)) ||
        c.traits.some((tr) => /heroaugment/i.test(tr));
      const displayName = compName(c, assets);
      const levelling = c.levelling
        .replace(/^lvl (\d+)$/i, (_, n) => t("comps.detail.lvlShort", { n }))
        .replace(/^standard$/i, tx("Tiêu chuẩn", "Standard", "표준"));
      const parts = [displayName, c.name, c.levelling, levelling].map(normalizeViSearch);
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
        comp: { ...c, levelling },
        key: compKey(c),
        displayName,
        isSituational,
        tierLetter: rankedCompTier(c).letter,
        lvlLower: c.levelling.toLowerCase(),
        searchText: parts.join(" "),
      };
    });
  }, [comps, assets, t, tx]);

  const visibleComps = useMemo(() => {
    const q = normalizeViSearch(filter);
    const tokens = q ? q.split(" ") : [];
    const filtered = [];
    for (const row of indexedComps) {
      if (hideSituational && row.isSituational && row.key !== pinnedKey) continue;
      if (tierFilter !== "ALL" && row.tierLetter !== tierFilter) continue;
      if (playstyleFilter !== "ALL") {
        if (playstyleFilter === "FAST8" && !row.lvlLower.includes("fast 8")) continue;
        if (playstyleFilter === "FAST9" && !row.lvlLower.includes("fast 9")) continue;
        if (playstyleFilter === "REROLL" && !/lvl\s*[567]/i.test(row.lvlLower)) continue;
        if (playstyleFilter === "STANDARD" && !row.lvlLower.includes("standard")) continue;
      }
      if (tokens.length > 0 && !tokens.every((tok) => row.searchText.includes(tok))) continue;
      filtered.push(row);
    }

    return filtered.sort((a, b) => {
      if (a.key !== b.key) {
        if (a.key === pinnedKey) return -1;
        if (b.key === pinnedKey) return 1;
      }
      if (sortBy === "games") return b.comp.pick_count - a.comp.pick_count;
      const rankA = compRankValue(a.comp);
      const rankB = compRankValue(b.comp);
      return rankA === rankB ? a.comp.avg_placement - b.comp.avg_placement : rankA - rankB;
    });
  }, [indexedComps, filter, tierFilter, playstyleFilter, hideSituational, sortBy, pinnedKey]);

  return (
    <section
      className={
        overlayMode
          ? "hex-comps-overlay-drawer hex-hud-interactive"
          : `hex-meta-card ${compact ? "hex-meta-compact" : ""}`
      }
      ref={overlayMode ? drag.ref : undefined}
      style={overlayMode ? { left: drag.pos.x, top: drag.pos.y } : undefined}
    >
      <MetaPanelHeader
        section="comps"
        version={gamePatch}
        search={filter}
        onSearch={updateSearch}
        onRefresh={refresh}
        syncing={syncing || sampleSyncing}
        status={status}
        preview={loadState === "preview" && !overlayMode}
        overlay={overlayMode ? { drag, onClose } : undefined}
        compact={compact}
      />

      {(!compact || overlayMode) && comps.length > 0 && (
        <div className="hex-comps-filter-bar">
          {allowed.tier && (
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
          )}

          {allowed.playstyle && (
            <IconSelect
              value={playstyleFilter}
              onChange={setPlaystyleFilter}
              ariaLabel={t("comps.playstyleLabel")}
              options={[
                { value: "ALL", label: t("comps.playstyleAll"), icon: <IconGrid size={14} /> },
                { value: "FAST8", label: "Fast 8", icon: <IconLevelUp size={14} /> },
                { value: "FAST9", label: "Fast 9", icon: <IconLevelUp size={14} /> },
                { value: "REROLL", label: t("comps.playstyleReroll"), icon: <IconRefresh size={14} /> },
                { value: "STANDARD", label: tx("Tiêu chuẩn", "Standard", "표준"), icon: <IconActivity size={14} /> },
              ]}
            />
          )}

          {allowed.situational && (
            <button
              type="button"
              title={t("comps.hideSituational")}
              className={`hex-filter-pill ${hideSituational ? "active" : ""}`}
              aria-pressed={hideSituational}
              onClick={() => setHideSituational((v) => !v)}
            >
              {t("comps.hideSituational")}
            </button>
          )}

          {allowed.sort && (
            <IconSelect
              value={sortBy}
              onChange={setSortBy}
              ariaLabel={t("comps.sortLabel")}
              options={[
                { value: "avg", label: t("comps.sortAvg"), icon: <IconRankings size={14} /> },
                { value: "games", label: t("comps.sortGames"), icon: <IconUsers size={14} /> },
              ]}
            />
          )}

          {!overlayMode && <MetaSampleFilter section="comps" />}

          {(visibleComps.length > 0 || overlayMode) && (filter ||
            tierFilter !== "ALL" ||
            playstyleFilter !== "ALL" ||
            (allowed.situational && !hideSituational) ||
            sortBy !== "avg") && (
            <button
              type="button"
              className="hex-filter-pill hex-filter-reset"
              title={t("comps.resetFilters")}
              aria-label={t("comps.resetFilters")}
              onClick={resetFilters}
            >
              <IconReset size={14} /> <span>{t("comps.resetFilters")}</span>
            </button>
          )}
        </div>
      )}

      {comps.length === 0 || visibleComps.length === 0 ? (
        <MetaMessage
          state={loadState}
          error={t("comps.loadFailed", { action: t("action.syncMeta") })}
          empty={t(comps.length ? "comps.noMatches" : "comps.empty")}
          onReset={comps.length ? resetFilters : undefined}
          overlay={overlayMode}
        />
      ) : (
        <OverlayScroll className="hex-meta-list">
          {visibleComps.map(({ comp, displayName, key }) => (
            <MetaCompRow
              key={key}
              pinned={key === pinnedKey}
              onPin={() => {
                if (key === pinnedKey) {
                  setPinnedComp(null);
                } else {
                  setPinnedComp(comp);
                  if (overlayMode) onClose?.();
                }
              }}
              comp={comp}
              displayName={displayName}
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
        </OverlayScroll>
      )}
    </section>
  );
}
