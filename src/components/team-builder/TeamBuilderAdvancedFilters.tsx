import { rolldownProfile } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import { CostBounds, UnlockFilter } from "../../utils/teamBuilderSolver";
import { Stepper } from "./teamBuilderControls";

interface TeamBuilderAdvancedFiltersProps {
  minTank: number;
  minDame: number;
  kdaStars: 1 | 2 | 3;
  unlockFilter: UnlockFilter;
  forceJazz: 0 | 2 | 3 | 4;
  costBounds: CostBounds;
  /** Board level: the roll-down caps shown under the cost limits. */
  level: number;
  onMinTankChange: (v: number) => void;
  onMinDameChange: (v: number) => void;
  onKdaStarsChange: (v: 1 | 2 | 3) => void;
  onUnlockFilterChange: (v: UnlockFilter) => void;
  onForceJazzChange: (v: 0 | 2 | 3 | 4) => void;
  onCostBoundsChange: (updater: (prev: CostBounds) => CostBounds) => void;
}

export function TeamBuilderAdvancedFilters({
  minTank,
  minDame,
  kdaStars,
  unlockFilter,
  forceJazz,
  costBounds,
  level,
  onMinTankChange,
  onMinDameChange,
  onKdaStarsChange,
  onUnlockFilterChange,
  onForceJazzChange,
  onCostBoundsChange,
}: TeamBuilderAdvancedFiltersProps) {
  const { t } = useI18n();
  const summary = t("tb.advSummary", { tank: minTank, dmg: minDame, kda: kdaStars });
  return (
    <details className="tb-advanced">
      <summary className="tb-advanced-summary">
        <span title={summary}>{summary}</span>
        <span className="tb-disclosure" aria-hidden="true" />
      </summary>

      <div className="tb-advanced-body">
        <div className="tb-adv-col">
          <div className="tb-adv-group-title">
            <span>{t("tb.advBoardShape")}</span>
          </div>
          <div className="tb-adv-rows">
            <div className="tb-adv-row">
              <span className="tb-field-label">{t("tb.roleTank")} ≥</span>
              <Stepper label={t("tb.advMinTank")} value={minTank} min={0} max={6} onChange={onMinTankChange} />
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">{t("tb.roleDame")} ≥</span>
              <Stepper label={t("tb.advMinDame")} value={minDame} min={0} max={6} onChange={onMinDameChange} />
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">K/DA</span>
              <div className="tb-seg-group">
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={kdaStars === s}
                    className={`tb-seg-btn ${kdaStars === s ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onKdaStarsChange(s)}
                  >
                    {s}★
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">{t("tb.advLockedUnits")}</span>
              <div className="tb-seg-group">
                {(
                  [
                    ["all", t("tb.advLockedAll")],
                    ["available", t("tb.advLockedAvailable")],
                    ["unlock_only", t("tb.advLockedOnly")],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={unlockFilter === val}
                    className={`tb-seg-btn ${unlockFilter === val ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onUnlockFilterChange(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">{t("tb.advForceJazz")}</span>
              <div className="tb-seg-group">
                {([0, 2, 3, 4] as const).map((j) => (
                  <button
                    key={j}
                    type="button"
                    aria-pressed={forceJazz === j}
                    className={`tb-seg-btn ${forceJazz === j ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onForceJazzChange(j)}
                  >
                    {j === 0 ? t("tb.advOff") : `${j}`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="tb-adv-col">
          <div className="tb-adv-group-title">
            <span>{t("tb.advCostLimits")}</span>
          </div>
          {(() => {
            const p = rolldownProfile(level);
            return (
              <p className="tb-hint-text tb-rolldown-hint">
                {t("tb.rolldownHint", {
                  level,
                  max3: p.max3 >= 9 ? "∞" : p.max3,
                  max4: p.max4,
                  max5: p.max5,
                  carry: p.carryMaxCost,
                })}
              </p>
            );
          })()}
          <div className="tb-adv-rows">
            {(
              [
                ["c3", t("tb.advCost3")],
                ["c4", t("tb.advCost4")],
                ["c5", t("tb.advCost5")],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="tb-adv-row">
                <span className="tb-field-label">{label}</span>
                <div className="tb-cost-range">
                  <Stepper
                    label={t("tb.advMinCost", { label })}
                    value={costBounds[key][0]}
                    min={0}
                    max={costBounds[key][1]}
                    onChange={(v) =>
                      onCostBoundsChange((prev) => ({ ...prev, [key]: [v, Math.max(v, prev[key][1])] }))
                    }
                  />
                  <span className="tb-hint-text">→</span>
                  <Stepper
                    label={t("tb.advMaxCost", { label })}
                    value={costBounds[key][1]}
                    min={costBounds[key][0]}
                    max={9}
                    onChange={(v) =>
                      onCostBoundsChange((prev) => ({ ...prev, [key]: [Math.min(v, prev[key][0]), v] }))
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </details>
  );
}
