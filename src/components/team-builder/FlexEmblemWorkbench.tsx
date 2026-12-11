import { useMemo, useState, type ReactNode } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import type { BuilderMode } from "../../utils/teamBuilderSolver";
import { FLEX_LEVELS, type CarryType, type FlexInput } from "../../utils/flexEmblemSolver";
import { FlexEmblemResults } from "./FlexEmblemResults";
import { IconReset } from "./teamBuilderControls";
import { TeamBuilderEmblemBar } from "./TeamBuilderEmblemBar";
import { ModeTabs, type WorkspaceMode } from "./TeamBuilderWorkbenchHeader";
import { useFlexEmblemSolve } from "./useFlexEmblemSolve";

const MAX_EMBLEMS = 8;

// Survive switching modes / tabs within the session.
let savedLevels: number[] = [];
let savedCarry: CarryType = "any";

interface FlexEmblemWorkbenchProps {
  dataset: TeamBuilderDataset;
  overlayMode: boolean;
  enabledModes: BuilderMode[];
  onSwitchMode: (mode: WorkspaceMode) => void;
  /** Emblems are shared with the other builder modes. */
  emblemTraitIds: string[];
  onAddEmblem: (traitId: string) => void;
  onRemoveEmblem: (traitId: string) => void;
  onClearEmblems: () => void;
  onCopyUnits: (unitIds: string[]) => Promise<boolean>;
  /** Champion filters shared with the other modes (owned / carry / excluded). */
  includeIds: string[];
  carryIds: string[];
  excludeIds: string[];
  /** Capture bar and champion pickers, rendered above the emblem bar. */
  filters?: ReactNode;
  /** Clears the shared champion filters. */
  onResetFilters?: () => void;
}

export function FlexEmblemWorkbench({
  dataset,
  overlayMode,
  enabledModes,
  onSwitchMode,
  emblemTraitIds,
  onAddEmblem,
  onRemoveEmblem,
  onClearEmblems,
  onCopyUnits,
  includeIds,
  carryIds,
  excludeIds,
  filters,
  onResetFilters,
}: FlexEmblemWorkbenchProps) {
  const { t } = useI18n();
  const [levels, setLevelsState] = useState<number[]>(savedLevels);
  const [carryType, setCarryState] = useState<CarryType>(savedCarry);

  const setLevels = (next: number[]) => {
    savedLevels = next;
    setLevelsState(next);
  };
  const setCarry = (next: CarryType) => {
    savedCarry = next;
    setCarryState(next);
  };

  const input = useMemo<FlexInput>(
    () => ({ emblemTraitIds, levels, carryType, includeIds, carryIds, excludeIds }),
    [emblemTraitIds, levels, carryType, includeIds, carryIds, excludeIds]
  );
  const { results, solving, metaComps } = useFlexEmblemSolve(dataset, input);

  const toggleLevel = (lv: number) =>
    setLevels(levels.includes(lv) ? levels.filter((x) => x !== lv) : [...levels, lv].sort((a, b) => a - b));

  return (
    <div className={overlayMode ? "tb-overlay-scroll" : "tb-dashboard-body"}>
      <section
        className={overlayMode ? "tb-rail-overlay" : "tb-workbench"}
        aria-label={t("flex.title")}
      >
        {!overlayMode && (
          <div className="tb-wb-top">
            <div className="tb-heading-group">
              <h2 className="tb-title">{t("tb.title")}</h2>
              <p className="tb-subtitle" title={t("flex.subtitle")}>{t("flex.subtitle")}</p>
            </div>
            <ModeTabs enabledModes={enabledModes} mode="flex" onSwitchMode={onSwitchMode} />
          </div>
        )}

        <div className="tb-action-bar">
          <div className="tb-level-strip" role="group" aria-label={t("flex.levelLabel")}>
            <button
              type="button"
              aria-pressed={levels.length === 0}
              className={`tb-level-btn ${levels.length === 0 ? "tb-level-btn-active" : ""}`}
              onClick={() => setLevels([])}
            >
              {t("flex.allLevels")}
            </button>
            {FLEX_LEVELS.map((lv) => (
              <button
                key={lv}
                type="button"
                aria-pressed={levels.includes(lv)}
                className={`tb-level-btn ${levels.includes(lv) ? "tb-level-btn-active" : ""}`}
                onClick={() => toggleLevel(lv)}
              >
                Lv.{lv}
              </button>
            ))}
          </div>

          <div className="tb-adv-row">
            <span className="tb-field-label">{t("flex.carryLabel")}</span>
            <div className="tb-seg-group" role="group" aria-label={t("flex.carryLabel")}>
              {(
                [
                  ["any", t("flex.carryAny")],
                  ["ad", t("flex.carryAd")],
                  ["ap", t("flex.carryAp")],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={carryType === v}
                  className={`tb-seg-btn ${carryType === v ? "tb-seg-btn-active" : ""}`}
                  onClick={() => setCarry(v)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="tb-rail-solve-row" style={{ marginLeft: "auto" }}>
            <button
              type="button"
              className="tb-btn tb-btn-ghost"
              onClick={() => {
                setLevels([]);
                setCarry("any");
                onClearEmblems();
                onResetFilters?.();
              }}
              title={t("flex.reset")}
              aria-label={t("flex.reset")}
            >
              <IconReset />
            </button>
          </div>
        </div>

        {filters}

        <TeamBuilderEmblemBar
          dataset={dataset}
          emblemTraitIds={emblemTraitIds}
          onAddEmblem={(tid) => {
            if (emblemTraitIds.length < MAX_EMBLEMS) onAddEmblem(tid);
          }}
          onRemoveEmblem={onRemoveEmblem}
          onClearEmblems={onClearEmblems}
        />
      </section>

      <FlexEmblemResults
        dataset={dataset}
        results={results}
        solving={solving}
        hasMetaComps={(metaComps?.length ?? 0) > 0}
        onCopyUnits={onCopyUnits}
      />
    </div>
  );
}
