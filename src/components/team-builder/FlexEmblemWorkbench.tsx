import { useMemo, useState, type ReactNode } from "react";
import { usePersistentState } from "../../hooks/usePersistentState";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import type { BuilderMode } from "../../utils/teamBuilderSolver";
import { FLEX_DEFAULT_LEVEL, FLEX_LEVELS, flexInputKey, type CarryType, type FlexInput, type FlexMetaComp } from "../../utils/flexEmblemSolver";
import { FlexEmblemResults } from "./FlexEmblemResults";
import { IconReset, IconSearchGrid } from "./teamBuilderControls";
import { TeamBuilderEmblemBar } from "./TeamBuilderEmblemBar";
import { ModeTabs, type WorkspaceMode } from "./TeamBuilderWorkbenchHeader";
import { useFlexEmblemSolve } from "./useFlexEmblemSolve";
import { StarsHitToggle } from "./StarsHitToggle";
import { MetaSourcePicker } from "../meta-comps/MetaSourcePicker";
import { OverlayScroll } from "../OverlayScroll";

const MAX_EMBLEMS = 8;
/** Points the carry filter has to cost before the results say so. */
const CARRY_FILTER_GAP = 3;

interface FlexEmblemWorkbenchProps {
  dataset: TeamBuilderDataset;
  metaComps: FlexMetaComp[] | null;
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
  metaComps,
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
  // Saved per view so they survive mode switches, closing the overlay and restarts.
  const persist = (name: string) => `${overlayMode ? "overlay" : "dashboard"}.tb.flex.${name}`;
  // One level at a time, like the other builder modes.
  const [level, setLevel] = usePersistentState<number>(persist("level"), FLEX_DEFAULT_LEVEL, (v) =>
    (FLEX_LEVELS as readonly number[]).includes(v as number)
  );
  const levels = useMemo(() => [level], [level]);
  const [carryType, setCarry] = usePersistentState<CarryType>(persist("carry"), "any");

  const input = useMemo<FlexInput>(
    () => ({ emblemTraitIds, levels, carryType, includeIds, carryIds, excludeIds }),
    [emblemTraitIds, levels, carryType, includeIds, carryIds, excludeIds]
  );
  // Solve only when "Build Team" is pressed; later filter changes mark the results stale.
  const [submitted, setSubmitted] = useState<FlexInput | null>(null);
  const { results, solving } = useFlexEmblemSolve(dataset, metaComps, submitted);
  // The same search without the carry filter, to tell when the filter hides a stronger board.
  const unfiltered = useMemo<FlexInput | null>(
    () => (submitted && submitted.carryType !== "any" ? { ...submitted, carryType: "any" } : null),
    [submitted]
  );
  const { results: open, solving: openSolving } = useFlexEmblemSolve(unfiltered && dataset, metaComps, unfiltered);
  const stale = submitted !== null && flexInputKey(submitted) !== flexInputKey(input);

  const hidden = !stale && !solving && !openSolving && unfiltered ? open?.[0] : undefined;
  const carryHint = hidden && hidden.score - (results?.[0]?.score ?? 0) >= CARRY_FILTER_GAP && (
    <div className="tb-carry-hint" role="status">
      <span className="tb-warn-text">
        {t("flex.carryHides", {
          carry: t(carryType === "ap" ? "flex.carryAp" : "flex.carryAd"),
          score: hidden.score,
          units: hidden.unitIds.map((id) => dataset.championById[id]?.name ?? id).join(", "),
        })}
      </span>
      <button
        type="button"
        className="tb-btn tb-btn-sm"
        onClick={() => {
          setCarry("any");
          setSubmitted({ ...input, carryType: "any" });
        }}
      >
        {t("flex.carryShowAny")}
      </button>
    </div>
  );

  return (
    <OverlayScroll className={overlayMode ? "tb-overlay-scroll" : "tb-dashboard-body"}>
      <section
        className={overlayMode ? "tb-rail-overlay" : "tb-workbench"}
        aria-label={t("flex.title")}
      >
        {!overlayMode && (
          <div className="tb-wb-top">
            <div className="tb-heading-group">
              <h2 className="tb-title" title={t("tb.title")}>{t("tb.title")}</h2>
              <p className="tb-subtitle" title={t("flex.subtitle")}>{t("flex.subtitle")}</p>
            </div>
            <ModeTabs enabledModes={enabledModes} mode="flex" onSwitchMode={onSwitchMode} />
          </div>
        )}

        <div className="tb-action-bar">
          <div className="tb-level-strip" role="radiogroup" aria-label={t("flex.levelLabel")}>
            {FLEX_LEVELS.map((lv) => (
              <button
                key={lv}
                type="button"
                role="radio"
                aria-checked={level === lv}
                className={`tb-level-btn ${level === lv ? "tb-level-btn-active" : ""}`}
                onClick={() => setLevel(lv)}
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

          <div className="tb-rail-solve-row tb-build-actions">
            <StarsHitToggle level={level} />
            {overlayMode && <MetaSourcePicker />}
            <button
              type="button"
              className="tb-btn tb-btn-ghost"
              onClick={() => {
                setLevel(FLEX_DEFAULT_LEVEL);
                setCarry("any");
                onClearEmblems();
                onResetFilters?.();
                setSubmitted(null);
              }}
              title={t("flex.reset")}
              aria-label={t("flex.reset")}
            >
              <IconReset />
            </button>
            <button
              type="button"
              className="tb-btn tb-btn-primary"
              disabled={solving && !stale}
              onClick={() => setSubmitted(input)}
            >
              <IconSearchGrid />
              <span>{solving ? t("tb.solving") : t("tb.buildTeam")}</span>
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
        notice={carryHint}
        dataset={dataset}
        results={results}
        solving={solving}
        stale={stale}
        hasMetaComps={(metaComps?.length ?? 0) > 0}
        onCopyUnits={onCopyUnits}
      />
    </OverlayScroll>
  );
}
