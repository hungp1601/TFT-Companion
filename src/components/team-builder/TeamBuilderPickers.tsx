import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import { ChampionPicker } from "./teamBuilderControls";

interface TeamBuilderPickersProps {
  dataset: TeamBuilderDataset;
  includeIds: string[];
  carryIds: string[];
  excludeIds: string[];
  onAddInclude: (id: string) => void;
  onAddCarry: (id: string) => void;
  onAddExclude: (id: string) => void;
  onSetInclude: (ids: string[]) => void;
  onSetCarry: (ids: string[]) => void;
  onSetExclude: (ids: string[]) => void;
}

/** Owned / carry / excluded champion pickers of the builder workbench. */
export function TeamBuilderPickers({
  dataset,
  includeIds,
  carryIds,
  excludeIds,
  onAddInclude,
  onAddCarry,
  onAddExclude,
  onSetInclude,
  onSetCarry,
  onSetExclude,
}: TeamBuilderPickersProps) {
  const { t } = useI18n();
  return (
    <div className="tb-pickers-grid">
      <ChampionPicker
        id="tb-pick-include"
        label={t("tb.pickerInclude")}
        labelClass="tb-picker-label-include"
        placeholder={t("tb.pickerIncludePlaceholder")}
        selectedIds={includeIds}
        dataset={dataset}
        onAdd={onAddInclude}
        onRemove={(id) => onSetInclude(includeIds.filter((x) => x !== id))}
      />
      <ChampionPicker
        id="tb-pick-carry"
        label={t("tb.pickerCarry")}
        labelClass="tb-picker-label-carry"
        placeholder={t("tb.pickerCarryPlaceholder")}
        selectedIds={carryIds}
        dataset={dataset}
        onAdd={onAddCarry}
        onRemove={(id) => onSetCarry(carryIds.filter((x) => x !== id))}
      />
      <ChampionPicker
        id="tb-pick-exclude"
        label={t("tb.pickerExclude")}
        labelClass="tb-picker-label-exclude"
        placeholder={t("tb.pickerExcludePlaceholder")}
        selectedIds={excludeIds}
        dataset={dataset}
        onAdd={onAddExclude}
        onRemove={(id) => onSetExclude(excludeIds.filter((x) => x !== id))}
        extraAction={
          excludeIds.length > 0 ? (
            <button
              type="button"
              className="tb-btn tb-btn-ghost tb-btn-sm"
              onClick={() => onSetExclude([])}
            >
              {t("tb.clearAll")}
            </button>
          ) : (
            <button
              type="button"
              className="tb-btn tb-btn-ghost tb-btn-sm"
              onClick={() => onSetExclude(dataset.defaultExcludedIds)}
            >
              {t("tb.default7")}
            </button>
          )
        }
      />
    </div>
  );
}
