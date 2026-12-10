import { useI18n } from "../../i18n";
import { CHAMPION_COST_COLORS } from "../../styles/colorTokens";
import { GameTooltip } from "../GameTooltip";
import { IconCheck, IconCopy } from "../icons";
import {
  cleanToken,
  getCompTier,
  hexAssetUrl,
  stripTags,
  type DDragonAssets,
  type MetaComp,
} from "./metaCompsUtils";

interface MetaCompRowProps {
  comp: MetaComp;
  assets: DDragonAssets | null;
  compact: boolean;
  copied: boolean;
  onCopyCode: (comp: MetaComp) => void;
}

function traitStyleClass(style: number): string {
  if (style === 6) return "hex-trait-unique";
  if (style >= 4) return "hex-trait-prismatic";
  if (style === 3) return "hex-trait-gold";
  if (style === 2) return "hex-trait-silver";
  return "hex-trait-bronze";
}

export function MetaCompRow({ comp, assets, compact, copied, onCopyCode }: MetaCompRowProps) {
  const { t } = useI18n();
  const tier = getCompTier(comp.avg_placement);

  const unitItems = new Map<string, string[]>();
  for (const b of comp.builds) {
    if (!unitItems.has(b.unit)) {
      unitItems.set(b.unit, b.items.slice(0, 3));
    }
  }

  const sortedUnits = [...comp.units].sort((a, b) => {
    const aHas = unitItems.has(a) ? 1 : 0;
    const bHas = unitItems.has(b) ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    const aCost = assets?.champions[a]?.tier ?? 1;
    const bCost = assets?.champions[b]?.tier ?? 1;
    return bCost - aCost;
  });

  const displayName = comp.name
    .split(",")
    .map((part) => {
      const tok = part.trim();
      return assets?.traits[tok]?.name ?? assets?.champions[tok]?.name ?? cleanToken(tok);
    })
    .join(" ");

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

  return (
    <div className="hex-comp-row" style={{ borderLeftColor: tier.color }}>
      <div className="hex-comp-tier" style={{ background: tier.color }}>
        {tier.letter}
      </div>

      <div className="hex-comp-info">
        <div className="hex-comp-title" title={displayName}>
          {displayName}
        </div>
        <div className="hex-comp-pills">
          <span className="hex-comp-lvl">{comp.levelling}</span>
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
            const bpText = tr.breakpoints.length > 0 ? `(${tr.breakpoints.join(" / ")})` : undefined;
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
                <span className={`hex-trait-chip ${traitStyleClass(tr.style)}`}>
                  {imgUrl && <img src={imgUrl} alt="" className="hex-trait-icon" loading="lazy" />}
                  <span>{tr.activeCount}</span>
                </span>
              </GameTooltip>
            );
          })}
        </div>

        <div className="hex-champ-row">
          {sortedUnits.slice(0, compact ? 6 : 9).map((unitId, idx) => {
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
        <button
          type="button"
          className={`hex-copy-code-btn ${copied ? "hex-copy-code-done" : ""}`}
          onClick={() => onCopyCode(comp)}
          disabled={!assets || Object.keys(assets.plannerCodes).length === 0}
          aria-label={copied ? t("action.copied") : t("action.copyCode")}
          title={copied ? t("action.copied") : t("action.copyCode")}
        >
          {copied ? <IconCheck size={14} strokeWidth={2.5} /> : <IconCopy size={14} />}
        </button>
      </div>
    </div>
  );
}
