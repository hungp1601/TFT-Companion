import { useEffect, useMemo, useRef, useState } from "react";
import { copyTextToClipboard } from "./MetaCompsPanel";
import { useDraggable } from "../hooks/useDraggable";
import { useI18n } from "../i18n";
import { getEnabledBuilderModes } from "../config/features";
import {
  CollabPreset,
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
import "../styles/team-builder.scss";
import {
  ChampionPicker,
  DEFAULT_COST_BOUNDS,
  type ResolvedCombatBoard,
} from "./team-builder/teamBuilderControls";
import { TeamBuilderCollabPicker } from "./team-builder/TeamBuilderCollabPicker";
import { TeamBuilderAdvancedFilters } from "./team-builder/TeamBuilderAdvancedFilters";
import { TeamBuilderResults } from "./team-builder/TeamBuilderResults";
import { useTeamBuilderSync } from "./team-builder/useTeamBuilderSync";
import { useTeamBuilderCapture } from "./team-builder/useTeamBuilderCapture";
import {
  TeamBuilderActionBar,
  TeamBuilderOverlayHeader,
} from "./team-builder/TeamBuilderWorkbenchHeader";
import { TeamBuilderCaptureBar } from "./team-builder/TeamBuilderCaptureBar";
import { TeamBuilderEmblemBar } from "./team-builder/TeamBuilderEmblemBar";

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
  const lastSeenClipRef = useRef<string>("");
  const lastSelfCopiedRef = useRef<string>("");

  const { combatBoard, clipboardOffer, setClipboardOffer } = useTeamBuilderSync(
    dataset,
    lastSeenClipRef,
    lastSelfCopiedRef
  );

  const enabledModes = useMemo(() => getEnabledBuilderModes(), []);
  const initialMode: BuilderMode = enabledModes[0] ?? "smeech";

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

  const [carryIds, setCarryIds] = useState<string[]>([]);
  const [includeIds, setIncludeIds] = useState<string[]>([]);
  const [excludeIds, setExcludeIds] = useState<string[]>([]);
  const [collabIds, setCollabIds] = useState<string[]>([]);
  const [selectedCollabPresetId, setSelectedCollabPresetId] = useState<string | null>(null);
  const [collabSearch, setCollabSearch] = useState<string>("");
  const [emblemTraitIds, setEmblemTraitIds] = useState<string[]>([]);

  const [plannerInput, setPlannerInput] = useState("");
  const [plannerFeedback, setPlannerFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const [solving, setSolving] = useState(false);
  const [results, setResults] = useState<SolvedTeam[] | null>(null);
  const [swaps, setSwaps] = useState<SwapSuggestion[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>("total");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [roadmaps, setRoadmaps] = useState<Record<string, RoadmapStep[]>>({});
  const [openRoadmapId, setOpenRoadmapId] = useState<string | null>(null);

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

  const currentSlots = level + (mode === "ladder" && tacticianSlot ? 1 : 0);

  const handleSwitchMode = (nextMode: BuilderMode) => {
    setMode(nextMode);
    setResults(null);
    setSwaps([]);
    setOpenRoadmapId(null);
    setRoadmaps({});
    cancelPendingSolve();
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
    const cSet = new Set(preset.unitIds);
    setExcludeIds((prev) => prev.filter((id) => !cSet.has(id)));
  };

  const handleAddEmblem = (traitId: string) => {
    setEmblemTraitIds((prev) => [...prev, traitId]);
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

  const solveTimerRef = useRef<number | null>(null);
  const solveGenRef = useRef(0);
  const lastSolvedInputRef = useRef<SolverInput | null>(null);
  const roadmapTimerRef = useRef<number | null>(null);

  const cancelPendingSolve = () => {
    solveGenRef.current++;
    if (solveTimerRef.current !== null) {
      window.clearTimeout(solveTimerRef.current);
      solveTimerRef.current = null;
    }
    if (roadmapTimerRef.current !== null) {
      window.clearTimeout(roadmapTimerRef.current);
      roadmapTimerRef.current = null;
    }
    setSolving(false);
  };

  useEffect(() => {
    return () => {
      solveGenRef.current++;
      if (solveTimerRef.current !== null) {
        window.clearTimeout(solveTimerRef.current);
        solveTimerRef.current = null;
      }
      if (roadmapTimerRef.current !== null) {
        window.clearTimeout(roadmapTimerRef.current);
        roadmapTimerRef.current = null;
      }
    };
  }, []);

  const runSolve = (overrides?: Partial<SolverInput>) => {
    if (!dataset) return;
    const req = buildSolverInput(overrides);
    if (req.mode === "collab" && req.collabIds.length < req.minCollab) return;
    if (solveTimerRef.current !== null) {
      window.clearTimeout(solveTimerRef.current);
      solveTimerRef.current = null;
    }
    if (roadmapTimerRef.current !== null) {
      window.clearTimeout(roadmapTimerRef.current);
      roadmapTimerRef.current = null;
    }
    const gen = ++solveGenRef.current;
    setSolving(true);
    setOpenRoadmapId(null);
    setRoadmaps({});
    solveTimerRef.current = window.setTimeout(() => {
      solveTimerRef.current = null;
      if (gen !== solveGenRef.current) return;
      const solved = solveTeams(dataset, req);
      const swapList = computeSwapSuggestions(dataset, req);
      if (gen !== solveGenRef.current) return;
      lastSolvedInputRef.current = req;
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
      setPlannerFeedback({
        ok: false,
        msg: "Không nhận diện được mã đội hình hợp lệ (bắt đầu bằng 02...TFTSet19).",
      });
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

  const {
    capturing,
    captureResult,
    captureMsg,
    resetCapture,
    handleCaptureBoard,
    handlePasteFromClipboard,
  } = useTeamBuilderCapture({
    dataset,
    locale,
    mode,
    level,
    tacticianSlot,
    targetTraits,
    minCollab,
    carryIds,
    excludeIds,
    collabIds,
    onApplyPlannerCode: applyPlannerCode,
    onSetPlannerInput: setPlannerInput,
    onUpdateState: (next) => {
      if (next.includeIds !== undefined) setIncludeIds(next.includeIds);
      if (next.excludeIds !== undefined) setExcludeIds(next.excludeIds);
      if (next.level !== undefined) setLevel(next.level);
      if (next.targetTraits !== undefined) setTargetTraits(next.targetTraits);
      if (next.collabIds !== undefined) setCollabIds(next.collabIds);
      if (next.selectedCollabPresetId !== undefined) {
        setSelectedCollabPresetId(next.selectedCollabPresetId);
      }
    },
    onRunSolve: runSolve,
  });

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
    resetCapture();
    setResults(null);
    setSwaps([]);
    setOpenRoadmapId(null);
    setRoadmaps({});
    handleSwitchMode(mode);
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
      if (roadmapTimerRef.current !== null) {
        window.clearTimeout(roadmapTimerRef.current);
      }
      const gen = solveGenRef.current;
      const roadmapInput = lastSolvedInputRef.current ?? buildSolverInput();
      roadmapTimerRef.current = window.setTimeout(() => {
        roadmapTimerRef.current = null;
        if (gen !== solveGenRef.current) return;
        const steps = buildLevelRoadmap(dataset, roadmapInput, team);
        setRoadmaps((prev) => ({ ...prev, [team.id]: steps }));
      }, 16);
    }
  };

  const handleApplyCombatBoard = (board: ResolvedCombatBoard) => {
    const nextInc = board.unitIds.filter((id) => !carrySet.has(id));
    const cSet = new Set(board.unitIds);
    const nextEx = excludeIds.filter((id) => !cSet.has(id));
    const nextLv =
      board.level && board.level >= 4 && board.level <= 10
        ? Math.max(mode === "ladder" ? 4 : 5, board.level)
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
  };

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
    Boolean(dataset) && !solving && (mode !== "collab" || collabIds.length >= minCollab);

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

  const mainContent = (
    <section
      className={`tb-root ${overlayMode ? "tb-root-overlay" : "tb-root-desktop"}`}
      aria-label="Ghép đội hình đa tộc hệ Mùa 19"
    >
      {overlayMode && (
        <TeamBuilderOverlayHeader
          enabledModes={enabledModes}
          mode={mode}
          dragging={drag.dragging}
          onPointerDown={drag.onPointerDown}
          onSwitchMode={handleSwitchMode}
          onClose={onClose}
        />
      )}

      <div className={overlayMode ? "tb-overlay-scroll" : "tb-dashboard-body"}>
        <section
          className={overlayMode ? "tb-rail-overlay" : "tb-workbench"}
          aria-label="Bảng điều khiển Xưởng Ghép Bài"
        >
          <TeamBuilderActionBar
            overlayMode={overlayMode}
            enabledModes={enabledModes}
            mode={mode}
            modeSubtitle={modeSubtitle}
            levelChoices={levelChoices}
            level={level}
            targetTraits={targetTraits}
            tacticianSlot={tacticianSlot}
            currentSlots={currentSlots}
            solving={solving}
            canSolve={canSolve}
            onSwitchMode={handleSwitchMode}
            onLevelChange={handleLevelChange}
            onTargetTraitsChange={setTargetTraits}
            onToggleTactician={handleToggleTactician}
            onResetAll={handleResetAll}
            onSolve={() => runSolve()}
          />

          <TeamBuilderCaptureBar
            dataset={dataset}
            capturing={capturing}
            plannerInput={plannerInput}
            plannerFeedback={plannerFeedback}
            clipboardOffer={clipboardOffer}
            combatBoard={combatBoard}
            captureMsg={captureMsg}
            captureResult={captureResult}
            includeSet={includeSet}
            carrySet={carrySet}
            onCaptureBoard={() => void handleCaptureBoard()}
            onPasteFromClipboard={() => void handlePasteFromClipboard()}
            onPlannerInputChange={(v) => {
              setPlannerInput(v);
              setPlannerFeedback(null);
            }}
            onApplyPlannerCode={applyPlannerCode}
            onAcceptClipboardOffer={(code) => {
              setClipboardOffer(null);
              setPlannerInput(code);
              applyPlannerCode(code);
            }}
            onDismissClipboardOffer={() => setClipboardOffer(null)}
            onApplyCombatBoard={handleApplyCombatBoard}
            onAddInclude={addInclude}
            onApplyAllInferred={(unitIds) => {
              const nextInc = Array.from(new Set([...includeIds, ...unitIds])).filter(
                (id) => !carrySet.has(id)
              );
              const incSet = new Set(nextInc);
              const nextEx = excludeIds.filter((id) => !incSet.has(id));
              setIncludeIds(nextInc);
              setExcludeIds(nextEx);
              runSolve({ includeIds: nextInc, excludeIds: nextEx });
            }}
          />

          {mode === "collab" && (
            <TeamBuilderCollabPicker
              dataset={dataset}
              minCollab={minCollab}
              collabSearch={collabSearch}
              collabIds={collabIds}
              selectedCollabPresetId={selectedCollabPresetId}
              onMinCollabChange={setMinCollab}
              onCollabSearchChange={setCollabSearch}
              onSelectPreset={handleSelectCollabPreset}
              onClearCollab={() => {
                setSelectedCollabPresetId(null);
                setCollabIds([]);
                setCollabSearch("");
              }}
            />
          )}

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

          <TeamBuilderEmblemBar
            dataset={dataset}
            emblemTraitIds={emblemTraitIds}
            onAddEmblem={handleAddEmblem}
            onRemoveEmblem={handleRemoveEmblem}
            onClearEmblems={() => setEmblemTraitIds([])}
          />

          <TeamBuilderAdvancedFilters
            minTank={minTank}
            minDame={minDame}
            kdaStars={kdaStars}
            unlockFilter={unlockFilter}
            forceJazz={forceJazz}
            costBounds={costBounds}
            onMinTankChange={setMinTank}
            onMinDameChange={setMinDame}
            onKdaStarsChange={setKdaStars}
            onUnlockFilterChange={setUnlockFilter}
            onForceJazzChange={setForceJazz}
            onCostBoundsChange={setCostBounds}
          />
        </section>

        <TeamBuilderResults
          dataset={dataset}
          mode={mode}
          level={level}
          tacticianSlot={tacticianSlot}
          currentSlots={currentSlots}
          solving={solving}
          sortedResults={sortedResults}
          swaps={swaps}
          sortMode={sortMode}
          copiedId={copiedId}
          roadmaps={roadmaps}
          openRoadmapId={openRoadmapId}
          carrySet={carrySet}
          includeSet={includeSet}
          collabSet={collabSet}
          onSortModeChange={setSortMode}
          onApplySwap={(sw) => {
            const nextInc = sw.resultingUnitIds.filter((id) => !carrySet.has(id));
            setIncludeIds(nextInc);
            runSolve({ includeIds: nextInc });
          }}
          onToggleRoadmap={handleToggleRoadmap}
          onCopyTeam={(team) => void handleCopyTeam(team)}
        />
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
