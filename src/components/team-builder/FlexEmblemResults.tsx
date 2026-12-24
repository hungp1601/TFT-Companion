import { useMemo, useState, type ReactNode } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import type { FlexResult } from "../../utils/flexEmblemSolver";
import { GameTooltip, type TooltipData } from "../GameTooltip";
import { cleanToken, useDDragonAssets } from "../meta-comps/metaCompsUtils";
import { TraitChip, traitTooltipData, useTraitMeta } from "../TraitChip";
import { IconCheck, IconCopy, roleLabel } from "./teamBuilderControls";
import { EmblemHolderBadge } from "./EmblemHolderBadge";

type FlexSort = "score" | "tier" | "traits";

const TIER_ORDER = ["S", "A", "B", "C", "D"] as const;

/** Board facts shown the same way as the other builder modes' cards. */
function boardStats(r: FlexResult, dataset: TeamBuilderDataset) {
  let gold = 0;
  let tierSum = 0;
  let n = 0;
  const tiers: Record<string, number> = {};
  for (const id of r.unitIds) {
    const u = dataset.championById[id];
    if (!u) continue;
    n++;
    gold += u.cost;
    tierSum += u.tierScore;
    tiers[u.tier] = (tiers[u.tier] ?? 0) + 1;
  }
  return {
    gold,
    tierScore: n ? Math.round(tierSum / n) : 0,
    breakdown: TIER_ORDER.filter((k) => tiers[k]).map((k) => `${tiers[k]}${k}`).join(" · "),
    activeTraits: r.traits.filter((tl) => tl.tierIdx >= 0).length,
  };
}

function compDisplayName(name: string, dataset: TeamBuilderDataset): string {
  return name
    .split(",")
    .map((part) => {
      const tok = part.trim();
      const base = tok.lastIndexOf("_") > 0 ? tok.slice(0, tok.lastIndexOf("_")) : tok;
      return (
        dataset.traits[tok]?.name ??
        dataset.traits[base]?.name ??
        dataset.championById[tok]?.name ??
        cleanToken(tok)
      );
    })
    .join(" ");
}

interface FlexEmblemResultsProps {
  dataset: TeamBuilderDataset;
  results: FlexResult[] | null;
  solving: boolean;
  /** Filters changed since these results were built. */
  stale?: boolean;
  hasMetaComps: boolean;
  /** Shown above the boards. */
  notice?: ReactNode;
  onCopyUnits: (unitIds: string[]) => Promise<boolean>;
}

export function FlexEmblemResults({
  dataset,
  results,
  solving,
  stale = false,
  hasMetaComps,
  notice,
  onCopyUnits,
}: FlexEmblemResultsProps) {
  const { t } = useI18n();
  const traitMeta = useTraitMeta();
  const assets = useDDragonAssets();
  const [sort, setSort] = useState<FlexSort>("score");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const stats = useMemo(
    () => new Map((results ?? []).map((r) => [r, boardStats(r, dataset)])),
    [results, dataset]
  );
  const sorted = useMemo(() => {
    if (!results) return null;
    const copy = results.slice();
    const st = (r: FlexResult) => stats.get(r)!;
    if (sort === "tier") copy.sort((a, b) => st(b).tierScore - st(a).tierScore || b.score - a.score);
    else if (sort === "traits") copy.sort((a, b) => st(b).activeTraits - st(a).activeTraits || b.score - a.score);
    else copy.sort((a, b) => b.score - a.score || a.level - b.level);
    return copy;
  }, [results, sort, stats]);

  const handleCopy = async (r: FlexResult, key: string) => {
    if (!(await onCopyUnits(r.unitIds))) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
  };

  if (sorted === null) {
    return (
      <div className="tb-main-stage">
        {solving ? (
          <div className="tb-state-box">
            <span className="hex-spinner" />
            <p className="tb-state-title">{t("flex.solving")}</p>
          </div>
        ) : (
          <div className="tb-state-box">
            <p className="tb-state-title">{t("tbr.readyToBuildTeams")}</p>
            <span>
              {t("flex.readyHintBefore")}
              <strong>{t("tbr.buildTeams")}</strong>
              {t("flex.readyHintAfter")}
            </span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="tb-main-stage">
      <div className="tb-results-bar">
        <div className="tb-results-meta">
          <strong>{t("flex.resultsCount").replace("{n}", String(sorted.length))}</strong>
          <span>·</span>
          <span>{t("flex.title")}</span>
          {sorted[0] && (
            <>
              <span>·</span>
              <span>Lv.{sorted[0].level}</span>
            </>
          )}
          {solving && (
            <>
              <span>·</span>
              <span>{t("flex.solving")}</span>
            </>
          )}
          {!hasMetaComps && (
            <>
              <span>·</span>
              <span className="tb-hint-text">{t("flex.noMetaHint")}</span>
            </>
          )}
        </div>
        <div className="tb-seg-group" role="group" aria-label={t("comps.sortLabel")}>
          {(
            [
              ["score", t("tbr.totalScore")],
              ["tier", t("tbr.unitTier")],
              ["traits", t("tbr.traits2")],
            ] as const
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              aria-pressed={sort === val}
              className={`tb-seg-btn ${sort === val ? "tb-seg-btn-active" : ""}`}
              onClick={() => setSort(val)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {notice}
      {sorted.length === 0 ? (
        <div className="tb-state-box">
          <p className="tb-subtitle">{t("flex.noResults")}</p>
        </div>
      ) : (
        <div className={`tb-results-list ${solving || stale ? "tb-results-stale" : ""}`}>
          {sorted.map((r, idx) => {
            const key = `${r.level}:${r.unitIds.join(",")}`;
            // Green only when the emblems actually lift breakpoints, not merely find a holder.
            const emblemOk = r.emblemsHeld === 0 || r.breakdown.emblems >= 60;
            const dmg = r.unitIds.length - r.tanks;
            const st = stats.get(r)!;
            const matchLabel = r.metaMatch && t("flex.metaMatch", {
              name: compDisplayName(r.metaMatch.name, dataset),
              tier: r.metaMatch.tier,
              n: r.metaMatch.overlap,
            });
            return (
              <article key={key} className={`tb-card tb-card-hex tb-card-accent-${r.grade}`}>
                <div className="tb-score-rail">
                  <span className="tb-rank-num">#{idx + 1}</span>
                  <span className={`tb-monogram tb-grade-${r.grade}`}>{r.grade}</span>
                  <span className="tb-score-num">{r.score}</span>
                  <span className="tb-score-sub" title={`${t("tbr.metatftTierScore")}: ${st.tierScore} (${st.breakdown})`}>
                    Tier {st.tierScore}
                  </span>
                </div>

                <div className="tb-card-main">
                  <div className="tb-card-top">
                    <div className="tb-card-metrics">
                      {/* Neutral: Flex has no trait target, and green means "target met" elsewhere. */}
                      <span className="tb-pill">
                        {st.activeTraits} {t("tbr.traits")}
                      </span>
                      <span className="tb-tier-summary" title={t("tbr.metatftRankedTierOf")}>
                        {st.breakdown}
                      </span>
                      {r.emblemsHeld > 0 && (
                        <span className={`tb-pill ${emblemOk ? "tb-pill-ok" : "tb-pill-warn"}`}>
                          {t("flex.emblemsUsed")
                            .replace("{used}", String(r.emblemsUsed))
                            .replace("{held}", String(r.emblemsHeld))}
                        </span>
                      )}
                      <span className="tb-pill">
                        {r.tanks}T · {dmg}D
                      </span>
                      <span className="tb-pill">{st.gold}g</span>
                      {r.unlocks > 0 && (
                        <span className="tb-pill tb-pill-warn" title={t("flex.unlocksTip")}>
                          {t("flex.unlocksCount", { count: r.unlocks })}
                        </span>
                      )}
                      {matchLabel && (
                        <span className="tb-pill" title={`${t("flex.metaMatchTip")} · ${matchLabel}`}>
                          {matchLabel}
                        </span>
                      )}
                    </div>
                    <div className="tb-card-actions">
                      <button type="button" className="tb-btn tb-btn-sm" onClick={() => void handleCopy(r, key)}>
                        {copiedKey === key ? <IconCheck /> : <IconCopy />}
                        <span>{copiedKey === key ? t("action.copied") : t("flex.copyCode")}</span>
                      </button>
                    </div>
                  </div>

                  <div className="tb-board">
                    {r.unitIds.map((id) => {
                      const u = dataset.championById[id];
                      if (!u) return null;
                      const isCarry = id === r.carryId;
                      const role = roleLabel(u.role, isCarry);
                      const tip: TooltipData = {
                        title: u.name,
                        subtitle: t("flex.unitSubtitle", { cost: u.cost, dmg: u.damageType.toUpperCase() }),
                        badge: `Tier ${u.tier}`,
                        badgeColor: META_TIER_COLORS[u.tier] ?? "var(--meta-d)",
                        icon: u.imageUrl || null,
                        tags: u.allTraits
                          .map((tid) => dataset.traits[tid]?.name)
                          .filter((x): x is string => Boolean(x)),
                        description: `${role.name}\n${t("flex.tierScore")}: ${u.tierScore}/100${
                          u.avgPlace != null ? ` · ${t("flex.avgPlace")} ${u.avgPlace.toFixed(2)}` : ""
                        }${u.unlockable && u.unlockCondition ? `\n${t("flex.unlockCond", { cond: u.unlockCondition })}` : ""}`,
                        ability: assets?.abilities[id],
                      };
                      return (
                        <GameTooltip key={id} data={tip}>
                          <div className="tb-unit">
                            <div className={`tb-unit-frame tb-cost-${Math.min(u.cost, 5)}`}>
                              {u.imageUrl && (
                                <img
                                  src={u.imageUrl}
                                  alt={t("flex.unitAlt", { name: u.name, cost: u.cost, tier: u.tier })}
                                  className="tb-unit-img"
                                  loading="lazy"
                                />
                              )}
                              <span className={`tb-unit-tier tb-utier-${u.tier}`}>{u.tier}</span>
                              <span className={`tb-unit-role ${role.cls}`}>{role.short}</span>
                              {u.unlockable && (
                                <span className="tb-unit-flag" aria-label={t("flex.unitMustUnlock")}>
                                  🔒
                                </span>
                              )}
                              {r.starIds.includes(id) && (
                                <span className="tb-unit-stars" role="img" title={t("tb.starUnit")} aria-label={t("tb.starUnit")}>
                                  3★
                                </span>
                              )}
                              <EmblemHolderBadge
                                dataset={dataset}
                                holders={r.emblemHolders.filter((h) => h.unitId === id)}
                              />
                            </div>
                            <span className="tb-unit-name" title={u.name}>{u.name}</span>
                          </div>
                        </GameTooltip>
                      );
                    })}
                  </div>

                  <div className="tb-traits-row">
                    {r.traits.map((tl) => {
                      const tr = dataset.traits[tl.id];
                      if (!tr) return null;
                      const tip = traitTooltipData({
                        name: tr.name,
                        iconUrl: tr.imageUrl,
                        count: tl.count,
                        breakpoints: tr.breakpoints,
                        meta: traitMeta?.[tl.id],
                        extra: tl.emblems ? t("flex.extraEmblems", { count: tl.emblems, emblem: t("flex.emblemShort") }) : undefined,
                      });
                      return (
                        <TraitChip
                          key={tl.id}
                          iconUrl={tr.imageUrl}
                          count={tl.count}
                          name={tr.name}
                          style={tl.tierIdx >= 0 ? tl.style : 0}
                          tooltip={tip}
                        >
                          {tl.emblems > 0 && <span className="tb-trait-emblem">+{tl.emblems}</span>}
                        </TraitChip>
                      );
                    })}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
