import { useEffect, useMemo, useRef, useState } from "react";
import { tNow, useI18n } from "../../i18n";
import { ChampionTile } from "../ChampionTile";
import { BuilderChampion, TeamBuilderDataset } from "../../data/teamBuilderData";
import { CostBounds } from "../../utils/teamBuilderSolver";
import { normalizeViSearch } from "../../utils/vietnameseSearch";
export { IconCheck, IconCopy, IconReset } from "../icons";
export { isTauri as isTauriRuntime } from "../../utils/tauri";

export interface LastCombatBoardSnapshot {
  stage: string;
  opponent: string;
  level: number | null;
  portrait_patches: string[];
  captured_at: number;
}

export interface ResolvedCombatBoard {
  stage: string;
  opponent: string;
  level: number | null;
  unitIds: string[];
}

export const IconUnlock = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
  </svg>
);

export const IconLadder = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 20h18" />
    <path d="M5 20V14h4v6" />
    <path d="M10 20V10h4v10" />
    <path d="M15 20V5h4v15" />
  </svg>
);

export const IconCollab = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="7" r="3" />
    <circle cx="17" cy="9" r="2.5" />
    <path d="M3 20v-1a5 5 0 0 1 10 0v1" />
    <path d="M15 20v-1a4 4 0 0 1 6 0v1" />
  </svg>
);

export const IconEmblem = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2 20 6.5v11L12 22l-8-4.5v-11z" />
    <path d="M12 7.5 13.4 10.4 16.5 10.8 14.2 13 14.8 16.1 12 14.6 9.2 16.1 9.8 13 7.5 10.8 10.6 10.4z" />
  </svg>
);

export const IconCapture = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconClipboard = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="2" width="6" height="4" rx="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
  </svg>
);

export const IconSearchGrid = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export const IconRoute = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
    <polyline points="16 7 22 7 22 13" />
  </svg>
);

export const DEFAULT_COST_BOUNDS: CostBounds = {
  c3: [0, 9],
  c4: [0, 9],
  c5: [0, 9],
};

export function normalizeSearch(s: string): string {
  return normalizeViSearch(s);
}

export function roleLabel(
  role: BuilderChampion["role"],
  isCarry: boolean
): { short: string; cls: string; name: string } {
  if (isCarry) return { short: "C", cls: "tb-role-carry", name: tNow("tb.roleCarry") };
  if (role === "tank") return { short: "T", cls: "tb-role-tank", name: tNow("tb.roleTank") };
  if (role === "fighter") return { short: "F", cls: "tb-role-fighter", name: tNow("tb.roleFighter") };
  return { short: "D", cls: "tb-role-dame", name: tNow("tb.roleDame") };
}

interface ChampPickerProps {
  id: string;
  label: string;
  labelClass: string;
  placeholder: string;
  selectedIds: string[];
  dataset: TeamBuilderDataset;
  onAdd: (unitId: string) => void;
  onRemove: (unitId: string) => void;
  extraAction?: React.ReactNode;
}

export function ChampionPicker({
  id,
  label,
  labelClass,
  placeholder,
  selectedIds,
  dataset,
  onAdd,
  onRemove,
  extraAction,
}: ChampPickerProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const matches = useMemo(() => {
    const q = normalizeSearch(query);
    return dataset.champions.filter((u) => {
      if (selectedSet.has(u.id)) return false;
      if (!q) return true;
      const hay = normalizeSearch(`${u.name} ${u.enName}`);
      return hay.includes(q);
    });
  }, [dataset.champions, query, selectedSet]);

  return (
    <div className="tb-picker-box" ref={boxRef}>
      <div className="tb-picker-head">
        <label htmlFor={id} className={`tb-picker-label ${labelClass}`}>
          {label}
          <span className="tb-count-pill">{selectedIds.length}</span>
        </label>
        {extraAction}
      </div>

      {selectedIds.length > 0 && (
        <div className="tb-chip-list">
          {selectedIds.map((uid) => {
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
                onRemove={() => onRemove(uid)}
              />
            );
          })}
        </div>
      )}

      <div className="tb-picker-input-wrap">
        <input
          id={id}
          type="text"
          className="tb-input"
          value={query}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key === "Enter" && matches.length > 0) {
              e.preventDefault();
              onAdd(matches[0].id);
              setQuery("");
            }
          }}
        />

        {open && matches.length > 0 && (
          <div className="tb-picker-dropdown" role="listbox" aria-label={label}>
            {matches.map((u) => (
              <button
                key={u.id}
                type="button"
                role="option"
                aria-selected={false}
                className="tb-picker-option"
                onClick={() => {
                  onAdd(u.id);
                  setQuery("");
                  setOpen(false);
                }}
              >
                {u.imageUrl && (
                  <img
                    src={u.imageUrl}
                    alt=""
                    className={`tb-chip-avatar tb-cost-${Math.min(u.cost, 5)}`}
                    loading="lazy"
                  />
                )}
                <span>{u.name}</span>
                <span className="tb-picker-opt-meta">
                  <span>{u.cost}g</span>
                  <span
                    className={`tb-utier-${u.tier}`}
                    style={{ padding: "1px 5px", borderRadius: 4, fontSize: 10, fontWeight: 700 }}
                  >
                    {u.tier}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}

export function Stepper({ label, value, min, max, onChange }: StepperProps) {
  const { t } = useI18n();
  return (
    <div className="tb-stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="tb-step-btn"
        aria-label={t("tb.decrease", { label })}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <span className="tb-step-val">{value}</span>
      <button
        type="button"
        className="tb-step-btn"
        aria-label={t("tb.increase", { label })}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}
