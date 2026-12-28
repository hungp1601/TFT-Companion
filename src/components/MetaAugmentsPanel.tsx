import { useMemo, useState } from "react";
import { GameTooltip } from "./GameTooltip";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { META_TIER_COLORS } from "../styles/colorTokens";
import { MetaMessage, MetaPanelHeader } from "./meta-comps/MetaPanelHeader";
import { useOnSourceSwitch, usePlatformFilters } from "./meta-comps/metaSource";
import { useMetaRows } from "./meta-comps/useMetaRows";
import { toCachedCdnUrl, useDDragonAssets } from "./meta-comps/metaCompsUtils";
import { OverlayScroll } from "./OverlayScroll";

export interface MetaAugmentRow {
  api_name: string;
  name_en: string;
  name_vi: string;
  name_ko?: string;
  icon: string;
  rarity: string;
  tier: string; // "S" | "A" | "B" | "C" | "D"
  category: string;
}

const TIERS = ["S", "A", "B", "C", "D"] as const;

export function MetaAugmentsPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { locale, t } = useI18n();
  const { rows: augments, loadState, syncing, refresh, status } = useMetaRows("augments");
  const assets = useDDragonAssets();
  const [search, setSearch] = useState("");
  const [pickedTier, setSelectedTier] = useState<string>("All");
  const allowed = usePlatformFilters("augments");
  const selectedTier = allowed.tier ? pickedTier : "All";
  useOnSourceSwitch(() => setSelectedTier("All"));
  // Not every platform uses all five tiers.
  const usedTiers = useMemo(() => TIERS.filter((tier) => augments.some((a) => a.tier === tier)), [augments]);
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });

  const resetFilters = () => {
    setSearch("");
    setSelectedTier("All");
  };

  const indexedAugments = useMemo(() => {
    return augments.map((a) => ({
      aug: a,
      searchText: `${normalizeViSearch(a.name_ko ?? "")} ${normalizeViSearch(a.name_vi)} ${normalizeViSearch(a.name_en)} ${normalizeViSearch(a.api_name)}`,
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
      ref={overlayMode ? drag.ref : undefined}
      style={overlayMode ? { left: drag.pos.x, top: drag.pos.y } : undefined}
    >
      <MetaPanelHeader
        section="augments"
        count={augments.length || undefined}
        search={search}
        onSearch={setSearch}
        onRefresh={refresh}
        syncing={syncing}
        status={status}
        preview={loadState === "preview" && !overlayMode}
        overlay={overlayMode ? { drag, onClose } : undefined}
      />

      {allowed.tier && (augments.length > 0 || overlayMode) && (
        <div className="hex-item-type-tabs" role="group" aria-label={t("augments.tierFilterLabel")}>
          {["All", ...usedTiers].map((tierKey) => (
            <button
              key={tierKey}
              type="button"
              className={`hex-type-tab ${selectedTier === tierKey ? "hex-type-tab-active" : ""}`}
              aria-pressed={selectedTier === tierKey}
              onClick={() => setSelectedTier(tierKey)}
            >
              {tierKey === "All" ? t("items.typeAll") : overlayMode ? `Tier ${tierKey}` : tierKey}
            </button>
          ))}
        </div>
      )}

      {augments.length === 0 || grouped.length === 0 ? (
        <MetaMessage
          state={loadState}
          error={t(overlayMode ? "meta.loadFailedOverlay" : "meta.loadFailed")}
          empty={t(augments.length ? "augments.noMatches" : "augments.empty")}
          onReset={augments.length ? resetFilters : undefined}
          overlay={overlayMode}
        />
      ) : (
        <OverlayScroll className={`hex-augments-board ${overlayMode ? "hex-augments-overlay-scroll" : ""}`}>
          {grouped.map((group) => {
            const color = META_TIER_COLORS[group.tier] ?? "var(--meta-d)";
            return (
              <div key={group.tier} className="hex-augment-tier-row">
                <div
                  className="hex-augment-tier-label"
                  style={{ color: overlayMode ? undefined : `color-mix(in srgb, ${color} var(--tier-ink-mix), var(--text-primary))`, background: overlayMode ? color : undefined }}
                >
                  <span>{group.tier}</span>
                  <small>{group.items.length}</small>
                </div>
                <div className="hex-augment-tier-grid">
                  {group.items.map((aug) => {
                    const primaryName =
                      locale === "ko"
                        ? aug.name_ko || aug.name_en || aug.name_vi
                        : locale === "vi"
                          ? aug.name_vi || aug.name_en
                          : aug.name_en || aug.name_vi;
                    const secondaryName =
                      locale === "en" ? aug.name_ko || aug.name_vi : aug.name_en;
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
                            {iconUrl && (
                              <img
                                src={iconUrl}
                                alt={primaryName}
                                className="hex-augment-tile-icon"
                                loading="lazy"
                                onError={(event) => { event.currentTarget.hidden = true; }}
                              />
                            )}
                            <span className="hex-augment-tile-fallback">{primaryName.slice(0, 2)}</span>
                          </div>
                          <span className="hex-augment-tile-name" title={primaryName}>{primaryName}</span>
                        </div>
                      </GameTooltip>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </OverlayScroll>
      )}
    </section>
  );
}
