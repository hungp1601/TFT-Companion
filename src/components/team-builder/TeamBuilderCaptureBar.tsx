import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import type { ParsedBoardCapture } from "../../utils/boardCaptureParser";
import { ChampionTile } from "../ChampionTile";
import { IconCapture, IconClipboard, type ResolvedCombatBoard } from "./teamBuilderControls";
import type { ClipboardOffer } from "./useTeamBuilderSync";

interface TeamBuilderCaptureBarProps {
  dataset: TeamBuilderDataset;
  capturing: boolean;
  plannerInput: string;
  plannerFeedback: { ok: boolean; msg: string } | null;
  clipboardOffer: ClipboardOffer | null;
  combatBoard: ResolvedCombatBoard | null;
  captureMsg: { ok: boolean; text: string } | null;
  captureResult: ParsedBoardCapture | null;
  includeSet: Set<string>;
  carrySet: Set<string>;
  onCaptureBoard: () => void;
  onPasteFromClipboard: () => void;
  onPlannerInputChange: (v: string) => void;
  onApplyPlannerCode: (raw: string) => void;
  onAcceptClipboardOffer: (code: string) => void;
  onDismissClipboardOffer: () => void;
  onApplyCombatBoard: (board: ResolvedCombatBoard) => void;
  onAddInclude: (id: string) => void;
  onApplyAllInferred: (unitIds: string[]) => void;
}

export function TeamBuilderCaptureBar({
  dataset,
  capturing,
  plannerInput,
  plannerFeedback,
  clipboardOffer,
  combatBoard,
  captureMsg,
  captureResult,
  includeSet,
  carrySet,
  onCaptureBoard,
  onPasteFromClipboard,
  onPlannerInputChange,
  onApplyPlannerCode,
  onAcceptClipboardOffer,
  onDismissClipboardOffer,
  onApplyCombatBoard,
  onAddInclude,
  onApplyAllInferred,
}: TeamBuilderCaptureBarProps) {
  const { t } = useI18n();
  return (
    <div className="tb-capture-bar">
      <div className="tb-wb-capture-row">
        <div className="tb-capture-actions">
          <button
            type="button"
            className="tb-btn tb-btn-capture tb-btn-sm"
            disabled={capturing}
            onClick={onCaptureBoard}
          >
            <IconCapture />
            <span>{capturing ? t("tb.captureScanning") : t("tb.captureBoard")}</span>
          </button>
          <button type="button" className="tb-btn tb-btn-sm" onClick={onPasteFromClipboard}>
            <IconClipboard />
            <span>{t("tb.clipboard")}</span>
          </button>
        </div>

        <div className="tb-code-input-wrap">
          <label htmlFor="tb-planner-code" className="tb-sr-only">
            {t("tb.pasteCode")}
          </label>
          <input
            id="tb-planner-code"
            type="text"
            className="tb-input tb-input-mono"
            title={plannerInput || t("tb.pastePlaceholder")}
            value={plannerInput}
            placeholder={t("tb.pastePlaceholder")}
            onChange={(e) => onPlannerInputChange(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/02[0-9a-f]{3}/i.test(text)) {
                e.preventDefault();
                onPlannerInputChange(text.trim());
                onApplyPlannerCode(text);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && plannerInput.trim()) {
                onApplyPlannerCode(plannerInput);
              }
            }}
          />
          <button
            type="button"
            className="tb-btn tb-btn-sm"
            disabled={!plannerInput.trim()}
            onClick={() => onApplyPlannerCode(plannerInput)}
          >
            {t("tb.useCode")}
          </button>
        </div>
      </div>

      {plannerFeedback && (
        <div
          role="status"
          className={`tb-code-feedback ${
            plannerFeedback.ok ? "tb-code-feedback-ok" : "tb-code-feedback-err"
          }`}
        >
          {plannerFeedback.msg}
        </div>
      )}

      {clipboardOffer && (
        <div className="tb-capture-shop">
          <span className="tb-pill tb-pill-gold">
            <IconClipboard />
            <span>{t("tb.newCodeFound", { count: clipboardOffer.unitIds.length })}</span>
          </span>
          <button
            type="button"
            className="tb-btn tb-btn-sm tb-btn-capture"
            onClick={() => onAcceptClipboardOffer(clipboardOffer.code)}
          >
            {t("tb.importAndBuild")}
          </button>
          <button
            type="button"
            className="tb-btn tb-btn-sm tb-btn-ghost"
            onClick={onDismissClipboardOffer}
          >
            {t("tb.dismiss")}
          </button>
        </div>
      )}

      {combatBoard && combatBoard.unitIds.length > 0 && (
        <div className="tb-capture-shop">
          <span className="tb-hint-text">
            {t("tb.combatBoard", { stage: combatBoard.stage, count: combatBoard.unitIds.length })}
          </span>
          <div className="tb-chip-list">
            {combatBoard.unitIds.map((uid) => {
              const u = dataset.championById[uid];
              if (!u) return null;
              return (
                <ChampionTile
                  key={uid}
                  name={u.name}
                  apiName={uid}
                  cost={u.cost}
                  imageUrl={u.imageUrl}
                  tags={u.traits}
                  showName
                  size="sm"
                />
              );
            })}
            <button
              type="button"
              className="tb-btn tb-btn-sm tb-btn-capture"
              onClick={() => onApplyCombatBoard(combatBoard)}
            >
              {t("tb.loadAndBuild")}
            </button>
          </div>
        </div>
      )}

      {captureMsg && (
        <div
          role="status"
          className={`tb-code-feedback ${
            captureMsg.ok ? "tb-code-feedback-ok" : "tb-code-feedback-err"
          }`}
        >
          {captureMsg.text}
        </div>
      )}

      {captureResult && captureResult.inferredBoardUnitIds.length > 0 && (
        <div className="tb-capture-shop">
          <span className="tb-hint-text">
            {t("tb.inferredTraits", { count: captureResult.detectedTraitIds.length })}
          </span>
          <div className="tb-chip-list">
            {captureResult.inferredBoardUnitIds.map((uid) => {
              const u = dataset.championById[uid];
              if (!u) return null;
              const alreadyIn = includeSet.has(uid) || carrySet.has(uid);
              return (
                <ChampionTile
                  key={uid}
                  name={u.name}
                  apiName={uid}
                  cost={u.cost}
                  imageUrl={u.imageUrl}
                  tags={u.traits}
                  showName
                  size="sm"
                  active={alreadyIn}
                  onClick={() => onAddInclude(uid)}
                />
              );
            })}
            <button
              type="button"
              className="tb-btn tb-btn-sm"
              onClick={() => onApplyAllInferred(captureResult.inferredBoardUnitIds)}
            >
              {t("tb.useAll")}
            </button>
          </div>
        </div>
      )}

      {captureResult && captureResult.shopUnitIds.length > 0 && (
        <div className="tb-capture-shop">
          <span className="tb-hint-text">{t("tb.scannedShop")}</span>
          <div className="tb-chip-list">
            {captureResult.shopUnitIds.map((uid) => {
              const u = dataset.championById[uid];
              if (!u) return null;
              const alreadyIn = includeSet.has(uid) || carrySet.has(uid);
              return (
                <ChampionTile
                  key={uid}
                  name={u.name}
                  apiName={uid}
                  cost={u.cost}
                  imageUrl={u.imageUrl}
                  tags={u.traits}
                  showName
                  size="sm"
                  active={alreadyIn}
                  onClick={() => onAddInclude(uid)}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
