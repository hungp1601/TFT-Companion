import { useEffect, useMemo, useState } from "react";
import { hexAssetUrl, loadDDragonAssets, type DDragonAssets } from "./MetaCompsPanel";
import { GameTooltip } from "./GameTooltip";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";

export interface MetaItem {
  item_name: string;
  name_en?: string;
  name_vi?: string;
  tier: string;
  item_type: string;
  avg_placement: number;
  win_rate: number;
  top4_rate: number;
  frequency: number;
  popular_units: string[];
}

const TIER_BADGE_COLORS: Record<string, string> = {
  S: "#f06565",
  A: "#f2a65a",
  B: "#60a5fa",
  C: "#4ade80",
  D: "#94a3b8",
};

const COST_COLORS: Record<number, string> = {
  1: "#6b7280",
  2: "#22c55e",
  3: "#3b82f6",
  4: "#a855f7",
  5: "#eab308",
  6: "#f97316",
};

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

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

let savedOverlayItemsSearch = "";

export function MetaItemsPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<MetaItem[]>([]);
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [selectedType, setSelectedType] = useState<string>("All");
  const [search, setSearch] = useState(() => (overlayMode ? savedOverlayItemsSearch : ""));
  const [syncing, setSyncing] = useState(false);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const loadItems = async () => {
    try {
      const data = await invokeCmd<MetaItem[]>("get_meta_items", { limit: 200 });
      setItems(data ?? []);
    } catch {
      // Not in Tauri or empty
    }
  };

  useEffect(() => {
    loadItems();
    loadDDragonAssets().then(setAssets).catch(() => {});

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("meta-data-synced", () => {
          loadItems();
        })
      )
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
    };
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await invokeCmd("sync_meta_data");
      await loadItems();
    } catch {
      // Ignore in browser preview or transient network failure
    } finally {
      setSyncing(false);
    }
  };

  const filtered = useMemo(() => {
    const q = normalizeViSearch(search);
    return items.filter((it) => {
      // Hide stale previous-set items that do not exist in the current patch's Data Dragon
      if (assets && Object.keys(assets.items).length > 0 && !assets.items[it.item_name]) {
        return false;
      }
      if (selectedType !== "All" && it.item_type !== selectedType) return false;
      if (!q) return true;
      const viName = normalizeViSearch(assets?.items[it.item_name]?.name ?? it.name_vi ?? "");
      const enName = normalizeViSearch(it.name_en ?? "");
      if (
        viName.includes(q) ||
        enName.includes(q) ||
        normalizeViSearch(it.item_name).includes(q)
      ) {
        return true;
      }
      return it.popular_units.some((u) => {
        const uName = normalizeViSearch(assets?.champions[u]?.name ?? "");
        return uName.includes(q) || normalizeViSearch(u).includes(q);
      });
    });
  }, [items, selectedType, search, assets]);

  return (
    <section
      className={
        overlayMode
          ? "hex-items-overlay-drawer hex-hud-interactive"
          : "hex-meta-card"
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
            {t("items.title")} {assets ? `(Patch ${assets.version})` : ""}
          </h3>
        </div>
        <div className="hex-meta-actions">
          <input
            type="text"
            aria-label={t("items.searchPlaceholder")}
            className="hex-meta-filter"
            placeholder={t("items.searchPlaceholder")}
            value={search}
            onChange={(e) => {
              const v = e.target.value;
              setSearch(v);
              if (overlayMode) savedOverlayItemsSearch = v;
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
            }}
            style={overlayMode ? { width: 140 } : undefined}
          />
          {!overlayMode && (
            <button className="hex-small-btn" onClick={handleSync} disabled={syncing}>
              {syncing ? t("action.syncing") : t("action.refresh")}
            </button>
          )}
          {overlayMode && onClose && (
            <button className="hex-augment-close" onClick={onClose}>
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="hex-item-type-tabs">
        {ITEM_TYPES.map((typeKey) => (
          <button
            key={typeKey}
            type="button"
            className={`hex-type-tab ${selectedType === typeKey ? "hex-type-tab-active" : ""}`}
            onClick={() => setSelectedType(typeKey)}
          >
            {t(`items.type${typeKey}`)}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="hex-meta-empty">{t("items.empty")}</div>
      ) : (
        <div className={`hex-items-table-wrap ${overlayMode ? "hex-items-overlay-scroll" : ""}`}>
          <table className="hex-items-table">
            <thead>
              <tr>
                <th>{t("items.colItem")}</th>
                <th>{t("items.colTier")}</th>
                <th>{t("items.colAvg")}</th>
                {!overlayMode && <th>{t("items.colWin")}</th>}
                {!overlayMode && <th>{t("items.colGames")}</th>}
                <th>{t("items.colPopularUnits")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, overlayMode ? 40 : 120).map((it) => {
                const iAsset = assets?.items[it.item_name];
                const displayName = iAsset?.name ?? cleanItemToken(it.item_name);
                const iconUrl =
                  assets && iAsset?.image?.full
                    ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                    : null;
                const tierColor = TIER_BADGE_COLORS[it.tier] ?? "#94a3b8";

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
                            `Avg ${it.avg_placement.toFixed(2)} • Win ${it.win_rate.toFixed(1)}%`,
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
                          <span className="hex-item-name">
                            {displayName}
                          </span>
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
                      className="hex-num-cell"
                      style={{
                        color:
                          it.avg_placement <= 4.15
                            ? "#4ade80"
                            : it.avg_placement <= 4.45
                            ? "#fbbf24"
                            : "#f87171",
                      }}
                    >
                      {it.avg_placement.toFixed(2)}
                    </td>
                    {!overlayMode && (
                      <td className="hex-num-cell">{it.win_rate.toFixed(1)}%</td>
                    )}
                    {!overlayMode && (
                      <td className="hex-num-cell hex-muted-cell">
                        {formatFreq(it.frequency)}
                      </td>
                    )}
                    <td>
                      <div className="hex-pop-units">
                        {it.popular_units.length === 0 ? (
                          <span className="hex-muted-cell">—</span>
                        ) : (
                          it.popular_units.map((uId, idx) => {
                            const cAsset = assets?.champions[uId];
                            const cost = cAsset?.tier ?? 1;
                            const borderColor = COST_COLORS[cost] ?? COST_COLORS[1];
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
                                  description: `Best holder for ${displayName}`,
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
        </div>
      )}
    </section>
  );
}
