import { useEffect, useMemo, useRef, useState } from "react";
import { CollabPreset, TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";
import { normalizeSearch } from "./teamBuilderControls";

interface TeamBuilderCollabPickerProps {
  dataset: TeamBuilderDataset;
  minCollab: 3 | 5;
  collabSearch: string;
  collabIds: string[];
  selectedCollabPresetId: string | null;
  onMinCollabChange: (m: 3 | 5) => void;
  onCollabSearchChange: (q: string) => void;
  onSelectPreset: (preset: CollabPreset) => void;
  onClearCollab: () => void;
}

export function TeamBuilderCollabPicker({
  dataset,
  minCollab,
  collabSearch,
  collabIds,
  selectedCollabPresetId,
  onMinCollabChange,
  onCollabSearchChange,
  onSelectPreset,
  onClearCollab,
}: TeamBuilderCollabPickerProps) {
  const { t } = useI18n();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const filteredCollabSets = useMemo(() => {
    const tokens = normalizeSearch(collabSearch).split(" ").filter(Boolean);
    if (tokens.length === 0) return dataset.collabSets;
    return dataset.collabSets.filter((preset) => {
      const hay = preset.unitIds
        .map((id) => {
          const u = dataset.championById[id];
          return u ? normalizeSearch(`${u.name} ${u.enName}`) : "";
        })
        .join(" ");
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [dataset, collabSearch]);

  return (
    <div className="tb-collab-panel" ref={boxRef}>
      <div className="tb-adv-row">
        <span className="tb-field-label">{t("tb.collabTier")}</span>
        <div className="tb-seg-group">
          {([3, 5] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`tb-seg-btn ${minCollab === m ? "tb-seg-btn-active" : ""}`}
              onClick={() => onMinCollabChange(m)}
            >
              {m} Collab
            </button>
          ))}
        </div>

        <div className="tb-collab-select-wrap">
          <input
            id="tb-collab-search"
            aria-label={t("tb.collabSearchAria")}
            type="text"
            className="tb-input"
            value={collabSearch}
            placeholder={t("tb.collabSearchPlaceholder")}
            onFocus={() => setDropdownOpen(true)}
            onClick={() => setDropdownOpen(true)}
            onChange={(e) => {
              onCollabSearchChange(e.target.value);
              setDropdownOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDropdownOpen(false);
              if (e.key === "Enter" && filteredCollabSets.length > 0) {
                e.preventDefault();
                onSelectPreset(filteredCollabSets[0]);
                setDropdownOpen(false);
              }
            }}
          />
          {dropdownOpen && (
            <div className="tb-collab-dropdown" role="listbox" aria-label={t("tb.collabListAria")}>
              {filteredCollabSets.length === 0 ? (
                <div className="tb-hint-text" style={{ padding: "8px 10px" }}>
                  {t("tb.collabEmpty")}
                </div>
              ) : (
                filteredCollabSets.map((preset) => {
                  const active = selectedCollabPresetId === preset.id;
                  const names = preset.unitIds
                    .map((id) => dataset.championById[id]?.name ?? id)
                    .join(", ");
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`tb-collab-item ${active ? "tb-collab-item-active" : ""}`}
                      onClick={() => {
                        onSelectPreset(preset);
                        setDropdownOpen(false);
                      }}
                      title={names}
                    >
                      <span className="tb-collab-thumbs">
                        {preset.unitIds.map((uid) => {
                          const u = dataset.championById[uid];
                          if (!u) return null;
                          return (
                            <span key={uid} className="tb-collab-unit">
                              {u.imageUrl && (
                                <img
                                  src={u.imageUrl}
                                  alt={u.name}
                                  className={`tb-collab-thumb tb-cost-${Math.min(u.cost, 5)}`}
                                  loading="lazy"
                                />
                              )}
                              <span className="tb-collab-unit-name">{u.name}</span>
                            </span>
                          );
                        })}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {collabIds.length >= minCollab ? (
          <span className="tb-pill tb-pill-ok">{t("tb.collabSelected", { count: collabIds.length })}</span>
        ) : (
          <span className="tb-warn-text">{t("tb.collabPickOne")}</span>
        )}
      </div>

      {selectedCollabPresetId && (
        <div className="tb-collab-selected-bar">
          <span className="tb-collab-thumbs">
            {collabIds.map((uid) => {
              const u = dataset.championById[uid];
              if (!u) return null;
              return (
                <span key={uid} className="tb-collab-unit">
                  {u.imageUrl && (
                    <img
                      src={u.imageUrl}
                      alt={u.name}
                      className={`tb-collab-thumb tb-cost-${Math.min(u.cost, 5)}`}
                      title={u.name}
                    />
                  )}
                  <span className="tb-collab-unit-name">{u.name}</span>
                </span>
              );
            })}
          </span>
          <button
            type="button"
            className="tb-btn tb-btn-ghost tb-btn-sm"
            style={{ marginLeft: "auto" }}
            onClick={onClearCollab}
          >
            {t("tb.collabChange")}
          </button>
        </div>
      )}
    </div>
  );
}
