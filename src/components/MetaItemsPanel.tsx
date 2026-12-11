import { useEffect, useMemo, useState } from "react";
import { hexAssetUrl, loadDDragonAssets, type DDragonAssets } from "./MetaCompsPanel";
import { GameTooltip } from "./GameTooltip";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { CHAMPION_COST_COLORS, META_TIER_COLORS } from "../styles/colorTokens";
import { IconClose } from "./icons";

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
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [syncError, setSyncError] = useState<string | null>(null);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const loadItems = async () => {
    try {
      const data = await invokeCmd<MetaItem[]>("get_meta_items", { limit: 200 });
      setItems(data ?? []);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  };

  useEffect(() => {
    let alive = true;
    const safeLoadItems = async () => {
      try {
        const data = await invokeCmd<MetaItem[]>("get_meta_items", { limit: 200 });
        if (!alive) return;
        setItems(data ?? []);
        setLoadState("ready");
      } catch {
        if (alive) setLoadState("error");
      }
    };
    void safeLoadItems();
    loadDDragonAssets().then((a) => { if (alive) setAssets(a); }).catch(() => {});

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("meta-data-synced", () => {
          if (alive) void safeLoadItems();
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
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      await invokeCmd("sync_meta_data");
      await loadItems();
    } catch (e) {
      setSyncError(t("meta.syncFailed").replace("{err}", String(e)));
    } finally {
      setSyncing(false);
    }
  };

  const indexedItems = useMemo(() => {
    const hasAssetItems = Boolean(assets && Object.keys(assets.items).length > 0);
    return items
      .filter((it) => !hasAssetItems || Boolean(assets!.items[it.item_name]))
      .map((it) => {
        const parts = [
          normalizeViSearch(assets?.items[it.item_name]?.name ?? it.name_vi ?? ""),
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

  const filtered = useMemo(() => {
    const q = normalizeViSearch(search);
    const out: MetaItem[] = [];
    for (const row of indexedItems) {
      if (selectedType !== "All" && row.item.item_type !== selectedType) continue;
      if (q && !row.searchText.includes(q)) continue;
      out.push(row.item);
    }
    return out;
  }, [indexedItems, selectedType, search]);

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
          {syncError && !overlayMode && (
            <div className="hex-meta-status hex-meta-status-error" role="alert">
              {syncError}
            </div>
          )}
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
            <button type="button" className="hex-small-btn" onClick={handleSync} disabled={syncing}>
              {syncing ? t("action.syncing") : t("action.refresh")}
            </button>
          )}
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

      <div className="hex-item-type-tabs" role="group" aria-label={t("items.typeFilterLabel")}>
        {ITEM_TYPES.map((typeKey) => (
          <button
            key={typeKey}
            type="button"
            className={`hex-type-tab ${selectedType === typeKey ? "hex-type-tab-active" : ""}`}
            aria-pressed={selectedType === typeKey}
            onClick={() => setSelectedType(typeKey)}
          >
            {t(`items.type${typeKey}`)}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="hex-meta-empty" role="status">
          {loadState === "loading"
            ? t("meta.loading")
            : loadState === "error"
              ? t(overlayMode ? "meta.loadFailedOverlay" : "meta.loadFailed")
              : t("items.empty")}
        </div>
      ) : filtered.length === 0 ? (
        <div className="hex-meta-empty" role="status">{t("items.noMatches")}</div>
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
                            ? "var(--status-ok)"
                            : it.avg_placement <= 4.45
                            ? "var(--status-warn)"
                            : "var(--status-danger)",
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
