import { useMemo } from "react";
import { ComponentFilter, ItemRecipe } from "./meta-comps/ItemRecipe";
import { matchesRecipe } from "./meta-comps/guideUtils";
import { GameTooltip } from "./GameTooltip";
import { useDraggable } from "../hooks/useDraggable";
import { usePersistentState } from "../hooks/usePersistentState";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { CHAMPION_COST_COLORS, META_TIER_COLORS } from "../styles/colorTokens";
import { MetaMessage, MetaPanelHeader } from "./meta-comps/MetaPanelHeader";
import { useMetaRows } from "./meta-comps/useMetaRows";
import { usePlatformFilters } from "./meta-comps/metaSource";
import { MetaSampleFilter } from "./meta-comps/MetaSampleFilter";
import { useMetaSample } from "./meta-comps/metaSample";
import { hexAssetUrl, useDDragonAssets, useMetaGamePatch } from "./meta-comps/metaCompsUtils";
import { OverlayScroll } from "./OverlayScroll";

export interface MetaItem {
  item_name: string;
  name_en?: string;
  name_vi?: string;
  name_ko?: string;
  tier: string;
  item_type: string;
  avg_placement: number;
  win_rate: number;
  top4_rate: number;
  frequency: number;
  popular_units: string[];
}

const ITEM_TYPES = ["All", "Craftable", "Emblem", "Radiant", "Artifact"] as const;

function cleanItemToken(raw: string): string {
  return raw
    .replace(/^[A-Z0-9]+_/, "")
    .replace(/^\d+_/, "")
    .replace(/_/g, " ")
    .trim();
}

function formatFreq(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function MetaItemsPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { t, tx, locale } = useI18n();
  const { rows: items, loadState, syncing, refresh, status } = useMetaRows("items", 200);
  const { syncing: sampleSyncing } = useMetaSample();
  const allowed = usePlatformFilters("items");
  const assets = useDDragonAssets();
  const gamePatch = useMetaGamePatch();
  // The overlay drawer unmounts on close; keep its filters between openings.
  // Both the overlay drawer and the Rankings page remember type + components; only the overlay keeps its search.
  const persist = (name: string) => `${overlayMode ? "overlay" : "rankings"}.items.${name}`;
  const [savedParts, setParts] = usePersistentState<string[]>(persist("parts"), [], Array.isArray);
  const [savedType, setSelectedType] = usePersistentState<string>(
    persist("type"),
    "All",
    (v) => typeof v === "string" && (ITEM_TYPES as readonly string[]).includes(v)
  );
  const [search, setSearch] = usePersistentState<string>(
    overlayMode ? persist("search") : null,
    "",
    (v) => typeof v === "string"
  );
  // A filter the platform does not offer must not apply either.
  const parts = useMemo(() => (allowed.components ? savedParts : []), [allowed.components, savedParts]);
  const selectedType = allowed.type ? savedType : "All";
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const updateSearch = (value: string) => setSearch(value);

  const resetFilters = () => {
    updateSearch("");
    setSelectedType("All");
    setParts([]);
  };

  const indexedItems = useMemo(() => {
    const hasAssetItems = Boolean(assets && Object.keys(assets.items).length > 0);
    return items
      .filter((it) => !hasAssetItems || Boolean(assets!.items[it.item_name]))
      .map((it) => {
        const parts = [
          normalizeViSearch(assets?.items[it.item_name]?.name ?? ""),
          normalizeViSearch(it.name_ko ?? ""),
          normalizeViSearch(it.name_vi ?? ""),
          normalizeViSearch(it.name_en ?? ""),
          normalizeViSearch(it.item_name),
        ];
        for (const u of it.popular_units) {
          parts.push(normalizeViSearch(u));
          const uName = assets?.champions[u]?.name;
          if (uName) parts.push(normalizeViSearch(uName));
        }
        return { item: it, searchText: parts.join(" ") };
      });
  }, [items, assets]);

  const components = useMemo(() => {
    const recipes = indexedItems
      .filter(({ item }) => selectedType === "All" || item.item_type === selectedType)
      .flatMap(({ item }) => assets?.recipes[item.item_name] ?? []);
    return [...new Set(recipes)].sort();
  }, [indexedItems, assets, selectedType]);

  const filtered = useMemo(() => {
    const q = normalizeViSearch(search);
    const out: MetaItem[] = [];
    for (const row of indexedItems) {
      if (selectedType !== "All" && row.item.item_type !== selectedType) continue;
      if (!matchesRecipe(assets?.recipes[row.item.item_name], parts)) continue;
      if (q && !row.searchText.includes(q)) continue;
      out.push(row.item);
    }
    return out;
  }, [indexedItems, selectedType, search, parts, assets]);

  return (
    <section
      className={
        overlayMode
          ? "hex-items-overlay-drawer hex-hud-interactive"
          : "hex-meta-card"
      }
      ref={overlayMode ? drag.ref : undefined}
      style={overlayMode ? { left: drag.pos.x, top: drag.pos.y } : undefined}
    >
      <MetaPanelHeader
        section="items"
        version={gamePatch}
        search={search}
        onSearch={updateSearch}
        onRefresh={refresh}
        syncing={syncing || sampleSyncing}
        status={status}
        preview={loadState === "preview" && !overlayMode}
        overlay={overlayMode ? { drag, onClose } : undefined}
      />

      {(items.length > 0 || overlayMode) && (
        <div className="hex-items-filter-row">
          {allowed.type && (
            <div className="hex-item-type-tabs" role="group" aria-label={t("items.typeFilterLabel")}>
              {ITEM_TYPES.map((typeKey) => (
                <button
                  key={typeKey}
                  type="button"
                  className={`hex-type-tab ${selectedType === typeKey ? "hex-type-tab-active" : ""}`}
                  title={t(`items.type${typeKey}`)}
                  aria-pressed={selectedType === typeKey}
                  onClick={() => { setSelectedType(typeKey); setParts([]); }}
                >
                  {t(`items.type${typeKey}`)}
                </button>
              ))}
            </div>
          )}
          {!overlayMode && (allowed.rank || allowed.days) && (
            <div className="hex-sample-filter">
              <MetaSampleFilter section="items" />
            </div>
          )}
        </div>
      )}

      {allowed.components && assets && components.length > 0 && (
        <ComponentFilter assets={assets} components={components} selected={parts} onChange={setParts} />
      )}

      {items.length === 0 || filtered.length === 0 ? (
        <MetaMessage
          state={loadState}
          error={t(overlayMode ? "meta.loadFailedOverlay" : "meta.loadFailed")}
          empty={t(items.length ? "items.noMatches" : "items.empty")}
          onReset={items.length ? resetFilters : undefined}
          overlay={overlayMode}
        />
      ) : (
        <OverlayScroll className={`hex-items-table-wrap ${overlayMode ? "hex-items-overlay-scroll" : ""}`}>
          <table className="hex-items-table">
            <thead>
              <tr>
                <th>{t("items.colItem")}</th>
                <th>{t("items.colTier")}</th>
                <th title={t("items.colAvg")}>{t("items.colAvg")}</th>
                {!overlayMode && <th>{t("items.colWin")}</th>}
                {!overlayMode && <th>{t("items.colGames")}</th>}
                <th title={t("items.colPopularUnits")}>{t("items.colPopularUnits")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, overlayMode ? 40 : 120).map((it) => {
                const iAsset = assets?.items[it.item_name];
                const displayName =
                  iAsset?.name ||
                  (locale === "ko" ? it.name_ko || it.name_en : locale === "vi" ? it.name_vi : it.name_en) ||
                  cleanItemToken(it.item_name);
                const iconUrl =
                  assets && iAsset?.image?.full
                    ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                    : null;
                const tierColor = META_TIER_COLORS[it.tier] ?? "var(--meta-d)";

                return (
                  <tr key={it.item_name}>
                    <td>
                      <GameTooltip
                        data={{
                          title: displayName,
                          subtitle: it.item_type,
                          badge: `Tier ${it.tier}`,
                          badgeColor: tierColor,
                          icon: iconUrl,
                          description:
                            assets?.itemDescs[it.item_name] ||
                            `${t("items.colAvg")} ${it.avg_placement.toFixed(2)} • ${t("items.colWin")} ${it.win_rate.toFixed(1)}%`,
                          itemsLabel: it.popular_units.length ? `${t("items.colPopularUnits")}:` : undefined,
                          items: it.popular_units.map((uId) => {
                            const c = assets?.champions[uId];
                            return {
                              name: c?.name ?? cleanItemToken(uId),
                              color: CHAMPION_COST_COLORS[c?.tier ?? 1] ?? CHAMPION_COST_COLORS[1],
                              icon: assets && c?.image?.full ? hexAssetUrl(assets.version, "tft-champion", c.image.full) : null,
                            };
                          }),
                        }}
                      >
                        <div className="hex-item-cell">
                          {iconUrl ? (
                            <img
                              src={iconUrl}
                              alt={displayName}
                              className="hex-item-icon-lg"
                              loading="lazy"
                            />
                          ) : (
                            <span className="hex-item-icon-placeholder" />
                          )}
                          <div className="hex-item-description">
                            <span className="hex-item-name" title={displayName}>{displayName}</span>
                            {assets && <ItemRecipe item={it.item_name} assets={assets} />}
                          </div>
                        </div>
                      </GameTooltip>
                    </td>
                    <td>
                      <span
                        className="hex-item-tier-badge"
                        style={{ background: tierColor }}
                      >
                        {it.tier}
                      </span>
                    </td>
                    <td
                      data-label={t("items.colAvg")}
                      className="hex-num-cell"
                      style={{
                        color:
                          it.avg_placement <= 4.15
                            ? "var(--status-ok)"
                            : it.avg_placement <= 4.45
                            ? "var(--status-warn)"
                            : "var(--status-danger)",
                      }}
                    >
                      {it.avg_placement.toFixed(2)}
                    </td>
                    {!overlayMode && (
                      <td data-label={t("items.colWin")} className="hex-num-cell">{it.win_rate.toFixed(1)}%</td>
                    )}
                    {!overlayMode && (
                      <td data-label={t("items.colGames")} className="hex-num-cell hex-muted-cell">
                        {formatFreq(it.frequency)}
                      </td>
                    )}
                    <td>
                      <div className="hex-pop-units" aria-label={t("items.colPopularUnits")}>
                        {it.popular_units.length === 0 ? (
                          <span className="hex-muted-cell">—</span>
                        ) : (
                          it.popular_units.map((uId, idx) => {
                            const cAsset = assets?.champions[uId];
                            const cost = cAsset?.tier ?? 1;
                            const borderColor = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
                            const cName = cAsset?.name ?? cleanItemToken(uId);
                            const portraitUrl =
                              assets && cAsset?.image?.full
                                ? hexAssetUrl(assets.version, "tft-champion", cAsset.image.full)
                                : null;
                            const meta = assets?.championMeta[uId];
                            return (
                              <GameTooltip
                                key={idx}
                                data={{
                                  title: cName,
                                  subtitle: meta?.role || undefined,
                                  badge: `${cost}g`,
                                  badgeColor: borderColor,
                                  icon: portraitUrl,
                                  tags: meta?.traits,
                                  description: tx(`Tướng phù hợp với ${displayName}`, `Best holder for ${displayName}`, `${displayName} 추천 챔피언`),
                                  ability: assets?.abilities[uId],
                                }}
                              >
                                <div
                                  className="hex-pop-unit-circle"
                                  style={{ borderColor }}
                                >
                                  {portraitUrl ? (
                                    <img
                                      src={portraitUrl}
                                      alt={cName}
                                      className="hex-champ-img"
                                      loading="lazy"
                                    />
                                  ) : (
                                    <span className="hex-champ-fallback">
                                      {cName.slice(0, 1)}
                                    </span>
                                  )}
                                </div>
                              </GameTooltip>
                            );
                          })
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </OverlayScroll>
      )}
    </section>
  );
}
