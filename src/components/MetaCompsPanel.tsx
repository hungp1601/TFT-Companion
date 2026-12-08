import { useEffect, useMemo, useState } from "react";
import { GameTooltip } from "./GameTooltip";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";

interface MetaCompBuild {
  unit: string;
  items: string[];
  avg: number;
}

interface MetaComp {
  cluster_id: string;
  name: string;
  tft_set: string;
  units: string[];
  traits: string[];
  builds: MetaCompBuild[];
  avg_placement: number;
  pick_count: number;
  levelling: string;
}

interface SyncMetaResult {
  comps_synced: number;
  augments_synced: number;
  tft_set: string;
  errors: string[];
}

export interface DDragonAsset {
  id: string;
  name: string;
  description?: string;
  tier?: number;
  image?: { full?: string };
}

export interface ChampionLookupMeta {
  traits: string[];
  role: string;
  cost: number;
}

export interface TraitEffectTier {
  minUnits: number;
  style: number;
}

export interface TraitLookupMeta {
  name: string;
  effects: TraitEffectTier[];
}

export interface DDragonAssets {
  version: string;
  champions: Record<string, DDragonAsset>;
  items: Record<string, DDragonAsset>;
  traits: Record<string, DDragonAsset>;
  plannerCodes: Record<string, string>;
  championMeta: Record<string, ChampionLookupMeta>;
  traitMeta: Record<string, TraitLookupMeta>;
  itemDescs: Record<string, string>;
  augmentDescs: Record<string, string>;
}

const COST_COLORS: Record<number, string> = {
  1: "#6b7280",
  2: "#22c55e",
  3: "#3b82f6",
  4: "#a855f7",
  5: "#eab308",
  6: "#f97316",
};

function getCompTier(avg: number): { letter: string; color: string } {
  if (avg <= 4.18) return { letter: "S", color: "#f06565" };
  if (avg <= 4.38) return { letter: "A", color: "#f2a65a" };
  if (avg <= 4.58) return { letter: "B", color: "#60a5fa" };
  return { letter: "C", color: "#4ade80" };
}

function cleanToken(raw: string): string {
  return raw
    .replace(/^[A-Z0-9]+_/, "")
    .replace(/^\d+_/, "")
    .replace(/\d+(_\d+)?$/, "")
    .replace(/_/g, " ")
    .trim();
}

function formatGames(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function hexAssetUrl(version: string, group: string, file: string): string {
  const path = `${version}/img/${group}/${file}`;
  try {
    if ((window as any).__TAURI_INTERNALS__) {
      return `hexasset://localhost/${path}`;
    }
  } catch {
    // Fallback to CDN
  }
  return `https://ddragon.leagueoflegends.com/cdn/${path}`;
}

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// Module-level cache so Set 19 DDragon assets are fetched only once per session
let cachedAssetsPromise: Promise<DDragonAssets> | null = null;

function cleanRole(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/^DA_Role_/, "")
    .replace(/^DA_/, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

function stripTags(raw?: string): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loadDDragonAssetsInternal(): Promise<DDragonAssets> {
  if (cachedAssetsPromise) return cachedAssetsPromise;
  cachedAssetsPromise = (async () => {
    let version = "16.23.1";
    try {
      const vers: string[] = await fetch("https://ddragon.leagueoflegends.com/api/versions.json").then(
        (r) => r.json()
      );
      if (vers?.[0]) version = vers[0];
    } catch {
      // Fallback to 16.23.1
    }

    const base = `https://ddragon.leagueoflegends.com/cdn/${version}/data/vi_VN`;
    const [champRes, itemRes, traitRes, lookupRes] = await Promise.all([
      fetch(`${base}/tft-champion.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-item.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch(`${base}/tft-trait.json`).then((r) => r.json()).catch(() => ({ data: {} })),
      fetch("https://data.metatft.com/lookups/TFTSet19_latest_en_us.json")
        .then((r) => r.json())
        .catch(() => ({ units: [] })),
    ]);

    const plannerCodes: Record<string, string> = {};
    const championMeta: Record<string, ChampionLookupMeta> = {};
    for (const u of lookupRes?.units ?? []) {
      if (u?.apiName) {
        if (u?.code) {
          plannerCodes[u.apiName] = String(u.code).toLowerCase().padStart(3, "0");
        }
        championMeta[u.apiName] = {
          traits: Array.isArray(u.traits) ? u.traits : [],
          role: cleanRole(u.role),
          cost: typeof u.cost === "number" ? u.cost : 1,
        };
      }
    }

    const itemDescs: Record<string, string> = {};
    const ddItems: Record<string, DDragonAsset> = itemRes.data ?? {};
    for (const [k, v] of Object.entries(ddItems)) {
      if (v?.description) {
        itemDescs[k] = stripTags(v.description);
      }
    }
    for (const it of lookupRes?.items ?? []) {
      if (it?.apiName && !itemDescs[it.apiName] && it?.desc) {
        itemDescs[it.apiName] = stripTags(it.desc);
      }
    }

    const augmentDescs: Record<string, string> = {};
    for (const aug of lookupRes?.augments ?? []) {
      if (aug?.apiName && aug?.desc) {
        let raw = String(aug.desc);
        if (aug.effects && typeof aug.effects === "object") {
          for (const [ek, ev] of Object.entries(aug.effects)) {
            if (typeof ev === "number" || typeof ev === "string") {
              raw = raw.replace(new RegExp(`@${ek}[^@]*@`, "gi"), String(ev));
            }
          }
        }
        augmentDescs[aug.apiName] = stripTags(raw);
      }
    }

    const traitMeta: Record<string, TraitLookupMeta> = {};
    for (const tr of lookupRes?.traits ?? []) {
      if (tr?.apiName) {
        const effects: TraitEffectTier[] = Array.isArray(tr.effects)
          ? tr.effects.map((e: any) => ({
              minUnits: typeof e?.minUnits === "number" ? e.minUnits : 0,
              style: typeof e?.style === "number" ? e.style : 1,
            }))
          : [];
        traitMeta[tr.apiName] = {
          name: typeof tr.name === "string" ? tr.name : "",
          effects,
        };
      }
    }

    return {
      version,
      champions: champRes.data ?? {},
      items: ddItems,
      traits: traitRes.data ?? {},
      plannerCodes,
      championMeta,
      traitMeta,
      itemDescs,
      augmentDescs,
    };
  })();
  return cachedAssetsPromise;
}

export function loadDDragonAssets(): Promise<DDragonAssets> {
  return loadDDragonAssetsInternal();
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if ((window as any).__TAURI_INTERNALS__) {
      await invokeCmd("copy_to_clipboard", { text });
      return true;
    }
  } catch {
    // Fall through to browser clipboard APIs
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function buildTeamPlannerCode(
  units: string[],
  tftSet: string,
  plannerCodes: Record<string, string>
): string | null {
  const uniqueUnits = Array.from(new Set(units));
  const codes = uniqueUnits
    .map((u) => plannerCodes[u])
    .filter((c): c is string => Boolean(c))
    .slice(0, 10);
  if (codes.length === 0) return null;
  while (codes.length < 10) {
    codes.push("000");
  }
  const suffix = tftSet && tftSet !== "Unknown" ? tftSet : "TFTSet19";
  return `02${codes.join("")}${suffix}`;
}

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
  const [playstyleFilter, setPlaystyleFilter] = useState<"ALL" | "FAST8" | "FAST9" | "REROLL" | "STANDARD">("ALL");
  const [hideSituational, setHideSituational] = useState(true);
  const [sortBy, setSortBy] = useState<"avg" | "games">("avg");
  const [syncing, setSyncing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const handleCopyCode = async (comp: MetaComp) => {
    const code = buildTeamPlannerCode(
      comp.units,
      comp.tft_set,
      assets?.plannerCodes ?? {}
    );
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
    loadComps();
    loadDDragonAssets().then(setAssets).catch(() => {});

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<SyncMetaResult>("meta-data-synced", (e) => {
          setStatusMsg(
            `Auto-synced ${e.payload.comps_synced} comps (${e.payload.tft_set})`
          );
          loadComps();
        })
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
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

  const visibleComps = useMemo(() => {
    const q = normalizeViSearch(filter);
    const filtered = comps.filter((c) => {
      if (
        hideSituational &&
        (/heroaugment|situational/i.test(c.name) ||
          c.units.some((u) => /heroaugment/i.test(u)) ||
          c.traits.some((tr) => /heroaugment/i.test(tr)))
      ) {
        return false;
      }
      if (tierFilter !== "ALL" && getCompTier(c.avg_placement).letter !== tierFilter) {
        return false;
      }
      if (playstyleFilter !== "ALL") {
        const lvl = c.levelling.toLowerCase();
        if (playstyleFilter === "FAST8" && !lvl.includes("fast 8")) return false;
        if (playstyleFilter === "FAST9" && !lvl.includes("fast 9")) return false;
        if (playstyleFilter === "REROLL" && !/lvl\s*[567]/i.test(lvl)) return false;
        if (playstyleFilter === "STANDARD" && !lvl.includes("standard")) return false;
      }
      if (!q) return true;
      if (normalizeViSearch(c.name).includes(q)) return true;
      if (normalizeViSearch(c.levelling).includes(q)) return true;
      const traitHit = c.traits.some((rawT) => {
        const baseId = rawT.lastIndexOf("_") > 0 ? rawT.slice(0, rawT.lastIndexOf("_")) : rawT;
        const tName = normalizeViSearch(assets?.traits[baseId]?.name ?? "");
        return normalizeViSearch(baseId).includes(q) || tName.includes(q);
      });
      if (traitHit) return true;
      return c.units.some((u) => {
        const localized = normalizeViSearch(assets?.champions[u]?.name ?? "");
        return normalizeViSearch(u).includes(q) || localized.includes(q);
      });
    });

    if (sortBy === "games") {
      return [...filtered].sort((a, b) => b.pick_count - a.pick_count);
    }
    return [...filtered].sort((a, b) => a.avg_placement - b.avg_placement);
  }, [comps, filter, tierFilter, playstyleFilter, hideSituational, sortBy, assets]);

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
          <button
            type="button"
            className="hex-small-btn"
            onClick={handleSync}
            disabled={syncing}
          >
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

          {(filter || tierFilter !== "ALL" || playstyleFilter !== "ALL" || !hideSituational || sortBy !== "avg") && (
            <button
              type="button"
              className="hex-filter-pill"
              onClick={() => {
                setFilter("");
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
          {visibleComps.map((comp) => {
            const tier = getCompTier(comp.avg_placement);
            // Map carry unit -> top recommended items
            const unitItems = new Map<string, string[]>();
            for (const b of comp.builds) {
              if (!unitItems.has(b.unit)) {
                unitItems.set(b.unit, b.items.slice(0, 3));
              }
            }

            // Sort units: carries with items first, then by champion cost descending
            const sortedUnits = [...comp.units].sort((a, b) => {
              const aHas = unitItems.has(a) ? 1 : 0;
              const bHas = unitItems.has(b) ? 1 : 0;
              if (aHas !== bHas) return bHas - aHas;
              const aCost = assets?.champions[a]?.tier ?? 1;
              const bCost = assets?.champions[b]?.tier ?? 1;
              return bCost - aCost;
            });

            // Friendly comp display title using localized trait/champion names
            const displayName = comp.name
              .split(",")
              .map((part) => {
                const tok = part.trim();
                return (
                  assets?.traits[tok]?.name ??
                  assets?.champions[tok]?.name ??
                  cleanToken(tok)
                );
              })
              .join(" ");

            return (
              <div
                key={comp.cluster_id}
                className="hex-comp-row"
                style={{ borderLeftColor: tier.color }}
              >
                <div className="hex-comp-tier" style={{ background: tier.color }}>
                  {tier.letter}
                </div>

                <div className="hex-comp-info">
                  <div className="hex-comp-title" title={displayName}>
                    {displayName}
                  </div>
                  <div className="hex-comp-pills">
                    <span className="hex-comp-lvl">{comp.levelling}</span>
                    <span className="hex-comp-games">{formatGames(comp.pick_count)} games</span>
                  </div>
                </div>

                <div className="hex-comp-board">
                  {/* Trait icons strip — resolve MetaTFT _tierIndex to actual active unit count & TFT tier color */}
                  <div className="hex-trait-strip">
                    {(() => {
                      const boardTraitCounts: Record<string, number> = {};
                      if (assets) {
                        for (const u of comp.units) {
                          const trs = assets.championMeta[u]?.traits ?? [];
                          for (const tn of trs) {
                            boardTraitCounts[tn] = (boardTraitCounts[tn] ?? 0) + 1;
                          }
                        }
                      }
                      const resolved = comp.traits
                        .map((rawTrait) => {
                          const lastUs = rawTrait.lastIndexOf("_");
                          const baseId = lastUs > 0 ? rawTrait.slice(0, lastUs) : rawTrait;
                          const tierIdx = lastUs > 0 ? parseInt(rawTrait.slice(lastUs + 1), 10) || 1 : 1;
                          const tMeta = assets?.traitMeta[baseId];
                          const eff =
                            tMeta?.effects?.[tierIdx - 1] ??
                            tMeta?.effects?.[Math.max(0, (tMeta?.effects?.length ?? 1) - 1)];
                          const boardCount = tMeta?.name ? boardTraitCounts[tMeta.name] ?? 0 : 0;
                          const minUnits = eff?.minUnits ?? 0;
                          const activeCount =
                            minUnits > 0
                              ? Math.max(boardCount, minUnits)
                              : boardCount > 0
                                ? boardCount
                                : tierIdx;
                          const style = eff?.style ?? 1;
                          const breakpoints = (tMeta?.effects ?? [])
                            .map((e) => e.minUnits)
                            .filter((n) => n > 0);
                          return { baseId, activeCount, style, breakpoints };
                        })
                        .sort((a, b) => {
                          if (b.style !== a.style) return b.style - a.style;
                          return b.activeCount - a.activeCount;
                        });

                      const styleClass = (s: number): string => {
                        if (s === 6) return "hex-trait-unique";
                        if (s >= 4) return "hex-trait-prismatic";
                        if (s === 3) return "hex-trait-gold";
                        if (s === 2) return "hex-trait-silver";
                        return "hex-trait-bronze";
                      };

                      return resolved.slice(0, compact ? 5 : 8).map((tr, idx) => {
                        const tAsset = assets?.traits[tr.baseId];
                        const imgUrl =
                          assets && tAsset?.image?.full
                            ? hexAssetUrl(assets.version, "tft-trait", tAsset.image.full)
                            : null;
                        const tName = tAsset?.name ?? cleanToken(tr.baseId);
                        const bpText =
                          tr.breakpoints.length > 0 ? `(${tr.breakpoints.join(" / ")})` : undefined;
                        return (
                          <GameTooltip
                            key={idx}
                            data={{
                              title: tName,
                              subtitle: bpText,
                              badge: `${tr.activeCount}`,
                              icon: imgUrl,
                              description: tAsset?.description ? stripTags(tAsset.description) : undefined,
                            }}
                          >
                            <span className={`hex-trait-chip ${styleClass(tr.style)}`}>
                              {imgUrl && (
                                <img
                                  src={imgUrl}
                                  alt=""
                                  className="hex-trait-icon"
                                  loading="lazy"
                                />
                              )}
                              <span>{tr.activeCount}</span>
                            </span>
                          </GameTooltip>
                        );
                      });
                    })()}
                  </div>

                  {/* Champion portraits with cost borders + carry item icons */}
                  <div className="hex-champ-row">
                    {sortedUnits.slice(0, compact ? 6 : 9).map((unitId, idx) => {
                      const cAsset = assets?.champions[unitId];
                      const cost = cAsset?.tier ?? 1;
                      const borderColor = COST_COLORS[cost] ?? COST_COLORS[1];
                      const champName = cAsset?.name ?? cleanToken(unitId);
                      const portraitUrl =
                        assets && cAsset?.image?.full
                          ? hexAssetUrl(assets.version, "tft-champion", cAsset.image.full)
                          : null;
                      const buildItems = unitItems.get(unitId) ?? [];

                      const meta = assets?.championMeta[unitId];

                      const tooltipItems = buildItems.map((id) => {
                        const iAsset = assets?.items[id];
                        return {
                          name: iAsset?.name ?? cleanToken(id),
                          icon:
                            assets && iAsset?.image?.full
                              ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                              : null,
                        };
                      });

                      return (
                        <div key={idx} className="hex-champ-tile">
                          <GameTooltip
                            data={{
                              title: champName,
                              subtitle: meta?.role || undefined,
                              badge: `${cost}g`,
                              badgeColor: borderColor,
                              icon: portraitUrl,
                              tags: meta?.traits,
                              items: tooltipItems.length > 0 ? tooltipItems : undefined,
                            }}
                          >
                            <div
                              className="hex-champ-frame"
                              style={{ borderColor }}
                            >
                              {portraitUrl ? (
                                <img
                                  src={portraitUrl}
                                  alt={champName}
                                  className="hex-champ-img"
                                  loading="lazy"
                                />
                              ) : (
                                <span className="hex-champ-fallback">
                                  {champName.slice(0, 2)}
                                </span>
                              )}
                            </div>
                          </GameTooltip>

                          {buildItems.length > 0 && (
                            <div className="hex-champ-items">
                              {buildItems.map((itemId, iIdx) => {
                                const iAsset = assets?.items[itemId];
                                const iName = iAsset?.name ?? cleanToken(itemId);
                                const itemUrl =
                                  assets && iAsset?.image?.full
                                    ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                                    : null;
                                return itemUrl ? (
                                  <GameTooltip
                                    key={iIdx}
                                    data={{
                                      title: iName,
                                      icon: itemUrl,
                                      description: assets?.itemDescs[itemId],
                                    }}
                                  >
                                    <img
                                      src={itemUrl}
                                      alt={iName}
                                      className="hex-item-mini"
                                      loading="lazy"
                                    />
                                  </GameTooltip>
                                ) : null;
                              })}
                            </div>
                          )}

                          <div className="hex-champ-name">{champName}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="hex-comp-stats">
                  <div className="hex-comp-stat">
                    <span
                      className="hex-comp-avg"
                      style={{
                        color:
                          comp.avg_placement <= 4.25
                            ? "#4ade80"
                            : comp.avg_placement <= 4.5
                              ? "#fbbf24"
                              : "#f87171",
                      }}
                    >
                      {comp.avg_placement.toFixed(2)}
                    </span>
                    <span className="hex-comp-stat-lbl">{t("comps.avgPlace")}</span>
                  </div>
                  <div className="hex-comp-stat">
                    <span className="hex-comp-count">{formatGames(comp.pick_count)}</span>
                    <span className="hex-comp-stat-lbl">{t("comps.games")}</span>
                  </div>
                  <button
                    type="button"
                    className={`hex-copy-code-btn ${copiedId === comp.cluster_id ? "hex-copy-code-done" : ""
                      }`}
                    onClick={() => handleCopyCode(comp)}
                    disabled={!assets || Object.keys(assets.plannerCodes).length === 0}
                    aria-label={
                      copiedId === comp.cluster_id
                        ? t("action.copied")
                        : t("action.copyCode")
                    }
                    title={
                      copiedId === comp.cluster_id
                        ? t("action.copied")
                        : t("action.copyCode")
                    }
                  >
                    {copiedId === comp.cluster_id ? (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
