import type { PointerEventHandler } from "react";
import { TRAIT_LADDER_MILESTONES } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import type { BuilderMode } from "../../utils/teamBuilderSolver";
import {
  IconCollab,
  IconEmblem,
  IconLadder,
  IconReset,
  IconSearchGrid,
  IconUnlock,
  Stepper,
} from "./teamBuilderControls";

/** Builder modes plus the Emblem Flex workspace, which has its own solver and controls. */
export type WorkspaceMode = BuilderMode | "flex";

interface ModeTabsProps {
  enabledModes: BuilderMode[];
  mode: WorkspaceMode;
  compact?: boolean;
  onSwitchMode: (mode: WorkspaceMode) => void;
}

export function ModeTabs({ enabledModes, mode, compact = false, onSwitchMode }: ModeTabsProps) {
  const { t } = useI18n();
  return (
    <div
      className={compact ? "tb-mode-tabs tb-mode-tabs-compact" : "tb-mode-tabs"}
      role="tablist"
      aria-label={t("tb.modeGroupAria")}
    >
      {enabledModes.includes("smeech") && (
        <button
          type="button"
          role="tab"
          aria-selected={mode === "smeech"}
          className={`tb-mode-tab ${!compact && mode === "smeech" ? "tb-mode-tab-active" : ""}`}
          onClick={() => onSwitchMode("smeech")}
        >
          <IconUnlock />
          <span>{compact ? t("tb.modeSmeechShort") : t("tb.modeSmeech")}</span>
        </button>
      )}
      {enabledModes.includes("ladder") && (
        <button
          type="button"
          role="tab"
          aria-selected={mode === "ladder"}
          className={`tb-mode-tab ${!compact && mode === "ladder" ? "tb-mode-tab-active" : ""}`}
          onClick={() => onSwitchMode("ladder")}
        >
          <IconLadder />
          <span>{compact ? t("tb.modeLadderShort") : t("tb.modeLadder")}</span>
        </button>
      )}
      {enabledModes.includes("collab") && (
        <button
          type="button"
          role="tab"
          aria-selected={mode === "collab"}
          className={`tb-mode-tab ${!compact && mode === "collab" ? "tb-mode-tab-active" : ""}`}
          onClick={() => onSwitchMode("collab")}
        >
          <IconCollab />
          <span>{compact ? t("tb.modeCollabShort") : t("tb.modeCollab")}</span>
        </button>
      )}
      <button
        type="button"
        role="tab"
        aria-selected={mode === "flex"}
        className={`tb-mode-tab ${!compact && mode === "flex" ? "tb-mode-tab-active" : ""}`}
        onClick={() => onSwitchMode("flex")}
      >
        <IconEmblem />
        <span>{t("tb.modeFlex")}</span>
      </button>
    </div>
  );
}

interface OverlayHeaderProps {
  enabledModes: BuilderMode[];
  mode: WorkspaceMode;
  dragging: boolean;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onSwitchMode: (mode: WorkspaceMode) => void;
  onClose?: () => void;
}

export function TeamBuilderOverlayHeader({
  enabledModes,
  mode,
  dragging,
  onPointerDown,
  onSwitchMode,
  onClose,
}: OverlayHeaderProps) {
  const { t } = useI18n();
  return (
    <div
      className={`hex-meta-header hex-drag-handle tb-overlay-header ${dragging ? "hex-dragging" : ""}`}
      onPointerDown={onPointerDown}
    >
      <div className="tb-overlay-title-row">
        <h2 className="hex-meta-title" style={{ margin: 0 }}>
          {t("tb.overlayTitle")}
        </h2>
        <ModeTabs enabledModes={enabledModes} mode={mode} compact onSwitchMode={onSwitchMode} />
      </div>
      {onClose && (
        <button
          type="button"
          className="hex-small-btn"
          onClick={onClose}
          aria-label={t("tb.closeOverlay")}
        >
          ✕
        </button>
      )}
    </div>
  );
}

interface ActionBarProps {
  overlayMode: boolean;
  enabledModes: BuilderMode[];
  mode: BuilderMode;
  modeSubtitle: string;
  levelChoices: number[];
  level: number;
  targetTraits: number;
  tacticianSlot: boolean;
  currentSlots: number;
  solving: boolean;
  canSolve: boolean;
  onSwitchMode: (mode: WorkspaceMode) => void;
  onLevelChange: (lv: number) => void;
  onTargetTraitsChange: (val: number) => void;
  onToggleTactician: () => void;
  onResetAll: () => void;
  onSolve: () => void;
}

export function TeamBuilderActionBar({
  overlayMode,
  enabledModes,
  mode,
  modeSubtitle,
  levelChoices,
  level,
  targetTraits,
  tacticianSlot,
  currentSlots,
  solving,
  canSolve,
  onSwitchMode,
  onLevelChange,
  onTargetTraitsChange,
  onToggleTactician,
  onResetAll,
  onSolve,
}: ActionBarProps) {
  const { t } = useI18n();
  return (
    <>
      {!overlayMode && (
        <div className="tb-wb-top">
          <div className="tb-heading-group">
            <h2 className="tb-title">{t("tb.title")}</h2>
            <p className="tb-subtitle" title={modeSubtitle}>{modeSubtitle}</p>
          </div>
          <ModeTabs enabledModes={enabledModes} mode={mode} onSwitchMode={onSwitchMode} />
        </div>
      )}

      <div className="tb-action-bar">
        <div className="tb-level-strip" role="radiogroup" aria-label={t("tb.levelStripAria")}>
          {levelChoices.map((lv) => (
            <button
              key={lv}
              type="button"
              role="radio"
              aria-checked={level === lv}
              className={`tb-level-btn ${level === lv ? "tb-level-btn-active" : ""}`}
              onClick={() => onLevelChange(lv)}
            >
              Lv.{lv}
            </button>
          ))}
        </div>

        {mode === "smeech" && (
          <div className="tb-adv-row">
            <span className="tb-field-label">{t("tb.traitsNeeded")}</span>
            <Stepper
              label={t("tb.traitsNeeded")}
              value={targetTraits}
              min={1}
              max={14}
              onChange={onTargetTraitsChange}
            />
          </div>
        )}

        {mode === "ladder" && (
          <div className="tb-adv-row">
            <span className="tb-field-label">{t("tb.traitTier")}</span>
            <div className="tb-seg-group" role="group" aria-label={t("tb.ladderTierGroupAria")}>
              {TRAIT_LADDER_MILESTONES.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`tb-seg-btn ${targetTraits === m ? "tb-seg-btn-active" : ""}`}
                  onClick={() => onTargetTraitsChange(m)}
                >
                  {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`tb-seg-btn ${tacticianSlot ? "tb-seg-btn-active" : ""}`}
              onClick={onToggleTactician}
              aria-pressed={tacticianSlot}
            >
              {tacticianSlot ? t("tb.tacticianActive") : t("tb.tacticianInactive")}
            </button>
            <span className="tb-hint-text">{t("tb.slotsCount", { slots: currentSlots })}</span>
          </div>
        )}

        <div className="tb-rail-solve-row" style={{ marginLeft: "auto" }}>
          <button
            type="button"
            className="tb-btn tb-btn-ghost"
            onClick={onResetAll}
            title={t("tb.resetAll")}
            aria-label={t("tb.resetAll")}
          >
            <IconReset />
          </button>
          <button
            type="button"
            className="tb-btn tb-btn-primary"
            disabled={!canSolve}
            onClick={onSolve}
          >
            <IconSearchGrid />
            <span>{solving ? t("tb.solving") : t("tb.buildTeam")}</span>
          </button>
        </div>
      </div>
    </>
  );
}
