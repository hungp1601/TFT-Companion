import { useEffect, useMemo, useRef, useState } from "react";
import { GameTooltip, type TooltipData } from "./GameTooltip";
import { ChampionTile } from "./ChampionTile";
import { copyTextToClipboard } from "./MetaCompsPanel";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { getEnabledBuilderModes } from "../config/features";
import {
  BuilderChampion,
  CollabPreset,
  TRAIT_LADDER_MILESTONES,
  TeamBuilderDataset,
  decodeTeamPlannerCode,
  encodeTeamPlannerCode,
  getDefaultLadderTarget,
  loadTeamBuilderDataset,
} from "../data/teamBuilderData";
import {
  BuilderMode,
  CostBounds,
  RoadmapStep,
  SolvedTeam,
  SolverInput,
  SortMode,
  SwapSuggestion,
  UnlockFilter,
  buildLevelRoadmap,
  computeSwapSuggestions,
  solveTeams,
} from "../utils/teamBuilderSolver";
import {
  BoardOcrPayload,
  ParsedBoardCapture,
  parseCapturedBoardOcr,
} from "../utils/boardCaptureParser";
import { matchPortraitPatches } from "../utils/portraitMatcher";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import "../styles/team-builder.css";

interface LastCombatBoardSnapshot {
  stage: string;
  opponent: string;
  level: number | null;
  portrait_patches: string[];
  lines: BoardOcrPayload["lines"];
  captured_at: number;
}

interface ResolvedCombatBoard {
  stage: string;
  opponent: string;
  level: number | null;
  unitIds: string[];
}

function isTauriRuntime(): boolean {
  try {
    return Boolean((window as any).__TAURI_INTERNALS__);
  } catch {
    return false;
  }
}

const IconUnlock = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
  </svg>
);

const IconLadder = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 20h18" />
    <path d="M5 20V14h4v6" />
    <path d="M10 20V10h4v10" />
    <path d="M15 20V5h4v15" />
  </svg>
);

const IconCollab = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="7" r="3" />
    <circle cx="17" cy="9" r="2.5" />
    <path d="M3 20v-1a5 5 0 0 1 10 0v1" />
    <path d="M15 20v-1a4 4 0 0 1 6 0v1" />
  </svg>
);

const IconCapture = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const IconClipboard = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="2" width="6" height="4" rx="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
  </svg>
);

const IconReset = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
  </svg>
);

const IconSearchGrid = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

const IconCopy = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const IconCheck = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const IconRoute = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
    <polyline points="16 7 22 7 22 13" />
  </svg>
);

const DEFAULT_COST_BOUNDS: CostBounds = {
  c3: [0, 9],
  c4: [0, 9],
  c5: [0, 9],
};

function normalizeSearch(s: string): string {
  return normalizeViSearch(s);
}

function roleLabel(role: BuilderChampion["role"], isCarry: boolean): { short: string; cls: string; name: string } {
  if (isCarry) return { short: "C", cls: "tb-role-carry", name: "Tướng gánh (Carry)" };
  if (role === "tank") return { short: "T", cls: "tb-role-tank", name: "Chống chịu (Tank)" };
  if (role === "fighter") return { short: "F", cls: "tb-role-fighter", name: "Đấu sĩ (Fighter)" };
  return { short: "D", cls: "tb-role-dame", name: "Sát thương (Dame)" };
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

function ChampionPicker({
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
                  <span className={`tb-utier-${u.tier}`} style={{ padding: "1px 5px", borderRadius: 4, fontSize: 10, fontWeight: 700 }}>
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

function Stepper({ label, value, min, max, onChange }: StepperProps) {
  return (
    <div className="tb-stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="tb-step-btn"
        aria-label={`Giảm ${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        −
      </button>
      <span className="tb-step-val">{value}</span>
      <button
        type="button"
        className="tb-step-btn"
        aria-label={`Tăng ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
      >
        +
      </button>
    </div>
  );
}

export function TeamBuilderPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { locale } = useI18n();
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });
  const [dataset, setDataset] = useState<TeamBuilderDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureResult, setCaptureResult] = useState<ParsedBoardCapture | null>(null);
  const [captureMsg, setCaptureMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [combatBoard, setCombatBoard] = useState<ResolvedCombatBoard | null>(null);
  const [clipboardOffer, setClipboardOffer] = useState<{ code: string; unitIds: string[] } | null>(null);
  const lastSeenClipRef = useRef<string>("");
  const lastSelfCopiedRef = useRef<string>("");

  const enabledModes = useMemo(() => getEnabledBuilderModes(), []);
  const initialMode: BuilderMode = enabledModes[0] ?? "smeech";

  // Mode & core settings
  const [mode, setMode] = useState<BuilderMode>(initialMode);
  const [level, setLevel] = useState<number>(initialMode === "smeech" ? 9 : 8);
  const [tacticianSlot, setTacticianSlot] = useState<boolean>(false);
  const [targetTraits, setTargetTraits] = useState<number>(
    initialMode === "smeech" ? 9 : initialMode === "ladder" ? getDefaultLadderTarget(8) : 0
  );
  const [minTank, setMinTank] = useState<number>(initialMode === "ladder" ? 2 : 3);
  const [minDame, setMinDame] = useState<number>(initialMode === "ladder" ? 2 : 3);
  const [kdaStars, setKdaStars] = useState<1 | 2 | 3>(2);
  const [unlockFilter, setUnlockFilter] = useState<UnlockFilter>("all");
  const [forceJazz, setForceJazz] = useState<0 | 2 | 3 | 4>(0);
  const [minCollab, setMinCollab] = useState<3 | 5>(3);
  const [costBounds, setCostBounds] = useState<CostBounds>(DEFAULT_COST_BOUNDS);

  // Champion & emblem selections
  const [carryIds, setCarryIds] = useState<string[]>([]);
  const [includeIds, setIncludeIds] = useState<string[]>([]);
  const [excludeIds, setExcludeIds] = useState<string[]>([]);
  const [collabIds, setCollabIds] = useState<string[]>([]);
  const [selectedCollabPresetId, setSelectedCollabPresetId] = useState<string | null>(null);
  const [collabSearch, setCollabSearch] = useState<string>("");
  const [emblemTraitIds, setEmblemTraitIds] = useState<string[]>([]);

  // Planner code input
  const [plannerInput, setPlannerInput] = useState("");
  const [plannerFeedback, setPlannerFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Solver results & UI state
  const [solving, setSolving] = useState(false);
  const [results, setResults] = useState<SolvedTeam[] | null>(null);
  const [swaps, setSwaps] = useState<SwapSuggestion[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>("total");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [roadmaps, setRoadmaps] = useState<Record<string, RoadmapStep[]>>({});
  const [openRoadmapId, setOpenRoadmapId] = useState<string | null>(null);
  const [collabDropdownOpen, setCollabDropdownOpen] = useState(false);
  const collabBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (collabBoxRef.current && !collabBoxRef.current.contains(e.target as Node)) {
        setCollabDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Load dataset once
  useEffect(() => {
    let alive = true;
    loadTeamBuilderDataset()
      .then((ds) => {
        if (!alive) return;
        setDataset(ds);
        setExcludeIds(ds.defaultExcludedIds);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(String(err));
      });
    return () => {
      alive = false;
    };
  }, []);

  // Auto-sync latest PvP combat board (Damage Meter 2D portrait matching)
  useEffect(() => {
    if (!dataset || !isTauriRuntime()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;

    const loadCombatBoard = async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const snap = await invoke<LastCombatBoardSnapshot | null>("get_last_combat_board");
        if (!alive || !snap) return;
        const fromPortraits = await matchPortraitPatches(snap.portrait_patches, dataset.champions);
        const fromOcr = parseCapturedBoardOcr(
          {
            ok: true,
            lines: snap.lines,
            portrait_patches: snap.portrait_patches,
            image_width: 0,
            image_height: 0,
            elapsed_ms: 0,
          },
          dataset
        ).boardUnitIds;
        const merged = Array.from(new Set([...fromOcr, ...fromPortraits])).slice(0, 10);
        if (alive && merged.length > 0) {
          setCombatBoard({
            stage: snap.stage,
            opponent: snap.opponent,
            level: snap.level,
            unitIds: merged,
          });
        }
      } catch {
        // ignore
      }
    };

    void loadCombatBoard();
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("combat-board-captured", () => void loadCombatBoard()))
      .then((fn) => {
        if (alive) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      alive = false;
      unlisten?.();
    };
  }, [dataset]);

  // Lightweight auto-clipboard watcher for new 02...TFTSet19 Team Planner codes (only while mounted & visible)
  useEffect(() => {
    if (!dataset || !isTauriRuntime()) return;
    let alive = true;
    const pollClipboard = async () => {
      if (!alive || document.visibilityState !== "visible") return;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const text = (await invoke<string>("read_from_clipboard"))?.trim() ?? "";
        if (!text || text === lastSeenClipRef.current || text === lastSelfCopiedRef.current) {
          return;
        }
        lastSeenClipRef.current = text;
        if (!/02[0-9a-f]{6,}TFTSet19/i.test(text)) return;
        const parsed = decodeTeamPlannerCode(text, dataset.codeToChampionId);
        if (alive && !parsed.error && parsed.unitIds.length > 0) {
          setClipboardOffer({ code: text, unitIds: parsed.unitIds });
        }
      } catch {
        // ignore
      }
    };

    void pollClipboard();
    const timer = window.setInterval(() => void pollClipboard(), 2200);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [dataset]);

  const currentSlots = level + (mode === "ladder" && tacticianSlot ? 1 : 0);

  // Mode switch preserves champion groups, emblems, and cost bounds
  const handleSwitchMode = (nextMode: BuilderMode) => {
    setMode(nextMode);
    setResults(null);
    setSwaps([]);
    setOpenRoadmapId(null);
    setRoadmaps({});
    if (nextMode === "smeech") {
      setLevel(9);
      setTacticianSlot(false);
      setTargetTraits(9);
      setMinTank(3);
      setMinDame(3);
    } else if (nextMode === "ladder") {
      setLevel(8);
      setTacticianSlot(false);
      setTargetTraits(getDefaultLadderTarget(8));
      setMinTank(2);
      setMinDame(2);
    } else {
      setLevel(8);
      setTacticianSlot(false);
      setTargetTraits(0);
      setMinTank(3);
      setMinDame(3);
    }
  };

  const handleLevelChange = (nextLv: number) => {
    setLevel(nextLv);
    if (mode === "ladder") {
      setTargetTraits(getDefaultLadderTarget(nextLv + (tacticianSlot ? 1 : 0)));
    }
  };

  const handleToggleTactician = () => {
    const next = !tacticianSlot;
    setTacticianSlot(next);
    if (mode === "ladder") {
      setTargetTraits(getDefaultLadderTarget(level + (next ? 1 : 0)));
    }
  };

  // Mutual exclusion rules
  const addCarry = (id: string) => {
    setCarryIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setIncludeIds((prev) => prev.filter((x) => x !== id));
    setExcludeIds((prev) => prev.filter((x) => x !== id));
  };

  const addInclude = (id: string) => {
    if (carryIds.includes(id)) return;
    setIncludeIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setExcludeIds((prev) => prev.filter((x) => x !== id));
  };

  const addExclude = (id: string) => {
    setExcludeIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setCarryIds((prev) => prev.filter((x) => x !== id));
    setIncludeIds((prev) => prev.filter((x) => x !== id));
    setCollabIds((prev) => prev.filter((x) => x !== id));
  };

  const handleSelectCollabPreset = (preset: CollabPreset) => {
    if (selectedCollabPresetId === preset.id) {
      setSelectedCollabPresetId(null);
      setCollabIds([]);
      return;
    }
    setSelectedCollabPresetId(preset.id);
    setCollabIds(preset.unitIds);
    // Remove selected collab champs from exclude list so they can be fielded
    const cSet = new Set(preset.unitIds);
    setExcludeIds((prev) => prev.filter((id) => !cSet.has(id)));
  };

  const handleAddEmblem = (traitId: string) => {
    setEmblemTraitIds((prev) => {
      if (prev.length >= 3) return prev;
      return [...prev, traitId];
    });
  };

  const handleRemoveEmblem = (traitId: string) => {
    setEmblemTraitIds((prev) => {
      const idx = prev.lastIndexOf(traitId);
      if (idx === -1) return prev;
      const next = prev.slice();
      next.splice(idx, 1);
      return next;
    });
  };

  const buildSolverInput = (overrides?: Partial<SolverInput>): SolverInput => ({
    mode,
    level,
    tacticianSlot,
    targetTraits,
    minTank,
    minDame,
    kdaStars,
    unlockFilter,
    forceJazz,
    minCollab,
    carryIds,
    includeIds,
    excludeIds,
    collabIds,
    emblemTraitIds,
    costBounds,
    maxResults: 12,
    ...overrides,
  });

  const runSolve = (overrides?: Partial<SolverInput>) => {
    if (!dataset) return;
    const req = buildSolverInput(overrides);
    if (req.mode === "collab" && req.collabIds.length < req.minCollab) return;
    setSolving(true);
    setOpenRoadmapId(null);
    setRoadmaps({});
    window.setTimeout(() => {
      const solved = solveTeams(dataset, req);
      const swapList = computeSwapSuggestions(dataset, req);
      setResults(solved);
      setSwaps(swapList);
      setSolving(false);
    }, 25);
  };

  const applyPlannerCode = (raw: string) => {
    if (!dataset) return;
    const parsed = decodeTeamPlannerCode(raw, dataset.codeToChampionId);
    if (parsed.error === "wrong_set") {
      setPlannerFeedback({ ok: false, msg: "Mã này không thuộc Mùa 19 (TFTSet19)." });
      return;
    }
    if (parsed.error || parsed.unitIds.length === 0) {
      setPlannerFeedback({ ok: false, msg: "Không nhận diện được mã đội hình hợp lệ (bắt đầu bằng 02...TFTSet19)." });
      return;
    }
    const ids = parsed.unitIds;
    const idSet = new Set(ids);
    const nextInclude = ids.filter((id) => !carryIds.includes(id));
    const nextExclude = excludeIds.filter((id) => !idSet.has(id));
    let nextLevel = level;
    if (ids.length > level) nextLevel = Math.min(10, ids.length);
    let nextTarget = targetTraits;
    if (mode === "ladder" && nextLevel !== level) {
      nextTarget = getDefaultLadderTarget(nextLevel + (tacticianSlot ? 1 : 0));
    }
    setIncludeIds(nextInclude);
    setExcludeIds(nextExclude);
    setLevel(nextLevel);
    setTargetTraits(nextTarget);
    setPlannerFeedback({ ok: true, msg: `Đã nhập ${ids.length} tướng vào Bắt buộc có.` });
    runSolve({
      includeIds: nextInclude,
      excludeIds: nextExclude,
      level: nextLevel,
      targetTraits: nextTarget,
    });
  };

  const handleResetAll = () => {
    if (!dataset) return;
    setCarryIds([]);
    setIncludeIds([]);
    setExcludeIds(dataset.defaultExcludedIds);
    setCollabIds([]);
    setSelectedCollabPresetId(null);
    setCollabSearch("");
    setEmblemTraitIds([]);
    setForceJazz(0);
    setKdaStars(2);
    setUnlockFilter("all");
    setCostBounds(DEFAULT_COST_BOUNDS);
    setPlannerInput("");
    setPlannerFeedback(null);
    setCaptureResult(null);
    setCaptureMsg(null);
    setResults(null);
    setSwaps([]);
    setOpenRoadmapId(null);
    setRoadmaps({});
    handleSwitchMode(mode);
  };

  const handlePasteFromClipboard = async () => {
    if (!dataset) return;
    setCaptureMsg(null);
    try {
      let clipText = "";
      if (isTauriRuntime()) {
        const { invoke } = await import("@tauri-apps/api/core");
        clipText = await invoke<string>("read_from_clipboard");
      } else {
        clipText = await navigator.clipboard.readText();
      }
      if (!clipText || !clipText.trim()) {
        setCaptureMsg({ ok: false, text: "Clipboard đang trống. Hãy sao chép mã đội hình (02...TFTSet19) trong TFT." });
        return;
      }
      setPlannerInput(clipText.trim());
      applyPlannerCode(clipText);
    } catch (err) {
      setCaptureMsg({ ok: false, text: `Không đọc được Clipboard: ${String(err)}` });
    }
  };

  const handleCaptureBoard = async () => {
    if (!dataset || capturing) return;
    setCapturing(true);
    setCaptureMsg(null);
    setCaptureResult(null);

    try {
      if (!isTauriRuntime()) {
        setCaptureMsg({
          ok: false,
          text: "Capture màn hình TFT hoạt động trong ứng dụng Desktop (Tauri). Ở chế độ trình duyệt, dùng Dán từ Clipboard.",
        });
        return;
      }
      const { invoke } = await import("@tauri-apps/api/core");
      const payload = await invoke<BoardOcrPayload>("capture_tft_board_ocr", {
        imagePath: null,
        lang: locale,
      });

      if (!payload.ok) {
        setCaptureMsg({
          ok: false,
          text: payload.error || "Không chụp được cửa sổ TFT. Kiểm tra quyền Ghi màn hình trong Cài đặt.",
        });
        return;
      }

      const parsed = parseCapturedBoardOcr(payload, dataset);
      const portraitIds =
        payload.portrait_patches && payload.portrait_patches.length > 0
          ? await matchPortraitPatches(payload.portrait_patches, dataset.champions)
          : [];
      const detectedUnits = Array.from(new Set([...parsed.boardUnitIds, ...portraitIds])).slice(0, 10);
      setCaptureResult(parsed);
      let nextLevel = level;
      if (parsed.detectedLevel && parsed.detectedLevel >= 4 && parsed.detectedLevel <= 10) {
        nextLevel = Math.max(mode === "ladder" ? 4 : 5, parsed.detectedLevel);
      } else if (detectedUnits.length > level) {
        nextLevel = Math.min(10, detectedUnits.length);
      }

      let nextTarget = targetTraits;
      if (mode === "ladder" && nextLevel !== level) {
        nextTarget = getDefaultLadderTarget(nextLevel + (tacticianSlot ? 1 : 0));
      }

      let nextCollabIds = collabIds;
      if (mode === "collab" && parsed.matchedCollabPresetId && collabIds.length < minCollab) {
        const preset = dataset.collabSets.find((p) => p.id === parsed.matchedCollabPresetId);
        if (preset) {
          setSelectedCollabPresetId(preset.id);
          nextCollabIds = preset.unitIds;
          setCollabIds(preset.unitIds);
        }
      }

      if (detectedUnits.length === 0) {
        const extra =
          parsed.shopUnitIds.length > 0
            ? ` Nhận diện được ${parsed.shopUnitIds.length} tướng trong Shop bên dưới.`
            : parsed.detectedTraitIds.length > 0
            ? ` Nhận diện được ${parsed.detectedTraitIds.length} tộc hệ.`
            : "";
        setCaptureMsg({
          ok: false,
          text: `Chưa thấy tên tướng trên sân (${parsed.elapsedMs}ms).${extra} Mở Kế Hoạch Đội Hình hoặc bảng Sát Thương trong TFT rồi bấm lại, hoặc dùng Dán từ Clipboard.`,
        });
        if (nextLevel !== level) {
          setLevel(nextLevel);
          setTargetTraits(nextTarget);
        }
        return;
      }

      const detSet = new Set(detectedUnits);
      const nextInclude = detectedUnits.filter((id) => !carryIds.includes(id));
      const nextExclude = excludeIds.filter((id) => !detSet.has(id) && !nextCollabIds.includes(id));

      setIncludeIds(nextInclude);
      setExcludeIds(nextExclude);
      setLevel(nextLevel);
      setTargetTraits(nextTarget);

      setCaptureMsg({
        ok: true,
        text: `Đã bắt ${detectedUnits.length} tướng${
          parsed.detectedLevel ? ` · Lv.${parsed.detectedLevel}` : ""
        }${parsed.detectedTraitIds.length > 0 ? ` · ${parsed.detectedTraitIds.length} tộc` : ""} (${parsed.elapsedMs}ms).`,
      });

      runSolve({
        includeIds: nextInclude,
        excludeIds: nextExclude,
        level: nextLevel,
        targetTraits: nextTarget,
        collabIds: nextCollabIds,
      });
    } catch (err) {
      setCaptureMsg({ ok: false, text: `Lỗi capture: ${String(err)}` });
    } finally {
      setCapturing(false);
    }
  };

  const handleCopyTeam = async (team: SolvedTeam) => {
    if (!dataset) return;
    const code = encodeTeamPlannerCode(
      team.units.map((u) => u.id),
      dataset.championById
    );
    if (!code) return;
    lastSelfCopiedRef.current = code;
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopiedId(team.id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === team.id ? null : cur));
    }, 1600);
  };

  const handleToggleRoadmap = (team: SolvedTeam) => {
    if (!dataset) return;
    if (openRoadmapId === team.id) {
      setOpenRoadmapId(null);
      return;
    }
    setOpenRoadmapId(team.id);
    if (!roadmaps[team.id]) {
      const steps = buildLevelRoadmap(dataset, buildSolverInput(), team);
      setRoadmaps((prev) => ({ ...prev, [team.id]: steps }));
    }
  };

  const filteredCollabSets = useMemo(() => {
    if (!dataset) return [];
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

  const sortedResults = useMemo(() => {
    if (!results) return null;
    const copy = results.slice();
    if (sortMode === "tier") {
      copy.sort((a, b) => b.tierScore - a.tierScore || b.totalScore - a.totalScore);
    } else if (sortMode === "traits") {
      copy.sort((a, b) => b.activeTraitCount - a.activeTraitCount || b.totalScore - a.totalScore);
    } else {
      copy.sort((a, b) => b.totalScore - a.totalScore || b.activeTraitCount - a.activeTraitCount);
    }
    return copy;
  }, [results, sortMode]);

  const carrySet = useMemo(() => new Set(carryIds), [carryIds]);
  const includeSet = useMemo(() => new Set(includeIds), [includeIds]);
  const collabSet = useMemo(() => new Set(collabIds), [collabIds]);

  const canSolve =
    Boolean(dataset) &&
    !solving &&
    (mode !== "collab" || collabIds.length >= minCollab);

  const modeSubtitle =
    mode === "smeech"
      ? `Cấp ${level} · bật từ ${targetTraits} tộc hệ không độc nhất (điều kiện mở khóa Smeech), chấm điểm theo Tier tướng MetaTFT.`
      : mode === "ladder"
      ? `Thứ Hạng Tộc Hệ · ${currentSlots} ô (${tacticianSlot ? "kèm +1 Chiến Thuật" : `Lv.${level}`}), đạt mốc ${targetTraits} tộc kèm lộ trình Lv.3 → 10.`
      : `Chọn bộ Collab của trận (${minCollab} mốc) · tối ưu sức mạnh đội hình, Tank 4+ vàng và Tier tướng.`;

  const levelChoices = mode === "ladder" ? [4, 5, 6, 7, 8, 9, 10] : [5, 6, 7, 8, 9, 10];

  if (loadError) {
    return (
      <div className="tb-state-box">
        <p className="tb-state-title">Không tải được dữ liệu tướng Mùa 19</p>
        <span>{loadError}</span>
        <button type="button" className="tb-btn" onClick={() => window.location.reload()}>
          Thử tải lại
        </button>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className="tb-state-box">
        <span className="hex-spinner" />
        <p className="tb-state-title">Đang tải dữ liệu tướng, tộc hệ và Tier Mùa 19...</p>
      </div>
    );
  }

  const goalMetCount = sortedResults?.filter((t) => t.meetsGoal).length ?? 0;

  const mainContent = (
    <section
      className={`tb-root ${overlayMode ? "tb-root-overlay" : "tb-root-desktop"}`}
      aria-label="Ghép đội hình đa tộc hệ Mùa 19"
    >
      {/* Overlay Header (draggable) */}
      {overlayMode && (
        <div
          className={`hex-meta-header hex-drag-handle tb-overlay-header ${drag.dragging ? "hex-dragging" : ""}`}
          onPointerDown={drag.onPointerDown}
        >
          <div className="tb-overlay-title-row">
            <h2 className="hex-meta-title" style={{ margin: 0 }}>
              Ghép bài Mùa 19
            </h2>
            <div className="tb-mode-tabs tb-mode-tabs-compact" role="tablist" aria-label="Chế độ ghép đội hình">
              {enabledModes.includes("smeech") && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "smeech"}
                  className="tb-mode-tab"
                  onClick={() => handleSwitchMode("smeech")}
                >
                  <IconUnlock />
                  <span>Smeech</span>
                </button>
              )}
              {enabledModes.includes("ladder") && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "ladder"}
                  className="tb-mode-tab"
                  onClick={() => handleSwitchMode("ladder")}
                >
                  <IconLadder />
                  <span>Thứ Hạng</span>
                </button>
              )}
              {enabledModes.includes("collab") && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "collab"}
                  className="tb-mode-tab"
                  onClick={() => handleSwitchMode("collab")}
                >
                  <IconCollab />
                  <span>Collab</span>
                </button>
              )}
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              className="hex-small-btn"
              onClick={onClose}
              aria-label="Đóng bảng ghép bài"
            >
              ✕
            </button>
          )}
        </div>
      )}

      <div className={overlayMode ? "tb-overlay-scroll" : "tb-dashboard-body"}>
        {/* Top Control Workbench (Full-width on Desktop, compact stack on Overlay) */}
        <section className={overlayMode ? "tb-rail-overlay" : "tb-workbench"} aria-label="Bảng điều khiển Xưởng Ghép Bài">
          {!overlayMode && (
            <div className="tb-wb-top">
              <div className="tb-heading-group">
                <h2 className="tb-title">Xưởng Ghép Bài</h2>
                <p className="tb-subtitle">{modeSubtitle}</p>
              </div>
              <div className="tb-mode-tabs" role="tablist" aria-label="Chế độ ghép đội hình">
                {enabledModes.includes("smeech") && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "smeech"}
                    className={`tb-mode-tab ${mode === "smeech" ? "tb-mode-tab-active" : ""}`}
                    onClick={() => handleSwitchMode("smeech")}
                  >
                    <IconUnlock />
                    <span>Mở khóa Smeech</span>
                  </button>
                )}
                {enabledModes.includes("ladder") && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "ladder"}
                    className={`tb-mode-tab ${mode === "ladder" ? "tb-mode-tab-active" : ""}`}
                    onClick={() => handleSwitchMode("ladder")}
                  >
                    <IconLadder />
                    <span>Thứ Hạng Tộc Hệ</span>
                  </button>
                )}
                {enabledModes.includes("collab") && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === "collab"}
                    className={`tb-mode-tab ${mode === "collab" ? "tb-mode-tab-active" : ""}`}
                    onClick={() => handleSwitchMode("collab")}
                  >
                    <IconCollab />
                    <span>Ghép Collab</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Action Bar: Level Strip + Mode Goal + Primary Solve */}
          <div className="tb-action-bar">
            <div className="tb-level-strip" role="radiogroup" aria-label="Cấp độ đội hình">
              {levelChoices.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  role="radio"
                  aria-checked={level === lv}
                  className={`tb-level-btn ${level === lv ? "tb-level-btn-active" : ""}`}
                  onClick={() => handleLevelChange(lv)}
                >
                  Lv.{lv}
                </button>
              ))}
            </div>

            {mode === "smeech" && (
              <div className="tb-adv-row">
                <span className="tb-field-label">Tộc cần bật</span>
                <Stepper label="Tộc cần bật" value={targetTraits} min={1} max={14} onChange={setTargetTraits} />
              </div>
            )}

            {mode === "ladder" && (
              <div className="tb-adv-row">
                <span className="tb-field-label">Mốc tộc</span>
                <div className="tb-seg-group" role="group" aria-label="Mốc lõi Thứ Hạng Tộc Hệ">
                  {TRAIT_LADDER_MILESTONES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`tb-seg-btn ${targetTraits === m ? "tb-seg-btn-active" : ""}`}
                      onClick={() => setTargetTraits(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`tb-seg-btn ${tacticianSlot ? "tb-seg-btn-active" : ""}`}
                  onClick={handleToggleTactician}
                  aria-pressed={tacticianSlot}
                >
                  {tacticianSlot ? "✓ +1 Ô" : "+1 Ô"}
                </button>
                <span className="tb-hint-text">{currentSlots} ô</span>
              </div>
            )}

            <div className="tb-rail-solve-row" style={{ marginLeft: "auto" }}>
              <button
                type="button"
                className="tb-btn tb-btn-ghost"
                onClick={handleResetAll}
                title="Đặt lại toàn bộ lựa chọn"
                aria-label="Đặt lại toàn bộ lựa chọn"
              >
                <IconReset />
              </button>
              <button
                type="button"
                className="tb-btn tb-btn-primary"
                disabled={!canSolve}
                onClick={() => runSolve()}
              >
                <IconSearchGrid />
                <span>{solving ? "Đang tính..." : "Ghép đội hình"}</span>
              </button>
            </div>
          </div>

          {/* Quick Capture & Planner Code Row */}
          <div className="tb-capture-bar">
            <div className="tb-wb-capture-row">
              <div className="tb-capture-actions">
                <button
                  type="button"
                  className="tb-btn tb-btn-capture tb-btn-sm"
                  disabled={capturing}
                  onClick={() => void handleCaptureBoard()}
                >
                  <IconCapture />
                  <span>{capturing ? "Đang quét..." : "Bắt đội hình"}</span>
                </button>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => void handlePasteFromClipboard()}
                >
                  <IconClipboard />
                  <span>Clipboard</span>
                </button>
              </div>

              <div className="tb-code-input-wrap" style={{ flex: "1 1 240px" }}>
                <label htmlFor="tb-planner-code" className="tb-sr-only">
                  Dán mã đội hình Team Planner
                </label>
                <input
                  id="tb-planner-code"
                  type="text"
                  className="tb-input tb-input-mono"
                  value={plannerInput}
                  placeholder="Dán mã 02...TFTSet19"
                  onChange={(e) => {
                    const v = e.target.value;
                    setPlannerInput(v);
                    setPlannerFeedback(null);
                  }}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData("text");
                    if (/02[0-9a-f]{3}/i.test(text)) {
                      e.preventDefault();
                      setPlannerInput(text.trim());
                      applyPlannerCode(text);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && plannerInput.trim()) {
                      applyPlannerCode(plannerInput);
                    }
                  }}
                />
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  disabled={!plannerInput.trim()}
                  onClick={() => applyPlannerCode(plannerInput)}
                >
                  Dùng
                </button>
              </div>
            </div>
            {plannerFeedback && (
              <div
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
                <span>Mã mới ({clipboardOffer.unitIds.length} tướng)</span>
              </span>
              <button
                type="button"
                className="tb-btn tb-btn-sm tb-btn-capture"
                onClick={() => {
                  const code = clipboardOffer.code;
                  setClipboardOffer(null);
                  setPlannerInput(code);
                  applyPlannerCode(code);
                }}
              >
                Nhập & Ghép
              </button>
              <button
                type="button"
                className="tb-btn tb-btn-sm tb-btn-ghost"
                onClick={() => setClipboardOffer(null)}
              >
                Bỏ
              </button>
            </div>
          )}

          {combatBoard && combatBoard.unitIds.length > 0 && (
            <div className="tb-capture-shop">
              <span className="tb-hint-text">
                Vừa giao tranh (Round {combatBoard.stage} · {combatBoard.unitIds.length} tướng):
              </span>
              <div className="tb-chip-list">
                {combatBoard.unitIds.map((uid) => {
                  const u = dataset.championById[uid];
                  if (!u) return null;
                  return (
                    <ChampionTile
                      key={uid}
                      name={u.name}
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
                  onClick={() => {
                    const nextInc = combatBoard.unitIds.filter((id) => !carrySet.has(id));
                    const cSet = new Set(combatBoard.unitIds);
                    const nextEx = excludeIds.filter((id) => !cSet.has(id));
                    const nextLv =
                      combatBoard.level && combatBoard.level >= 4 && combatBoard.level <= 10
                        ? Math.max(mode === "ladder" ? 4 : 5, combatBoard.level)
                        : level;
                    const nextTarget =
                      mode === "ladder" && nextLv !== level
                        ? getDefaultLadderTarget(nextLv + (tacticianSlot ? 1 : 0))
                        : targetTraits;
                    setIncludeIds(nextInc);
                    setExcludeIds(nextEx);
                    setLevel(nextLv);
                    setTargetTraits(nextTarget);
                    runSolve({
                      includeIds: nextInc,
                      excludeIds: nextEx,
                      level: nextLv,
                      targetTraits: nextTarget,
                    });
                  }}
                >
                  Nạp & Ghép
                </button>
              </div>
            </div>
          )}

          {captureMsg && (
            <div
              className={`tb-code-feedback ${
                captureMsg.ok ? "tb-code-feedback-ok" : "tb-code-feedback-err"
              }`}
            >
              {captureMsg.text}
            </div>
          )}

          {captureResult && captureResult.inferredBoardUnitIds.length > 0 && (
            <div className="tb-capture-shop">
              <span className="tb-hint-text">Suy luận từ Tộc Hệ ({captureResult.detectedTraitIds.length} tộc):</span>
              <div className="tb-chip-list">
                {captureResult.inferredBoardUnitIds.map((uid) => {
                  const u = dataset.championById[uid];
                  if (!u) return null;
                  const alreadyIn = includeSet.has(uid) || carrySet.has(uid);
                  return (
                    <ChampionTile
                      key={uid}
                      name={u.name}
                      cost={u.cost}
                      imageUrl={u.imageUrl}
                      tags={u.traits}
                      showName
                      size="sm"
                      active={alreadyIn}
                      onClick={() => addInclude(uid)}
                    />
                  );
                })}
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => {
                    const nextInc = Array.from(
                      new Set([...includeIds, ...captureResult.inferredBoardUnitIds])
                    ).filter((id) => !carrySet.has(id));
                    setIncludeIds(nextInc);
                    runSolve({ includeIds: nextInc });
                  }}
                >
                  Dùng tất cả
                </button>
              </div>
            </div>
          )}

          {captureResult && captureResult.shopUnitIds.length > 0 && (
            <div className="tb-capture-shop">
              <span className="tb-hint-text">Shop vừa quét:</span>
              <div className="tb-chip-list">
                {captureResult.shopUnitIds.map((uid) => {
                  const u = dataset.championById[uid];
                  if (!u) return null;
                  const alreadyIn = includeSet.has(uid) || carrySet.has(uid);
                  return (
                    <ChampionTile
                      key={uid}
                      name={u.name}
                      cost={u.cost}
                      imageUrl={u.imageUrl}
                      tags={u.traits}
                      showName
                      size="sm"
                      active={alreadyIn}
                      onClick={() => addInclude(uid)}
                    />
                  );
                })}
              </div>
            </div>
          )}
          </div>

          {/* Mode-specific Collab Preset Dropdown */}
          {mode === "collab" && (
            <div className="tb-collab-panel" ref={collabBoxRef}>
              <div className="tb-adv-row">
                <span className="tb-field-label">Mốc Collab</span>
                <div className="tb-seg-group">
                  {([3, 5] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`tb-seg-btn ${minCollab === m ? "tb-seg-btn-active" : ""}`}
                      onClick={() => setMinCollab(m)}
                    >
                      {m} Collab
                    </button>
                  ))}
                </div>

                <div className="tb-collab-select-wrap">
                  <input
                    id="tb-collab-search"
                    aria-label="Tìm tướng Collab"
                    type="text"
                    className="tb-input"
                    value={collabSearch}
                    placeholder="Chọn hoặc gõ tên tướng Collab (vd: jinx gnar)..."
                    onFocus={() => setCollabDropdownOpen(true)}
                    onClick={() => setCollabDropdownOpen(true)}
                    onChange={(e) => {
                      setCollabSearch(e.target.value);
                      setCollabDropdownOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setCollabDropdownOpen(false);
                      if (e.key === "Enter" && filteredCollabSets.length > 0) {
                        e.preventDefault();
                        handleSelectCollabPreset(filteredCollabSets[0]);
                        setCollabDropdownOpen(false);
                      }
                    }}
                  />
                  {collabDropdownOpen && (
                    <div className="tb-collab-dropdown" role="listbox" aria-label="Danh sách 40 bộ Collab mùa 19">
                      {filteredCollabSets.length === 0 ? (
                        <div className="tb-hint-text" style={{ padding: "8px 10px" }}>
                          Không tìm thấy bộ Collab phù hợp.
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
                                handleSelectCollabPreset(preset);
                                setCollabDropdownOpen(false);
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
                  <span className="tb-pill tb-pill-ok">
                    Đã chọn {collabIds.length} tướng
                  </span>
                ) : (
                  <span className="tb-warn-text">Chọn 1 bộ Collab</span>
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
                    onClick={() => {
                      setCollabIds([]);
                      setCollabSearch("");
                    }}
                  >
                    Đổi bộ
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3-Column Champion Pickers (All visible at once, zero extra tabs) */}
          <div className="tb-pickers-grid">
            <ChampionPicker
              id="tb-pick-include"
              label="Có sẵn trên sân"
              labelClass="tb-picker-label-include"
              placeholder="Tìm tướng đã có trên sân..."
              selectedIds={includeIds}
              dataset={dataset}
              onAdd={addInclude}
              onRemove={(id) => setIncludeIds((prev) => prev.filter((x) => x !== id))}
            />
            <ChampionPicker
              id="tb-pick-carry"
              label="Tướng gánh (Carry)"
              labelClass="tb-picker-label-carry"
              placeholder="Tìm tướng muốn gánh team..."
              selectedIds={carryIds}
              dataset={dataset}
              onAdd={addCarry}
              onRemove={(id) => setCarryIds((prev) => prev.filter((x) => x !== id))}
            />
            <ChampionPicker
              id="tb-pick-exclude"
              label="Không dùng"
              labelClass="tb-picker-label-exclude"
              placeholder="Loại tướng không muốn dùng..."
              selectedIds={excludeIds}
              dataset={dataset}
              onAdd={addExclude}
              onRemove={(id) => setExcludeIds((prev) => prev.filter((x) => x !== id))}
              extraAction={
                excludeIds.length > 0 ? (
                  <button
                    type="button"
                    className="tb-btn tb-btn-ghost tb-btn-sm"
                    onClick={() => setExcludeIds([])}
                  >
                    Xóa hết
                  </button>
                ) : (
                  <button
                    type="button"
                    className="tb-btn tb-btn-ghost tb-btn-sm"
                    onClick={() => setExcludeIds(dataset.defaultExcludedIds)}
                  >
                    Mặc định 7
                  </button>
                )
              }
            />
          </div>

          {/* Always-visible Emblem / Trait Crest Strip */}
          <div className="tb-emblem-bar">
            <div className="tb-adv-group-title" style={{ marginBottom: 0 }}>
              <span>Ấn / Lõi tộc hệ đang cầm ({emblemTraitIds.length}/3)</span>
              {emblemTraitIds.length > 0 && (
                <button
                  type="button"
                  className="tb-btn tb-btn-ghost tb-btn-sm"
                  onClick={() => setEmblemTraitIds([])}
                >
                  Bỏ chọn
                </button>
              )}
            </div>
            <div className="tb-emblem-grid">
              {dataset.emblems.map((emb) => {
                const count = emblemTraitIds.filter((t) => t === emb.traitId).length;
                const active = count > 0;
                const tip = `${emb.name}${count > 0 ? ` (×${count})` : ""} — Chuột trái: +1 · Chuột phải: -1`;
                return (
                  <button
                    key={emb.id}
                    type="button"
                    className={`tb-emblem-btn ${active ? "tb-emblem-btn-active" : ""}`}
                    aria-pressed={active}
                    aria-label={tip}
                    title={tip}
                    onClick={() => handleAddEmblem(emb.traitId)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      handleRemoveEmblem(emb.traitId);
                    }}
                  >
                    {emb.imageUrl ? (
                      <img src={emb.imageUrl} alt={emb.name} className="tb-emblem-img" loading="lazy" />
                    ) : (
                      <span style={{ fontSize: 10 }}>{emb.name.slice(0, 3)}</span>
                    )}
                    {count > 1 && <span className="tb-emblem-count">×{count}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible Advanced Filters (2-col on Desktop, 1-col on Overlay/Mobile) */}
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
                    <Stepper label="Tank tối thiểu" value={minTank} min={0} max={6} onChange={setMinTank} />
                  </div>
                  <div className="tb-adv-row">
                    <span className="tb-field-label">Dame ≥</span>
                    <Stepper label="Dame tối thiểu" value={minDame} min={0} max={6} onChange={setMinDame} />
                  </div>
                  <div className="tb-adv-row">
                    <span className="tb-field-label">K/DA</span>
                    <div className="tb-seg-group">
                      {([1, 2, 3] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`tb-seg-btn ${kdaStars === s ? "tb-seg-btn-active" : ""}`}
                          onClick={() => setKdaStars(s)}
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
                          onClick={() => setUnlockFilter(val)}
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
                          onClick={() => setForceJazz(j)}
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
                            setCostBounds((prev) => ({ ...prev, [key]: [v, Math.max(v, prev[key][1])] }))
                          }
                        />
                        <span className="tb-hint-text">→</span>
                        <Stepper
                          label={`Tối đa ${label}`}
                          value={costBounds[key][1]}
                          min={costBounds[key][0]}
                          max={9}
                          onChange={(v) =>
                            setCostBounds((prev) => ({ ...prev, [key]: [Math.min(v, prev[key][0]), v] }))
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </details>
        </section>

        {/* Right Main Results Canvas */}
        <div className="tb-main-stage">

      {/* Swap Suggestions */}
      {swaps.length > 0 && (
        <div className="tb-swap-panel">
          <h3 className="tb-swap-title">Gợi ý đổi 1 tướng nhanh từ sân hiện tại</h3>
          <div className="tb-swap-grid">
            {swaps.map((sw, idx) => (
              <div key={idx} className="tb-swap-card">
                <div className="tb-swap-pair">
                  {sw.remove.map((u) => (
                    <span key={u.id} style={{ color: "var(--status-danger)" }}>
                      −{u.name}
                    </span>
                  ))}
                  <span className="tb-hint-text">→</span>
                  {sw.add.map((u) => (
                    <span key={u.id} style={{ color: "var(--status-ok)", fontWeight: 600 }}>
                      +{u.name}
                    </span>
                  ))}
                  <span className="tb-count-pill">{sw.resultingTraits} tộc</span>
                </div>
                <button
                  type="button"
                  className="tb-btn tb-btn-sm"
                  onClick={() => {
                    const nextInc = sw.resultingUnitIds.filter((id) => !carrySet.has(id));
                    setIncludeIds(nextInc);
                    runSolve({ includeIds: nextInc });
                  }}
                >
                  Dùng đội này
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Results Header */}
      {sortedResults !== null && (
        <>
          <div className="tb-results-bar">
            <div className="tb-results-meta">
              <strong>{sortedResults.length} đội hình</strong>
              <span>·</span>
              <span>
                {mode === "smeech" ? "Mở khóa Smeech" : mode === "ladder" ? "Thứ Hạng Tộc Hệ" : "Ghép Collab"}
              </span>
              <span>·</span>
              <span>
                Lv.{level}
                {mode === "ladder" && tacticianSlot ? ` (+1 ô = ${currentSlots})` : ""}
              </span>
              <span>·</span>
              <span>
                {goalMetCount}/{sortedResults.length} đội đạt mục tiêu
              </span>
              {dataset.hasLiveTiers && (
                <>
                  <span>·</span>
                  <span>Chấm điểm theo Tier MetaTFT Ranked</span>
                </>
              )}
            </div>

            <div className="tb-seg-group" role="group" aria-label="Sắp xếp kết quả">
              {(
                [
                  ["total", "Điểm tổng"],
                  ["tier", "Tier tướng"],
                  ["traits", "Số tộc"],
                ] as const
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`tb-seg-btn ${sortMode === val ? "tb-seg-btn-active" : ""}`}
                  onClick={() => setSortMode(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {sortedResults.length === 0 ? (
            <div className="tb-state-box">
              <p className="tb-state-title">Không tìm thấy đội hình thỏa mãn toàn bộ điều kiện</p>
              <span>
                Thử giảm yêu cầu Tank/Dame, nới lỏng giới hạn giá tướng hoặc bỏ bớt tướng trong danh sách Không dùng.
              </span>
            </div>
          ) : (
            <div className="tb-results-list">
              {sortedResults.map((team, idx) => {
                const tb = team.tierBreakdown;
                const breakdownParts = (["S", "A", "B", "C", "D"] as const)
                  .filter((k) => tb[k] > 0)
                  .map((k) => `${tb[k]}${k}`)
                  .join(" · ");
                const roadmapSteps = roadmaps[team.id];
                const isRoadmapOpen = openRoadmapId === team.id;

                return (
                  <article key={team.id} className={`tb-card tb-card-hex tb-card-accent-${team.grade}`}>
                    {/* HexForge Left Score Monogram Column */}
                    <div className="tb-score-rail">
                      <span className="tb-rank-num">#{idx + 1}</span>
                      <span className={`tb-monogram tb-grade-${team.grade}`}>{team.grade}</span>
                      <span className="tb-score-num">{team.totalScore}</span>
                      <span
                        className="tb-score-sub"
                        title={`Điểm Tier MetaTFT: ${team.tierScore} (${breakdownParts})`}
                      >
                        Tier {team.tierScore}
                      </span>
                    </div>

                    <div className="tb-card-main">
                    {/* Card Header */}
                    <div className="tb-card-top">
                      <div className="tb-card-metrics">
                        <span className={`tb-pill ${team.meetsGoal ? "tb-pill-ok" : "tb-pill-warn"}`}>
                          {mode === "collab"
                            ? `${team.collabCount} Collab · ${team.activeTraitCount} tộc`
                            : `${team.activeTraitCount} tộc${
                                mode === "smeech" && team.activeTraitCount >= 9
                                  ? " · Mở Smeech"
                                  : team.meetsGoal
                                  ? " · Đạt mốc"
                                  : ""
                              }`}
                        </span>
                        <span
                          className="tb-tier-summary"
                          title="Phân bố Tier Ranked MetaTFT của từng tướng trong đội hình"
                        >
                          {breakdownParts}
                        </span>
                        <span className="tb-pill">
                          {team.tankCount}T · {team.dameCount}D
                        </span>
                        {mode === "collab" && level >= 8 && (
                          <span className={`tb-pill ${team.hasMainTank4Plus ? "tb-pill-gold" : "tb-pill-warn"}`}>
                            {team.hasMainTank4Plus ? "Tank 4+g" : "Thiếu Tank 4+g"}
                          </span>
                        )}
                        <span className="tb-pill">{team.totalGold}g</span>
                        {team.unlockCount > 0 && (
                          <span className="tb-pill tb-pill-warn">{team.unlockCount} khóa</span>
                        )}
                      </div>

                      <div className="tb-card-actions">
                        {mode === "ladder" && (
                          <button
                            type="button"
                            className="tb-btn tb-btn-sm"
                            onClick={() => handleToggleRoadmap(team)}
                          >
                            <IconRoute />
                            <span>{isRoadmapOpen ? "Ẩn lộ trình" : "Lộ trình Lv.3 → 10"}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="tb-btn tb-btn-sm"
                          onClick={() => void handleCopyTeam(team)}
                        >
                          {copiedId === team.id ? <IconCheck /> : <IconCopy />}
                          <span>{copiedId === team.id ? "Đã sao chép!" : "Copy mã"}</span>
                        </button>
                      </div>
                    </div>

                    {/* Champions Row */}
                    <div className="tb-board">
                      {team.units.map((u) => {
                        const isCarry = carrySet.has(u.id);
                        const isOwned = includeSet.has(u.id);
                        const isCollab = collabSet.has(u.id);
                        const r = roleLabel(u.role, isCarry);
                        const traitList = u.allTraits
                          .map((tid) => dataset.traits[tid]?.name)
                          .filter((x): x is string => Boolean(x));

                        const tierBadgeColors: Record<string, string> = {
                          S: "#ef4444",
                          A: "#f59e0b",
                          B: "#3b82f6",
                          C: "#22c55e",
                          D: "#64748b",
                        };

                        const descParts = [
                          `Vai trò: ${r.name}`,
                          `Điểm Tier: ${u.tierScore}/100${
                            u.avgPlace != null ? ` · Hạng TB ${u.avgPlace.toFixed(2)}` : ""
                          }${u.top4Rate != null ? ` · Top4 ${(u.top4Rate * 100).toFixed(0)}%` : ""}`,
                        ];
                        if (u.unlockable && u.unlockCondition) {
                          descParts.push(`Mở khóa: ${u.unlockCondition}`);
                        }

                        const tooltipData: TooltipData = {
                          title: u.name,
                          subtitle: `${u.cost} vàng`,
                          badge: `Tier ${u.tier}`,
                          badgeColor: tierBadgeColors[u.tier] ?? "#64748b",
                          icon: u.imageUrl || null,
                          tags: traitList,
                          description: descParts.join("\n"),
                        };

                        return (
                          <GameTooltip key={u.id} data={tooltipData}>
                            <div className={`tb-unit ${isOwned ? "tb-unit-owned" : ""}`}>
                              <div
                                className={`tb-unit-frame tb-cost-${Math.min(u.cost, 5)} ${
                                  isCollab ? "tb-unit-collab-ring" : ""
                                }`}
                              >
                                {u.imageUrl && (
                                  <img
                                    src={u.imageUrl}
                                    alt={`${u.name} (${u.cost} vàng, Tier ${u.tier})`}
                                    className="tb-unit-img"
                                    loading="lazy"
                                  />
                                )}
                                <span className={`tb-unit-tier tb-utier-${u.tier}`}>{u.tier}</span>
                                <span className={`tb-unit-role ${r.cls}`}>{r.short}</span>
                                {u.unlockable && (
                                  <span className="tb-unit-flag" aria-label="Tướng cần mở khóa">
                                    🔒
                                  </span>
                                )}
                              </div>
                              <span className="tb-unit-name">{u.name}</span>
                            </div>
                          </GameTooltip>
                        );
                      })}
                    </div>

                    {/* Active Traits Row */}
                    <div className="tb-traits-row">
                      {team.activeTraits.map((at) => (
                        <span
                          key={at.trait.id}
                          className={`tb-trait-chip tb-trait-style-${Math.min(5, Math.max(1, at.style))}`}
                          title={
                            at.nextBreakpoint
                              ? `${at.trait.name}: ${at.count} (mốc tiếp theo: ${at.nextBreakpoint})`
                              : `${at.trait.name}: ${at.count} (mốc tối đa)`
                          }
                        >
                          {at.trait.imageUrl && (
                            <img src={at.trait.imageUrl} alt="" className="tb-trait-icon" loading="lazy" />
                          )}
                          <span>{at.count}</span>
                          <span>{at.trait.name}</span>
                        </span>
                      ))}
                    </div>

                    {/* Expandable Level Roadmap (Thứ Hạng Tộc Hệ) */}
                    {mode === "ladder" && isRoadmapOpen && roadmapSteps && (
                      <div className="tb-roadmap">
                        {roadmapSteps.map((step) => (
                          <div
                            key={step.level}
                            className={`tb-roadmap-row ${
                              step.level === level ? "tb-roadmap-row-current" : ""
                            }`}
                          >
                            <div className="tb-roadmap-lv">
                              Lv.{step.level} · {step.activeTraitCount} tộc
                            </div>
                            <div className="tb-roadmap-units">
                              {step.units.map((u) => (
                                <div
                                  key={u.id}
                                  className={`tb-roadmap-unit tb-cost-${Math.min(u.cost, 5)} ${
                                    step.addedIds.has(u.id) ? "tb-roadmap-unit-add" : ""
                                  } ${step.tempIds.has(u.id) ? "tb-roadmap-unit-temp" : ""}`}
                                  title={`${u.name} (${u.cost}g · Tier ${u.tier})${
                                    step.tempIds.has(u.id) ? " — Tướng giữ bài tạm" : ""
                                  }`}
                                >
                                  {u.imageUrl && (
                                    <img
                                      src={u.imageUrl}
                                      alt={u.name}
                                      className="tb-unit-img"
                                      loading="lazy"
                                    />
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {sortedResults === null && !solving && (
        <div className="tb-state-box">
          <p className="tb-state-title">Sẵn sàng ghép đội hình</p>
          <span>
            Chọn chế độ bên trái, bấm <strong>Bắt đội hình</strong> hoặc dán mã đội hình rồi bấm <strong>Ghép đội hình</strong> để xem top 12 đội hình được chấm điểm theo Tier tướng.
          </span>
        </div>
      )}
        </div>
      </div>
    </section>
  );

  if (overlayMode) {
    return (
      <div
        className="hex-meta-card hex-comps-overlay-drawer hex-hud-interactive tb-overlay-drawer"
        style={{ left: drag.pos.x, top: drag.pos.y }}
      >
        {mainContent}
      </div>
    );
  }

  return mainContent;
}
