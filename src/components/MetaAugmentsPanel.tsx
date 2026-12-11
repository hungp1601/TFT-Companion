import { useEffect, useMemo, useState } from "react";
import { GameTooltip } from "./GameTooltip";
import { loadDDragonAssets, toCachedCdnUrl, type DDragonAssets } from "./MetaCompsPanel";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { META_TIER_COLORS } from "../styles/colorTokens";
import { IconClose } from "./icons";

export interface MetaAugmentRow {
  api_name: string;
  name_en: string;
  name_vi: string;
  icon: string;
  rarity: string;
  tier: string; // "S" | "A" | "B" | "C" | "D"
  category: string;
}

const TIERS = ["S", "A", "B", "C", "D"] as const;

async function invokeCmd<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function MetaAugmentsPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { locale, t } = useI18n();
  const [augments, setAugments] = useState<MetaAugmentRow[]>([]);
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [search, setSearch] = useState("");
  const [selectedTier, setSelectedTier] = useState<string>("All");
  const [syncing, setSyncing] = useState(false);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [syncError, setSyncError] = useState<string | null>(null);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const loadAugments = async () => {
    try {
      const data = await invokeCmd<MetaAugmentRow[]>("get_meta_augments");
      setAugments(data ?? []);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  };

  useEffect(() => {
    let alive = true;
    const safeLoadAugments = async () => {
      try {
        const data = await invokeCmd<MetaAugmentRow[]>("get_meta_augments");
        if (!alive) return;
        setAugments(data ?? []);
        setLoadState("ready");
      } catch {
        if (alive) setLoadState("error");
      }
    };
    void safeLoadAugments();
    loadDDragonAssets().then((a) => { if (alive) setAssets(a); }).catch(() => {});
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("meta-data-synced", () => { if (alive) void safeLoadAugments(); }))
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

  const handleRefresh = async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      await invokeCmd("sync_meta_data");
      await loadAugments();
    } catch (e) {
      setSyncError(t("meta.syncFailed").replace("{err}", String(e)));
    } finally {
      setSyncing(false);
    }
  };

  const indexedAugments = useMemo(() => {
    return augments.map((a) => ({
      aug: a,
      searchText: `${normalizeViSearch(a.name_vi)} ${normalizeViSearch(a.name_en)} ${normalizeViSearch(a.api_name)}`,
    }));
  }, [augments]);

  const grouped = useMemo(() => {
    const q = normalizeViSearch(search);
    const buckets: Record<string, MetaAugmentRow[]> = { S: [], A: [], B: [], C: [], D: [] };
    for (const row of indexedAugments) {
      if (selectedTier !== "All" && row.aug.tier !== selectedTier) continue;
      if (q && !row.searchText.includes(q)) continue;
      if (buckets[row.aug.tier]) buckets[row.aug.tier].push(row.aug);
    }
    return TIERS.map((tier) => ({
      tier,
      items: buckets[tier],
    })).filter((g) => g.items.length > 0);
  }, [indexedAugments, search, selectedTier]);

  return (
    <section
      className={
        overlayMode
          ? "hex-augments-overlay-drawer hex-hud-interactive"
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
            {t("augments.title")} ({augments.length})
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
            aria-label={t("augments.searchPlaceholder")}
            className="hex-meta-filter"
            placeholder={t("augments.searchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onPointerDown={(e) => e.stopPropagation()}
            autoFocus={overlayMode}
          />
          {!overlayMode && (
            <button type="button" className="hex-small-btn" onClick={handleRefresh} disabled={syncing}>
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

      <div className="hex-item-type-tabs" role="group" aria-label={t("augments.tierFilterLabel")}>
        {["All", ...TIERS].map((tierKey) => (
          <button
            key={tierKey}
            type="button"
            className={`hex-type-tab ${selectedTier === tierKey ? "hex-type-tab-active" : ""}`}
            aria-pressed={selectedTier === tierKey}
            onClick={() => setSelectedTier(tierKey)}
          >
            {tierKey === "All" ? t("items.typeAll") : `Tier ${tierKey}`}
          </button>
        ))}
      </div>

      {augments.length === 0 ? (
        <div className="hex-meta-empty" role="status">
          {loadState === "loading"
            ? t("meta.loading")
            : loadState === "error"
              ? t(overlayMode ? "meta.loadFailedOverlay" : "meta.loadFailed")
              : t("augments.empty")}
        </div>
      ) : grouped.length === 0 ? (
        <div className="hex-meta-empty" role="status">{t("augments.noMatches")}</div>
      ) : (
        <div className={`hex-augments-board ${overlayMode ? "hex-augments-overlay-scroll" : ""}`}>
          {grouped.map((group) => {
            const color = META_TIER_COLORS[group.tier] ?? "var(--meta-d)";
            return (
              <div key={group.tier} className="hex-augment-tier-row">
                <div
                  className="hex-augment-tier-label"
                  style={{ background: color }}
                >
                  <span>{group.tier}</span>
                  <small>{group.items.length}</small>
                </div>
                <div className="hex-augment-tier-grid">
                  {group.items.map((aug) => {
                    const primaryName =
                      locale === "vi" ? aug.name_vi || aug.name_en : aug.name_en || aug.name_vi;
                    const secondaryName =
                      locale === "vi" ? aug.name_en : aug.name_vi;
                    const iconUrl = toCachedCdnUrl(aug.icon);

                    return (
                      <GameTooltip
                        key={aug.api_name}
                        data={{
                          title: primaryName,
                          subtitle: secondaryName && secondaryName !== primaryName ? secondaryName : undefined,
                          badge: `Tier ${aug.tier}`,
                          badgeColor: color,
                          icon: iconUrl,
                          tags: aug.rarity && aug.rarity !== "Unknown" ? [aug.rarity] : undefined,
                          description: assets?.augmentDescs[aug.api_name] || undefined,
                        }}
                      >
                        <div className="hex-augment-tile">
                          <div className="hex-augment-tile-frame">
                            {iconUrl ? (
                              <img
                                src={iconUrl}
                                alt={primaryName}
                                className="hex-augment-tile-icon"
                                loading="lazy"
                              />
                            ) : (
                              <span className="hex-augment-tile-fallback">{aug.tier}</span>
                            )}
                          </div>
                          <span className="hex-augment-tile-name">{primaryName}</span>
                        </div>
                      </GameTooltip>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
