import { CostBounds, UnlockFilter } from "../../utils/teamBuilderSolver";
import { Stepper } from "./teamBuilderControls";

interface TeamBuilderAdvancedFiltersProps {
  minTank: number;
  minDame: number;
  kdaStars: 1 | 2 | 3;
  unlockFilter: UnlockFilter;
  forceJazz: 0 | 2 | 3 | 4;
  costBounds: CostBounds;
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
  onMinTankChange,
  onMinDameChange,
  onKdaStarsChange,
  onUnlockFilterChange,
  onForceJazzChange,
  onCostBoundsChange,
}: TeamBuilderAdvancedFiltersProps) {
  return (
    <details className="tb-advanced">
      <summary className="tb-advanced-summary">
        <span>
          Tùy chỉnh nâng cao · Tank/Dame ({minTank}/{minDame}) · K/DA {kdaStars}★
        </span>
        <span className="tb-hint-text">▾</span>
      </summary>

      <div className="tb-advanced-body">
        <div className="tb-adv-col">
          <div className="tb-adv-group-title">
            <span>Khung đội hình</span>
          </div>
          <div className="tb-adv-rows">
            <div className="tb-adv-row">
              <span className="tb-field-label">Tank ≥</span>
              <Stepper label="Tank tối thiểu" value={minTank} min={0} max={6} onChange={onMinTankChange} />
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">Dame ≥</span>
              <Stepper label="Dame tối thiểu" value={minDame} min={0} max={6} onChange={onMinDameChange} />
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">K/DA</span>
              <div className="tb-seg-group">
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`tb-seg-btn ${kdaStars === s ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onKdaStarsChange(s)}
                  >
                    {s}★
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">Tướng khóa</span>
              <div className="tb-seg-group">
                {(
                  [
                    ["all", "Tất cả"],
                    ["available", "Có sẵn"],
                    ["unlock_only", "Cần mở"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`tb-seg-btn ${unlockFilter === val ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onUnlockFilterChange(val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="tb-adv-row">
              <span className="tb-field-label">Ép Jazz</span>
              <div className="tb-seg-group">
                {([0, 2, 3, 4] as const).map((j) => (
                  <button
                    key={j}
                    type="button"
                    className={`tb-seg-btn ${forceJazz === j ? "tb-seg-btn-active" : ""}`}
                    onClick={() => onForceJazzChange(j)}
                  >
                    {j === 0 ? "Tắt" : `${j}`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="tb-adv-col">
          <div className="tb-adv-group-title">
            <span>Giới hạn số lượng theo giá</span>
          </div>
          <div className="tb-adv-rows">
            {(
              [
                ["c3", "3 vàng"],
                ["c4", "4 vàng"],
                ["c5", "5 vàng"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="tb-adv-row">
                <span className="tb-field-label">{label}</span>
                <div className="tb-cost-range">
                  <Stepper
                    label={`Tối thiểu ${label}`}
                    value={costBounds[key][0]}
                    min={0}
                    max={costBounds[key][1]}
                    onChange={(v) =>
                      onCostBoundsChange((prev) => ({ ...prev, [key]: [v, Math.max(v, prev[key][1])] }))
                    }
                  />
                  <span className="tb-hint-text">→</span>
                  <Stepper
                    label={`Tối đa ${label}`}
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
