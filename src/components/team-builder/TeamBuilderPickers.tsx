import type { TeamBuilderDataset } from "../../data/teamBuilderData";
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
  return (
    <div className="tb-pickers-grid">
      <ChampionPicker
        id="tb-pick-include"
        label="Có sẵn trên sân"
        labelClass="tb-picker-label-include"
        placeholder="Tìm tướng đã có trên sân..."
        selectedIds={includeIds}
        dataset={dataset}
        onAdd={onAddInclude}
        onRemove={(id) => onSetInclude(includeIds.filter((x) => x !== id))}
      />
      <ChampionPicker
        id="tb-pick-carry"
        label="Tướng gánh (Carry)"
        labelClass="tb-picker-label-carry"
        placeholder="Tìm tướng muốn gánh team..."
        selectedIds={carryIds}
        dataset={dataset}
        onAdd={onAddCarry}
        onRemove={(id) => onSetCarry(carryIds.filter((x) => x !== id))}
      />
      <ChampionPicker
        id="tb-pick-exclude"
        label="Không dùng"
        labelClass="tb-picker-label-exclude"
        placeholder="Loại tướng không muốn dùng..."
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
              Xóa hết
            </button>
          ) : (
            <button
              type="button"
              className="tb-btn tb-btn-ghost tb-btn-sm"
              onClick={() => onSetExclude(dataset.defaultExcludedIds)}
            >
              Mặc định 7
            </button>
          )
        }
      />
    </div>
  );
}
