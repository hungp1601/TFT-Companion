import { useEffect, useRef } from "react";
import { useI18n } from "../../i18n";
import { CHAMPION_COST_COLORS } from "../../styles/colorTokens";
import { GameTooltip } from "../GameTooltip";
import { traitTooltipData, withFallbackDesc } from "../TraitChip";
import { IconCheck, IconChevronDown, IconCopy, IconPin } from "../icons";
import { compItems } from "./guideUtils";
import { rankedCompTier } from "./compTier";
import { MetaCompDetail } from "./MetaCompDetail";
import {
  cleanToken,
  hexAssetUrl,
  type DDragonAssets,
  type MetaComp,
} from "./metaCompsUtils";
import { scrollIntoViewSmooth } from "../OverlayScroll";

interface MetaCompRowProps {
  comp: MetaComp;
  displayName: string;
  assets: DDragonAssets | null;
  compact: boolean;
  copied: boolean;
  pinned: boolean;
  onPin: () => void;
  onCopyCode: (comp: MetaComp) => void;
  expanded?: boolean;
  onToggleExpand?: (comp: MetaComp) => void;
  overlay?: boolean;
}

/** MetaTFT effect styles (see TraitChip), not the Riot match scale used by the match history. */
function traitStyleClass(style: number): string {
  if (style >= 6) return "hex-trait-unique";
  if (style >= 5) return "hex-trait-prismatic";
  if (style === 4) return "hex-trait-gold";
  if (style >= 2) return "hex-trait-silver";
  return "hex-trait-bronze";
}

interface CompLineupProps {
  comp: MetaComp;
  assets: DDragonAssets | null;
  unitItems: Map<string, string[]>;
  limit?: number;
  stars?: string[];
  shop?: string[];
}

export function CompLineup({ comp, assets, unitItems, limit, stars, shop }: CompLineupProps) {
  const sortedUnits = [...comp.units].sort((a, b) => {
    const aHas = unitItems.has(a) ? 1 : 0;
    const bHas = unitItems.has(b) ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const aCost = assets?.champions[a]?.tier ?? 1;
    const bCost = assets?.champions[b]?.tier ?? 1;
    return bCost - aCost;
  });

  return (
    <div className="hex-champ-row">
      {sortedUnits.slice(0, limit).map((unitId, idx) => {
        const cAsset = assets?.champions[unitId];
        const cost = cAsset?.tier ?? 1;
        const borderColor = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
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
          <div key={idx} className="hex-champ-tile" data-in-shop={shop?.includes(unitId)}>
            {stars?.includes(unitId) && <span className="hex-target-stars">★★★</span>}
            <GameTooltip
              data={{
                title: champName,
                subtitle: meta?.role || undefined,
                badge: `${cost}g`,
                badgeColor: borderColor,
                icon: portraitUrl,
                tags: meta?.traits,
                items: tooltipItems.length > 0 ? tooltipItems : undefined,
                ability: assets?.abilities[unitId],
              }}
            >
              <div className="hex-champ-frame" style={{ borderColor }}>
                {portraitUrl ? (
                  <img
                    src={portraitUrl}
                    alt={champName}
                    className="hex-champ-img"
                    loading="lazy"
                  />
                ) : (
                  <span className="hex-champ-fallback">{champName.slice(0, 2)}</span>
                )}
              </div>
            </GameTooltip>

            {buildItems.length > 0 && (
              <div className="hex-champ-items hex-comp-items">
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

            <div className="hex-champ-name" title={champName}>{champName}</div>
          </div>
        );
      })}
    </div>
  );
}

export function MetaCompRow({
  comp,
  displayName,
  assets,
  compact,
  copied,
  pinned,
  onPin,
  onCopyCode,
  expanded = false,
  onToggleExpand,
  overlay = false,
}: MetaCompRowProps) {
  const { t, locale } = useI18n();
  const games = comp.pick_count.toLocaleString(locale);
  const tier = rankedCompTier(comp);

  const unitItems = compItems(comp);
  const pinLabel = t(pinned ? "comps.unpin" : "comps.pin", { name: displayName });

  const boardTraitCounts: Record<string, number> = {};
  if (assets) {
    for (const u of comp.units) {
      const trs = assets.championMeta[u]?.traits ?? [];
      for (const tn of trs) {
        boardTraitCounts[tn] = (boardTraitCounts[tn] ?? 0) + 1;
      }
    }
  }

  const resolvedTraits = comp.traits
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
        minUnits > 0 ? Math.max(boardCount, minUnits) : boardCount > 0 ? boardCount : tierIdx;
      const style = eff?.style ?? 1;
      const breakpoints = (tMeta?.effects ?? []).map((e) => e.minUnits).filter((n) => n > 0);
      return { baseId, activeCount, style, breakpoints };
    })
    .sort((a, b) => (b.style !== a.style ? b.style - a.style : b.activeCount - a.activeCount));

  const detailId = `hex-comp-detail-${comp.cluster_id}`;
  const wrapRef = useRef<HTMLDivElement>(null);

  // Bring a freshly opened guide into view: the overlay drawer is short, so a comp near the
  // bottom would otherwise open entirely below the fold.
  useEffect(() => {
    if (expanded) scrollIntoViewSmooth(wrapRef.current, "start");
  }, [expanded]);

  return (
    <div ref={wrapRef} data-pinned={pinned} className={`hex-comp-wrap ${expanded ? "hex-comp-wrap-open" : ""}`}>
      <div
        className={`hex-comp-row ${onToggleExpand ? "hex-comp-row-clickable" : ""}`}
        onClick={(e) => {
          // Clicks on the copy button or other controls inside the row must not toggle it.
          if ((e.target as HTMLElement).closest("button, a, input, select")) return;
          onToggleExpand?.(comp);
        }}
      >
        <div className="hex-comp-tier" style={{ background: tier.color }}>
          {tier.letter}
        </div>

        <div className="hex-comp-info">
          <div className="hex-comp-title" title={displayName}>
            {displayName}
          </div>
          <div className="hex-comp-pills">
            <span className="hex-comp-lvl" title={comp.levelling}>{comp.levelling}</span>
            {!overlay && !compact && (
              <span className="hex-comp-mobile-games" title={games}>{t("comps.detail.games", { n: games })}</span>
            )}
          </div>
        </div>

        <div className="hex-comp-board">
          <div className="hex-trait-strip">
            {resolvedTraits.slice(0, compact ? 5 : 8).map((tr, idx) => {
              const tAsset = assets?.traits[tr.baseId];
              const imgUrl =
                assets && tAsset?.image?.full
                  ? hexAssetUrl(assets.version, "tft-trait", tAsset.image.full)
                  : null;
              const tName = tAsset?.name ?? cleanToken(tr.baseId);
              return (
                <GameTooltip key={idx} data={withFallbackDesc(
                  traitTooltipData({
                    name: tName,
                    iconUrl: imgUrl,
                    count: tr.activeCount,
                    breakpoints: tr.breakpoints,
                    meta: assets?.traitMeta[tr.baseId],
                  }),
                  tAsset?.description,
                )}>
                  <span className={`hex-trait-chip ${traitStyleClass(tr.style)}`}>
                    {imgUrl && <img src={imgUrl} alt="" className="hex-trait-icon" loading="lazy" />}
                    <span>{tr.activeCount}</span>
                  </span>
                </GameTooltip>
              );
            })}
          </div>

          <CompLineup comp={comp} assets={assets} unitItems={unitItems} limit={compact ? 6 : 9} />
        </div>

        <div className="hex-comp-stats">
          <div className="hex-comp-stat">
            <span
              className="hex-comp-avg"
              style={{
                color:
                  comp.avg_placement <= 4.25
                    ? "var(--status-ok)"
                    : comp.avg_placement <= 4.5
                      ? "var(--status-warn)"
                      : "var(--status-danger)",
              }}
            >
              {comp.avg_placement.toFixed(2)}
            </span>
            <span className="hex-comp-stat-lbl">{t("comps.avgPlace")}</span>
          </div>
          {!overlay && !compact && (
            <div className="hex-comp-stat hex-comp-games">
              <span title={games}>{games}</span>
              <span className="hex-comp-stat-lbl">{t("comps.games")}</span>
            </div>
          )}
          <button
            type="button"
            className="hex-comp-pin-btn"
            aria-pressed={pinned}
            aria-label={pinLabel}
            title={pinLabel}
            onClick={onPin}
          >
            <IconPin />
          </button>
          <button
            type="button"
            className={`hex-copy-code-btn ${copied ? "hex-copy-code-done" : ""}`}
            onClick={() => onCopyCode(comp)}
            disabled={!assets || !comp.units.some((unit) => assets.plannerCodes[unit])}
            aria-label={copied ? t("action.copied") : t("action.copyCode")}
            title={copied ? t("action.copied") : t("action.copyCode")}
          >
            {copied ? <IconCheck size={14} strokeWidth={2.5} /> : <IconCopy size={14} />}
          </button>
          {onToggleExpand && (
            <button
              type="button"
              className={`hex-comp-expand-btn ${expanded ? "open" : ""}`}
              onClick={() => onToggleExpand(comp)}
              aria-expanded={expanded}
              aria-controls={detailId}
              aria-label={expanded ? t("comps.detail.hide") : t("comps.detail.show")}
              title={expanded ? t("comps.detail.hide") : t("comps.detail.show")}
            >
              <IconChevronDown size={14} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
      {expanded && (
        <div id={detailId}>
          <MetaCompDetail comp={comp} assets={assets} unitItems={unitItems} overlay={overlay} />
        </div>
      )}
    </div>
  );
}
