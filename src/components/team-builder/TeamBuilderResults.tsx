import { GameTooltip, type TooltipData } from "../GameTooltip";
import { TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  BuilderMode,
  RemovalSuggestion,
  RoadmapStep,
  SolvedTeam,
  SortMode,
  SwapSuggestion,
} from "../../utils/teamBuilderSolver";
import { IconCheck, IconCopy, IconRoute, roleLabel } from "./teamBuilderControls";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import { TraitChip, traitTooltipData, useTraitMeta } from "../TraitChip";

interface TeamBuilderResultsProps {
  dataset: TeamBuilderDataset;
  mode: BuilderMode;
  level: number;
  tacticianSlot: boolean;
  currentSlots: number;
  solving: boolean;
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
  onToggleRoadmap,
  onCopyTeam,
}: TeamBuilderResultsProps) {
  const traitMeta = useTraitMeta();
  const goalMetCount = sortedResults?.filter((t) => t.meetsGoal).length ?? 0;
  const traitGoal = mode !== "collab";
  const bestTraits = sortedResults?.reduce((m, t) => Math.max(m, t.activeTraitCount), 0) ?? 0;
  const noTeamFits =
    traitGoal && !solving && sortedResults !== null && sortedResults.length > 0 && goalMetCount === 0;

  return (
    <div className="tb-main-stage">
      {/* Swap Suggestions */}
      {swaps.length > 0 && (
        <div className="tb-swap-panel">
          <h3 className="tb-swap-title">Gợi ý đổi 1 tướng nhanh từ sân hiện tại</h3>
          <div className="tb-swap-grid">
            {swaps.map((sw, idx) => (
              <div key={idx} className="tb-swap-card">
                <div className="tb-swap-pair">
                  {sw.remove.map((u) => (
                    <span key={u.id} style={{ color: "var(--status-danger)" }}>
                      −{u.name}
                    </span>
                  ))}
                  <span className="tb-hint-text">→</span>
                  {sw.add.map((u) => (
                    <span key={u.id} style={{ color: "var(--status-ok)", fontWeight: 600 }}>
                      +{u.name}
                    </span>
                  ))}
                  <span className="tb-count-pill">{sw.resultingTraits} tộc</span>
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => onApplySwap(sw)}
                >
                  Dùng đội này
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {noTeamFits && (
        <div className="tb-goal-warning" role="status">
          <p className="tb-goal-warning-title">
            Không phù hợp: không có đội hình nào đạt {targetTraits} tộc hệ
          </p>
          <span>
            Với các điều kiện hiện tại, đội tốt nhất chỉ bật được {bestTraits}/{targetTraits} tộc hệ. Các đội
            bên dưới chưa đạt yêu cầu. Thử bỏ bớt tướng đã bắt, giảm mốc tộc, thêm Ấn hoặc nới điều kiện
            nâng cao.
          </span>
        </div>
      )}

      {noTeamFits && (removalsLoading || (removals && removals.length > 0)) && (
        <div className="tb-swap-panel">
          <h3 className="tb-swap-title">Gợi ý loại bỏ tướng đã bắt</h3>
          {removalsLoading ? (
            <span className="tb-hint-text">Đang thử bỏ từng tướng đã bắt…</span>
          ) : (
            <div className="tb-swap-grid">
              {removals!.map((r) => (
                <div key={r.remove.map((u) => u.id).join("|")} className="tb-swap-card">
                  <div className="tb-swap-pair">
                    {r.remove.map((u) => (
                      <span key={u.id} style={{ color: "var(--status-danger)" }}>
                        −{u.name}
                      </span>
                    ))}
                    <span className="tb-hint-text">→</span>
                    <span className={`tb-pill ${r.meetsGoal ? "tb-pill-ok" : "tb-pill-warn"}`}>
                      {r.reachableTraits}/{targetTraits} tộc{r.meetsGoal ? " · Đạt mốc" : ""}
                    </span>
                  </div>
                  <button type="button" className="tb-btn tb-btn-sm" onClick={() => onApplyRemoval(r)}>
                    Bỏ & ghép lại
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {noTeamFits && !removalsLoading && removals !== null && removals.length === 0 && (
        <span className="tb-hint-text">
          Bỏ bớt tướng đã bắt cũng không giúp đạt thêm tộc hệ: hãy giảm mốc tộc hoặc thêm Ấn.
        </span>
      )}

      {/* Results Header & List */}
      {sortedResults !== null && (
        <>
          <div className="tb-results-bar">
            <div className="tb-results-meta">
              <strong>{sortedResults.length} đội hình</strong>
              <span>·</span>
              <span>
                {mode === "smeech" ? "Mở khóa Smeech" : mode === "ladder" ? "Thứ Hạng Tộc Hệ" : "Ghép Collab"}
              </span>
              <span>·</span>
              <span>
                Lv.{level}
                {mode === "ladder" && tacticianSlot ? ` (+1 ô = ${currentSlots})` : ""}
              </span>
              <span>·</span>
              <span>
                {goalMetCount}/{sortedResults.length} đội đạt mục tiêu
              </span>
              {dataset.hasLiveTiers && (
                <>
                  <span>·</span>
                  <span>Chấm điểm theo Tier MetaTFT Ranked</span>
                </>
              )}
            </div>

            <div className="tb-seg-group" role="group" aria-label="Sắp xếp kết quả">
              {(
                [
                  ["total", "Điểm tổng"],
                  ["tier", "Tier tướng"],
                  ["traits", "Số tộc"],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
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
              <p className="tb-state-title">Không tìm thấy đội hình thỏa mãn toàn bộ điều kiện</p>
              <span>
                Thử giảm yêu cầu Tank/Dame, nới lỏng giới hạn giá tướng hoặc bỏ bớt tướng trong danh sách Không dùng.
              </span>
            </div>
          ) : (
            <div className="tb-results-list">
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
                        title={`Điểm Tier MetaTFT: ${team.tierScore} (${breakdownParts})`}
                      >
                        Tier {team.tierScore}
                      </span>
                    </div>

                    <div className="tb-card-main">
                      <div className="tb-card-top">
                        <div className="tb-card-metrics">
                          <span className={`tb-pill ${team.meetsGoal ? "tb-pill-ok" : "tb-pill-warn"}`}>
                            {mode === "collab"
                              ? `${team.collabCount} Collab · ${team.activeTraitCount} tộc`
                              : team.meetsGoal
                              ? `${team.activeTraitCount} tộc${
                                  mode === "smeech" && team.activeTraitCount >= 9 ? " · Mở Smeech" : " · Đạt mốc"
                                }`
                              : `${team.activeTraitCount}/${targetTraits} tộc · Không phù hợp`}
                          </span>
                          <span
                            className="tb-tier-summary"
                            title="Phân bố Tier Ranked MetaTFT của từng tướng trong đội hình"
                          >
                            {breakdownParts}
                          </span>
                          <span className="tb-pill">
                            {team.tankCount}T · {team.dameCount}D
                          </span>
                          {mode === "collab" && level >= 8 && (
                            <span className={`tb-pill ${team.hasMainTank4Plus ? "tb-pill-gold" : "tb-pill-warn"}`}>
                              {team.hasMainTank4Plus ? "Tank 4+g" : "Thiếu Tank 4+g"}
                            </span>
                          )}
                          <span className="tb-pill">{team.totalGold}g</span>
                          {team.unlockCount > 0 && (
                            <span className="tb-pill tb-pill-warn">{team.unlockCount} khóa</span>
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
                              <span>{isRoadmapOpen ? "Ẩn lộ trình" : "Lộ trình Lv.3 → 10"}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm"
                            onClick={() => onCopyTeam(team)}
                          >
                            {copiedId === team.id ? <IconCheck /> : <IconCopy />}
                            <span>{copiedId === team.id ? "Đã sao chép!" : "Copy mã"}</span>
                          </button>
                        </div>
                      </div>

                      <div className="tb-board">
                        {team.units.map((u) => {
                          const isCarry = carrySet.has(u.id);
                          const isOwned = includeSet.has(u.id);
                          const isCollab = collabSet.has(u.id);
                          const r = roleLabel(u.role, isCarry);
                          const traitList = u.allTraits
                            .map((tid) => dataset.traits[tid]?.name)
                            .filter((x): x is string => Boolean(x));

                          const descParts = [
                            `Vai trò: ${r.name}`,
                            `Điểm Tier: ${u.tierScore}/100${
                              u.avgPlace != null ? ` · Hạng TB ${u.avgPlace.toFixed(2)}` : ""
                            }${u.top4Rate != null ? ` · Top4 ${(u.top4Rate * 100).toFixed(0)}%` : ""}`,
                          ];
                          if (u.unlockable && u.unlockCondition) {
                            descParts.push(`Mở khóa: ${u.unlockCondition}`);
                          }

                          const tooltipData: TooltipData = {
                            title: u.name,
                            subtitle: `${u.cost} vàng`,
                            badge: `Tier ${u.tier}`,
                            badgeColor: META_TIER_COLORS[u.tier] ?? "var(--meta-d)",
                            icon: u.imageUrl || null,
                            tags: traitList,
                            description: descParts.join("\n"),
                          };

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
                                      alt={`${u.name} (${u.cost} vàng, Tier ${u.tier})`}
                                      className="tb-unit-img"
                                      loading="lazy"
                                    />
                                  )}
                                  <span className={`tb-unit-tier tb-utier-${u.tier}`}>{u.tier}</span>
                                  <span className={`tb-unit-role ${r.cls}`}>{r.short}</span>
                                  {u.unlockable && (
                                    <span className="tb-unit-flag" aria-label="Tướng cần mở khóa">
                                      🔒
                                    </span>
                                  )}
                                </div>
                                <span className="tb-unit-name">{u.name}</span>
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
                                ? `Mốc tiếp theo: ${at.nextBreakpoint}`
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
                                Lv.{step.level} · {step.activeTraitCount} tộc
                              </div>
                              <div className="tb-roadmap-units">
                                {step.units.map((u) => (
                                  <div
                                    key={u.id}
                                    className={`tb-roadmap-unit tb-cost-${Math.min(u.cost, 5)} ${
                                      step.addedIds.has(u.id) ? "tb-roadmap-unit-add" : ""
                                    } ${step.tempIds.has(u.id) ? "tb-roadmap-unit-temp" : ""}`}
                                    title={`${u.name} (${u.cost}g · Tier ${u.tier})${
                                      step.tempIds.has(u.id) ? " — Tướng giữ bài tạm" : ""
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
          <p className="tb-state-title">Sẵn sàng ghép đội hình</p>
          <span>
            Chọn chế độ bên trái, bấm <strong>Bắt đội hình</strong> hoặc dán mã đội hình rồi bấm <strong>Ghép đội hình</strong> để xem top 12 đội hình được chấm điểm theo Tier tướng.
          </span>
        </div>
      )}
    </div>
  );
}
