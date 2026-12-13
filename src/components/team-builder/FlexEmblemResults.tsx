import { useMemo, useState } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import type { FlexResult } from "../../utils/flexEmblemSolver";
import { GameTooltip, type TooltipData } from "../GameTooltip";
import { cleanToken } from "../meta-comps/metaCompsUtils";
import { TraitChip, traitTooltipData, useTraitMeta } from "../TraitChip";
import { IconCheck, IconCopy, roleLabel } from "./teamBuilderControls";

type FlexSort = "score" | "level";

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
  hasMetaComps: boolean;
  onCopyUnits: (unitIds: string[]) => Promise<boolean>;
}

export function FlexEmblemResults({
  dataset,
  results,
  solving,
  hasMetaComps,
  onCopyUnits,
}: FlexEmblemResultsProps) {
  const { t } = useI18n();
  const traitMeta = useTraitMeta();
  const [sort, setSort] = useState<FlexSort>("score");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const sorted = useMemo(() => {
    if (!results) return null;
    const copy = results.slice();
    if (sort === "level") copy.sort((a, b) => a.level - b.level || b.score - a.score);
    else copy.sort((a, b) => b.score - a.score || a.level - b.level);
    return copy;
  }, [results, sort]);

  const handleCopy = async (r: FlexResult, key: string) => {
    if (!(await onCopyUnits(r.unitIds))) return;
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
  };

  if (sorted === null) {
    return (
      <div className="tb-main-stage">
        <div className="tb-state-box">
          <span className="hex-spinner" />
          <p className="tb-state-title">{t("flex.solving")}</p>
        </div>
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
              ["score", t("flex.sortScore")],
              ["level", t("flex.sortLevel")],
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

      {sorted.length === 0 ? (
        <div className="tb-state-box">
          <p className="tb-subtitle">{t("flex.noResults")}</p>
        </div>
      ) : (
        <div className={`tb-results-list ${solving ? "tb-results-stale" : ""}`}>
          {sorted.map((r, idx) => {
            const key = `${r.level}:${r.unitIds.join(",")}`;
            // Green only when the emblems actually lift breakpoints, not merely find a holder.
            const emblemOk = r.emblemsHeld === 0 || r.breakdown.emblems >= 60;
            const dmg = r.unitIds.length - r.tanks;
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
                  <span className="tb-score-sub">Lv.{r.level}</span>
                </div>

                <div className="tb-card-main">
                  <div className="tb-card-top">
                    <div className="tb-card-metrics">
                      <span className="tb-pill tb-pill-gold">Lv.{r.level}</span>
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
