import { GameTooltip, type TooltipData } from "../GameTooltip";
import { BuilderChampion, TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  BuilderMode,
  RemovalSuggestion,
  RoadmapStep,
  SolvedTeam,
  SortMode,
  SwapSuggestion,
} from "../../utils/teamBuilderSolver";
import { IconCheck, IconCopy, IconRoute, roleLabel } from "./teamBuilderControls";
import { EmblemHolderBadge } from "./EmblemHolderBadge";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import { TraitChip, traitTooltipData, useTraitMeta } from "../TraitChip";
import { useDDragonAssets } from "../meta-comps/metaCompsUtils";
import { useI18n } from "../../i18n";

interface TeamBuilderResultsProps {
  dataset: TeamBuilderDataset;
  mode: BuilderMode;
  level: number;
  tacticianSlot: boolean;
  currentSlots: number;
  solving: boolean;
  /** Filters changed since these results were built. */
  stale?: boolean;
  sortedResults: SolvedTeam[] | null;
  swaps: SwapSuggestion[];
  /** Owned units to drop when no board reaches the target; null when not computed. */
  removals: RemovalSuggestion[] | null;
  removalsLoading: boolean;
  targetTraits: number;
  sortMode: SortMode;
  copiedId: string | null;
  roadmaps: Record<string, RoadmapStep[]>;
  openRoadmapId: string | null;
  carrySet: Set<string>;
  includeSet: Set<string>;
  collabSet: Set<string>;
  onSortModeChange: (mode: SortMode) => void;
  onApplySwap: (sw: SwapSuggestion) => void;
  onApplyRemoval: (r: RemovalSuggestion) => void;
  /** Take the suggested board after a removal as-is. */
  onPickRemovalTeam: (team: SolvedTeam) => void;
  /** Rebuild with a lower trait target; absent where lowering it makes no sense. */
  onLowerTarget?: (target: number) => void;
  onToggleRoadmap: (team: SolvedTeam) => void;
  onCopyTeam: (team: SolvedTeam) => void;
}

export function TeamBuilderResults({
  dataset,
  mode,
  level,
  tacticianSlot,
  currentSlots,
  solving,
  stale = false,
  sortedResults,
  swaps,
  removals,
  removalsLoading,
  targetTraits,
  sortMode,
  copiedId,
  roadmaps,
  openRoadmapId,
  carrySet,
  includeSet,
  collabSet,
  onSortModeChange,
  onApplySwap,
  onApplyRemoval,
  onPickRemovalTeam,
  onLowerTarget,
  onToggleRoadmap,
  onCopyTeam,
}: TeamBuilderResultsProps) {
  const traitMeta = useTraitMeta();
  const assets = useDDragonAssets();
  const { t } = useI18n();
  const goalMetCount = sortedResults?.filter((t) => t.meetsGoal).length ?? 0;
  const traitGoal = mode !== "collab";
  const bestTraits = sortedResults?.reduce((m, t) => Math.max(m, t.activeTraitCount), 0) ?? 0;
  const noTeamFits =
    traitGoal && !solving && sortedResults !== null && sortedResults.length > 0 && goalMetCount === 0;
  /** Hover card for a champion portrait: cost, tier, role, traits, ability. */
  const unitTooltip = (u: BuilderChampion, isCarry = carrySet.has(u.id)): TooltipData => {
    const r = roleLabel(u.role, isCarry);
    const traitList = u.allTraits
      .map((tid) => dataset.traits[tid]?.name)
      .filter((x): x is string => Boolean(x));
    const descParts = [
      `${t("tbr.role")}: ${r.name}`,
      `${t("tbr.tierScore")}: ${u.tierScore}/100${
        u.avgPlace != null ? ` · ${t("tbr.avgPlace")} ${u.avgPlace.toFixed(2)}` : ""
      }${u.top4Rate != null ? ` · Top4 ${(u.top4Rate * 100).toFixed(0)}%` : ""}`,
    ];
    if (u.unlockable && u.unlockCondition) {
      descParts.push(`${t("tbr.unlock")}: ${u.unlockCondition}`);
    }
    return {
      title: u.name,
      subtitle: `${u.cost} ${t("tbr.gold")}`,
      badge: `Tier ${u.tier}`,
      badgeColor: META_TIER_COLORS[u.tier] ?? "var(--meta-d)",
      icon: u.imageUrl || null,
      tags: traitList,
      description: descParts.join("\n"),
      ability: assets?.abilities[u.id],
    };
  };

  // Smeech unlocks at 9 traits, so its target never drops below that.
  const lowerTargetTo = mode === "smeech" ? Math.max(9, bestTraits) : bestTraits;
  const lowerTarget =
    onLowerTarget && bestTraits > 0 && lowerTargetTo < targetTraits ? lowerTargetTo : null;

  return (
    <div className="tb-main-stage">
      {/* Swap Suggestions */}
      {swaps.length > 0 && (
        <div className="tb-swap-panel">
          <h3 className="tb-swap-title" title={t("tbr.quickOneUnitSwaps")}>{t("tbr.quickOneUnitSwaps")}</h3>
          <div className="tb-swap-grid">
            {swaps.map((sw, idx) => (
              <div key={idx} className="tb-swap-card">
                <div className="tb-swap-pair">
                  {sw.remove.map((u) => (
                    <NamedUnit
                      key={u.id}
                      unit={u}
                      variant="drop"
                      label={t("tbr.dropUnit", { name: u.name })}
                      tooltip={unitTooltip(u)}
                    />
                  ))}
                  <span className="tb-hint-text" aria-hidden="true">→</span>
                  {sw.add.map((u) => (
                    <NamedUnit
                      key={u.id}
                      unit={u}
                      variant="add"
                      label={t("tbr.buyUnit", { name: u.name })}
                      tooltip={unitTooltip(u)}
                    />
                  ))}
                  <span className="tb-count-pill">{sw.resultingTraits} {t("tbr.traits")}</span>
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => onApplySwap(sw)}
                >
                  {t("tbr.useThisTeam")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {noTeamFits && (
        <FixSuggestions
          targetTraits={targetTraits}
          bestTraits={bestTraits}
          removals={removals}
          removalsLoading={removalsLoading}
          carrySet={carrySet}
          includeSet={includeSet}
          lowerTarget={lowerTarget}
          onPickRemovalTeam={onPickRemovalTeam}
          onApplyRemoval={onApplyRemoval}
          onLowerTarget={onLowerTarget}
          unitTooltip={unitTooltip}
        />
      )}

      {/* Results Header & List */}
      {sortedResults !== null && (
        <>
          <div className="tb-results-bar">
            <div className="tb-results-meta">
              <strong>{sortedResults.length} {t("tbr.teams")}</strong>
              <span>·</span>
              <span>
                {mode === "smeech"
                  ? t("tbr.unlockSmeech")
                  : mode === "ladder"
                  ? t("tbr.traitLadder")
                  : t("tbr.collabBuilder")}
              </span>
              <span>·</span>
              <span>
                Lv.{level}
                {mode === "ladder" && tacticianSlot ? t("tbr.1Slot", { currentSlots }) : ""}
              </span>
              <span>·</span>
              <span>
                {goalMetCount}/{sortedResults.length} {t("tbr.teamsMeetTheGoal")}
              </span>
              {dataset.hasLiveTiers && (
                <>
                  <span>·</span>
                  <span>{t("tbr.scoredByMetatftRanked")}</span>
                </>
              )}
            </div>

            <div className="tb-seg-group" role="group" aria-label={t("tbr.sortResults")}>
              {(
                [
                  ["total", t("tbr.totalScore")],
                  ["tier", t("tbr.unitTier")],
                  ["traits", t("tbr.traits2")],
                ] as [SortMode, string][]
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={sortMode === val}
                  className={`tb-seg-btn ${sortMode === val ? "tb-seg-btn-active" : ""}`}
                  onClick={() => onSortModeChange(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {sortedResults.length === 0 ? (
            <div className="tb-state-box">
              <p className="tb-state-title" title={t("tbr.noTeamSatisfiesEvery")}>{t("tbr.noTeamSatisfiesEvery")}</p>
              <span>
                {t("tbr.tryFewerTankDamage")}
              </span>
            </div>
          ) : (
            <div className={`tb-results-list ${stale ? "tb-results-stale" : ""}`}>
              {sortedResults.map((team, idx) => {
                const tb = team.tierBreakdown;
                const breakdownParts = (["S", "A", "B", "C", "D"] as const)
                  .filter((k) => tb[k] > 0)
                  .map((k) => `${tb[k]}${k}`)
                  .join(" · ");
                const roadmapSteps = roadmaps[team.id];
                const isRoadmapOpen = openRoadmapId === team.id;

                return (
                  <article key={team.id} className={`tb-card tb-card-hex tb-card-accent-${team.grade}`}>
                    <div className="tb-score-rail">
                      <span className="tb-rank-num">#{idx + 1}</span>
                      <span className={`tb-monogram tb-grade-${team.grade}`}>{team.grade}</span>
                      <span className="tb-score-num">{team.totalScore}</span>
                      <span
                        className="tb-score-sub"
                        title={`${t("tbr.metatftTierScore")}: ${team.tierScore} (${breakdownParts})`}
                      >
                        Tier {team.tierScore}
                      </span>
                    </div>

                    <div className="tb-card-main">
                      <div className="tb-card-top">
                        <div className="tb-card-metrics">
                          <span className={`tb-pill ${team.meetsGoal ? "tb-pill-ok" : "tb-pill-warn"}`}>
                            {mode === "collab"
                              ? `${team.collabCount} Collab · ${team.activeTraitCount} ${t("tbr.traits")}`
                              : team.meetsGoal
                              ? `${team.activeTraitCount} ${t("tbr.traits")}${
                                  mode === "smeech" && team.activeTraitCount >= 9
                                    ? t("tbr.smeechUnlocked")
                                    : t("tbr.targetMet")
                                }`
                              : `${team.activeTraitCount}/${targetTraits} ${t("tbr.traitsNoFit")}`}
                          </span>
                          <span
                            className="tb-tier-summary"
                            title={t("tbr.metatftRankedTierOf")}
                          >
                            {breakdownParts}
                          </span>
                          <span className="tb-pill">
                            {team.tankCount}T · {team.dameCount}D
                          </span>
                          {mode === "collab" && level >= 8 && (
                            <span className={`tb-pill ${team.hasMainTank4Plus ? "tb-pill-gold" : "tb-pill-warn"}`}>
                              {team.hasMainTank4Plus ? "Tank 4+g" : t("tbr.no4GTank")}
                            </span>
                          )}
                          <span className="tb-pill">{team.totalGold}g</span>
                          {team.unlockCount > 0 && (
                            <span className="tb-pill tb-pill-warn">{team.unlockCount} {t("tbr.locked")}</span>
                          )}
                        </div>

                        <div className="tb-card-actions">
                          {mode === "ladder" && (
                            <button
                              type="button"
                              className="tb-btn tb-btn-sm"
                              onClick={() => onToggleRoadmap(team)}
                            >
                              <IconRoute />
                              <span>{isRoadmapOpen ? t("tbr.hideRoadmap") : t("tbr.roadmapLv310")}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm"
                            onClick={() => onCopyTeam(team)}
                          >
                            {copiedId === team.id ? <IconCheck /> : <IconCopy />}
                            <span>{copiedId === team.id ? t("tbr.copied") : t("tbr.copyCode")}</span>
                          </button>
                        </div>
                      </div>

                      <div className="tb-board">
                        {team.units.map((u) => {
                          const isCarry = carrySet.has(u.id);
                          const isOwned = includeSet.has(u.id);
                          const isCollab = collabSet.has(u.id);
                          const r = roleLabel(u.role, isCarry);
                          const tooltipData = unitTooltip(u, isCarry);

                          return (
                            <GameTooltip key={u.id} data={tooltipData}>
                              <div className={`tb-unit ${isOwned ? "tb-unit-owned" : ""}`}>
                                <div
                                  className={`tb-unit-frame tb-cost-${Math.min(u.cost, 5)} ${
                                    isCollab ? "tb-unit-collab-ring" : ""
                                  }`}
                                >
                                  {u.imageUrl && (
                                    <img
                                      src={u.imageUrl}
                                      alt={`${u.name} (${u.cost} ${t("tbr.gold")}, Tier ${u.tier})`}
                                      className="tb-unit-img"
                                      loading="lazy"
                                    />
                                  )}
                                  <span className={`tb-unit-tier tb-utier-${u.tier}`}>{u.tier}</span>
                                  <span className={`tb-unit-role ${r.cls}`}>{r.short}</span>
                                  {u.unlockable && (
                                    <span className="tb-unit-flag" aria-label={t("tbr.unitMustBeUnlocked")}>
                                      🔒
                                    </span>
                                  )}
                                  {team.starIds.includes(u.id) && (
                                    <span className="tb-unit-stars" role="img" title={t("tb.starUnit")} aria-label={t("tb.starUnit")}>
                                      3★
                                    </span>
                                  )}
                                  <EmblemHolderBadge
                                    dataset={dataset}
                                    holders={team.emblemHolders.filter((h) => h.unitId === u.id)}
                                  />
                                </div>
                                <span className="tb-unit-name" title={u.name}>{u.name}</span>
                              </div>
                            </GameTooltip>
                          );
                        })}
                      </div>

                      <div className="tb-traits-row">
                        {team.activeTraits.map((at) => (
                          <TraitChip
                            key={at.trait.id}
                            iconUrl={at.trait.imageUrl}
                            count={at.count}
                            name={at.trait.name}
                            style={Math.min(5, Math.max(1, at.style))}
                            tooltip={traitTooltipData({
                              name: at.trait.name,
                              iconUrl: at.trait.imageUrl,
                              count: at.count,
                              breakpoints: at.trait.breakpoints,
                              meta: traitMeta?.[at.trait.id],
                              extra: at.nextBreakpoint
                                ? `${t("tbr.nextBreakpoint")}: ${at.nextBreakpoint}`
                                : undefined,
                            })}
                          />
                        ))}
                      </div>

                      {mode === "ladder" && isRoadmapOpen && roadmapSteps && (
                        <div className="tb-roadmap">
                          {roadmapSteps.map((step) => (
                            <div
                              key={step.level}
                              className={`tb-roadmap-row ${
                                step.level === level ? "tb-roadmap-row-current" : ""
                              }`}
                            >
                              <div className="tb-roadmap-lv">
                                Lv.{step.level} · {step.activeTraitCount} {t("tbr.traits")}
                              </div>
                              <div className="tb-roadmap-units">
                                {step.units.map((u) => (
                                  <div
                                    key={u.id}
                                    className={`tb-roadmap-unit tb-cost-${Math.min(u.cost, 5)} ${
                                      step.addedIds.has(u.id) ? "tb-roadmap-unit-add" : ""
                                    } ${step.tempIds.has(u.id) ? "tb-roadmap-unit-temp" : ""}`}
                                    title={`${u.name} (${u.cost}g · Tier ${u.tier})${
                                      step.tempIds.has(u.id) ? t("tbr.temporaryHolder") : ""
                                    }`}
                                  >
                                    {u.imageUrl && (
                                      <img
                                        src={u.imageUrl}
                                        alt={u.name}
                                        className="tb-unit-img"
                                        loading="lazy"
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {sortedResults === null && !solving && (
        <div className="tb-state-box">
          <p className="tb-state-title" title={t("tbr.readyToBuildTeams")}>{t("tbr.readyToBuildTeams")}</p>
          <span>
            {t("tbr.pickAModeOn")}
            <strong>{t("tbr.captureBoard")}</strong>
            {t("tbr.orPasteATeam")}
            <strong>{t("tbr.buildTeams")}</strong>
            {t("tbr.toSeeTheTop")}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Shown when no board reaches the trait target: one clickable card per way out.
 * Clicking a card takes its board; the units to sell and to buy are shown with portraits and names.
 */
function FixSuggestions({
  targetTraits,
  bestTraits,
  removals,
  removalsLoading,
  carrySet,
  includeSet,
  lowerTarget,
  onPickRemovalTeam,
  onApplyRemoval,
  onLowerTarget,
  unitTooltip,
}: {
  targetTraits: number;
  bestTraits: number;
  removals: RemovalSuggestion[] | null;
  removalsLoading: boolean;
  carrySet: Set<string>;
  includeSet: Set<string>;
  lowerTarget: number | null;
  onPickRemovalTeam: (team: SolvedTeam) => void;
  onApplyRemoval: (r: RemovalSuggestion) => void;
  onLowerTarget?: (target: number) => void;
  unitTooltip: (u: BuilderChampion) => TooltipData;
}) {
  const { t } = useI18n();
  const kept = (u: BuilderChampion) => carrySet.has(u.id) || includeSet.has(u.id);
  const list = removals ?? [];

  return (
    <section className="tb-fix-panel" aria-labelledby="tb-fix-title">
      <div className="tb-fix-head">
        <h3 id="tb-fix-title" className="tb-fix-title">
          {t("tbr.fixTitle", { targetTraits, bestTraits })}
        </h3>
        <span className="tb-hint-text">
          {removalsLoading
            ? t("tbr.tryingWithoutEachCaptured")
            : list.length > 0
            ? t("tbr.fixHint")
            : includeSet.size > 0 && removals !== null
            ? t("tbr.droppingCapturedUnitsDoes")
            : t("tbr.fixHintNoDrop")}
        </span>
      </div>

      {list.length > 0 && (
        <div className="tb-fix-list">
          {list.map((r) => {
            const board = r.team
              ? [...r.team.units].sort(
                  (a, b) => Number(kept(b)) - Number(kept(a)) || b.cost - a.cost
                )
              : [];
            const buy = board.filter((u) => !kept(u));
            const pick = () => (r.team ? onPickRemovalTeam(r.team) : onApplyRemoval(r));
            return (
              <div
                key={r.remove.map((u) => u.id).join("|")}
                className={`tb-fix-card ${r.meetsGoal ? "tb-fix-card-ok" : ""}`}
              >
                <button
                  type="button"
                  className="tb-fix-card-main"
                  onClick={pick}
                  title={t("tbr.pickThisTeamTip")}
                >
                  <span className="tb-fix-step">
                    <span className="tb-fix-step-label tb-fix-sell">{t("tbr.fixSell")}</span>
                    <span className="tb-fix-units">
                      {r.remove.map((u) => (
                        <NamedUnit
                          key={u.id}
                          unit={u}
                          variant="drop"
                          label={t("tbr.dropUnit", { name: u.name })}
                          tooltip={unitTooltip(u)}
                        />
                      ))}
                    </span>
                  </span>
                  {buy.length > 0 && (
                    <span className="tb-fix-step">
                      <span className="tb-fix-step-label tb-fix-buy">
                        {t("tbr.fixBuy", { count: buy.length })}
                      </span>
                      <span className="tb-fix-units">
                        {buy.map((u) => (
                          <NamedUnit
                            key={u.id}
                            unit={u}
                            variant="add"
                            label={t("tbr.buyUnit", { name: u.name })}
                            tooltip={unitTooltip(u)}
                          />
                        ))}
                      </span>
                    </span>
                  )}
                  <span className="tb-fix-result">
                    <span className={`tb-pill ${r.meetsGoal ? "tb-pill-ok" : "tb-pill-warn"}`}>
                      {r.reachableTraits}/{targetTraits} {t("tbr.traits")}
                    </span>
                    <span className="tb-fix-cta">
                      <IconCheck />
                      {t("tbr.fixUse")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className="tb-fix-alt"
                  onClick={() => onApplyRemoval(r)}
                  title={t("tbr.dropRebuildTip")}
                >
                  {t("tbr.dropRebuild")}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {lowerTarget !== null && onLowerTarget && (
        <div className="tb-fix-other">
          <button type="button" className="tb-btn tb-btn-sm" onClick={() => onLowerTarget(lowerTarget)}>
            {t("tbr.fixLowerTarget", { target: lowerTarget })}
          </button>
        </div>
      )}
    </section>
  );
}

/** Champion portrait with its name below and the champion's hover card, for suggestion cards. */
function NamedUnit({
  unit,
  variant,
  label,
  tooltip,
}: {
  unit: BuilderChampion;
  variant: "drop" | "add";
  label: string;
  tooltip: TooltipData;
}) {
  return (
    <GameTooltip data={tooltip}>
      <span className="tb-named-unit">
        <MiniUnit unit={unit} variant={variant} label={label} />
        <span className="tb-named-unit-name" aria-hidden="true">
          {unit.name}
        </span>
      </span>
    </GameTooltip>
  );
}

/** Small champion portrait for suggestion cards: dropped, kept, or newly bought. */
function MiniUnit({
  unit,
  variant,
  label,
}: {
  unit: BuilderChampion;
  variant: "drop" | "keep" | "add";
  label: string;
}) {
  return (
    <span
      className={`tb-mini-unit tb-cost-${Math.min(unit.cost, 5)} tb-mini-unit-${variant}`}
      role="img"
      aria-label={label}
    >
      {unit.imageUrl ? (
        <img src={unit.imageUrl} alt="" className="tb-unit-img" loading="lazy" />
      ) : (
        <span className="tb-mini-unit-fallback">{unit.name.slice(0, 2)}</span>
      )}
    </span>
  );
}
