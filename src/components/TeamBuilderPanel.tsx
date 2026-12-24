import { useEffect, useMemo, useRef, useState } from "react";
import { copyTextToClipboard } from "./MetaCompsPanel";
import { useDraggable } from "../hooks/useDraggable";
import { hasPersistedState, usePersistentState } from "../hooks/usePersistentState";
import { useI18n } from "../i18n";
import { getEnabledBuilderModes } from "../config/features";
import {
  CollabPreset,
  TeamBuilderDataset,
  decodeTeamPlannerCode,
  encodeTeamPlannerCode,
  getDefaultLadderTarget,
  loadTeamBuilderDataset,
  loadTeamBuilderEmblemFit,
} from "../data/teamBuilderData";
import {
  BuilderMode,
  CostBounds,
  SolvedTeam,
  SolverInput,
  SortMode,
  UnlockFilter,
} from "../utils/teamBuilderSolver";
import "../styles/team-builder.scss";
import { DEFAULT_COST_BOUNDS, type ResolvedCombatBoard } from "./team-builder/teamBuilderControls";
import { TeamBuilderPickers } from "./team-builder/TeamBuilderPickers";
import { FlexEmblemWorkbench } from "./team-builder/FlexEmblemWorkbench";
import { TeamBuilderCollabPicker } from "./team-builder/TeamBuilderCollabPicker";
import { TeamBuilderAdvancedFilters } from "./team-builder/TeamBuilderAdvancedFilters";
import { TeamBuilderResults } from "./team-builder/TeamBuilderResults";
import { useScoredDataset } from "./team-builder/useScoringComps";
import { useTeamBuilderSync } from "./team-builder/useTeamBuilderSync";
import { useTeamBuilderCapture } from "./team-builder/useTeamBuilderCapture";
import { solverInputKey, useTeamBuilderSolve } from "./team-builder/useTeamBuilderSolve";
import {
  TeamBuilderActionBar,
  TeamBuilderOverlayHeader,
  type WorkspaceMode,
} from "./team-builder/TeamBuilderWorkbenchHeader";
import { TeamBuilderCaptureBar } from "./team-builder/TeamBuilderCaptureBar";
import { TeamBuilderEmblemBar } from "./team-builder/TeamBuilderEmblemBar";
import { OverlayScroll } from "./OverlayScroll";

export function TeamBuilderPanel({
  overlayMode = false,
  onClose,
}: {
  overlayMode?: boolean;
  onClose?: () => void;
}) {
  const { t, locale } = useI18n();
  const drag = useDraggable(overlayMode, { x: 14, y: 52 });
  const [baseDataset, setDataset] = useState<TeamBuilderDataset | null>(null);
  const { dataset, metaComps, metaSource } = useScoredDataset(baseDataset);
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

  // The overlay drawer unmounts on close; keep its filters between openings.
  const persist = (name: string) => (overlayMode ? `overlay.tb.${name}` : null);
  const isArr = Array.isArray;

  const [mode, setMode] = usePersistentState<BuilderMode>(persist("mode"), initialMode, (v) =>
    enabledModes.includes(v as BuilderMode)
  );
  const [flexActive, setFlexActive] = usePersistentState<boolean>(persist("flexActive"), false);
  const [level, setLevel] = usePersistentState<number>(persist("level"), initialMode === "smeech" ? 9 : 8);
  const [tacticianSlot, setTacticianSlot] = usePersistentState<boolean>(persist("tacticianSlot"), false);
  const [targetTraits, setTargetTraits] = usePersistentState<number>(
    persist("targetTraits"),
    initialMode === "smeech" ? 9 : initialMode === "ladder" ? getDefaultLadderTarget(8) : 0
  );
  const [minTank, setMinTank] = usePersistentState<number>(persist("minTank"), initialMode === "ladder" ? 2 : 3);
  const [minDame, setMinDame] = usePersistentState<number>(persist("minDame"), initialMode === "ladder" ? 2 : 3);
  const [kdaStars, setKdaStars] = usePersistentState<1 | 2 | 3>(persist("kdaStars"), 2);
  const [unlockFilter, setUnlockFilter] = usePersistentState<UnlockFilter>(persist("unlockFilter"), "all");
  const [forceJazz, setForceJazz] = usePersistentState<0 | 2 | 3 | 4>(persist("forceJazz"), 0);
  const [minCollab, setMinCollab] = usePersistentState<3 | 5>(persist("minCollab"), 3);
  const [costBounds, setCostBounds] = usePersistentState<CostBounds>(persist("costBounds"), DEFAULT_COST_BOUNDS);

  const [carryIds, setCarryIds] = usePersistentState<string[]>(persist("carryIds"), [], isArr);
  const [includeIds, setIncludeIds] = usePersistentState<string[]>(persist("includeIds"), [], isArr);
  const [excludeIds, setExcludeIds] = usePersistentState<string[]>(persist("excludeIds"), [], isArr);
  const [collabIds, setCollabIds] = usePersistentState<string[]>(persist("collabIds"), [], isArr);
  const [selectedCollabPresetId, setSelectedCollabPresetId] = usePersistentState<string | null>(persist("selectedCollabPresetId"), null);
  const [collabSearch, setCollabSearch] = usePersistentState<string>(persist("collabSearch"), "");
  const [emblemTraitIds, setEmblemTraitIds] = usePersistentState<string[]>(persist("emblemTraitIds"), [], isArr);

  const [plannerInput, setPlannerInput] = useState("");
  const [plannerFeedback, setPlannerFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const [sortMode, setSortMode] = usePersistentState<SortMode>(persist("sortMode"), "total");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const defaultsAppliedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    loadTeamBuilderDataset()
      .then((ds) => {
        if (!alive) return;
        // A language switch reloads names only; keep the user's exclusions.
        if (!defaultsAppliedRef.current) {
          defaultsAppliedRef.current = true;
          if (!hasPersistedState(persist("excludeIds"))) setExcludeIds(ds.defaultExcludedIds);
        }
        setDataset(ds);
        // Holder stats arrive after the tab is usable; swap them in once, when they land.
        loadTeamBuilderEmblemFit(ds)
          .then((full) => {
            if (alive && full !== ds) setDataset(full);
          })
          .catch(() => {});
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(String(err));
      });
    return () => {
      alive = false;
    };
  }, [locale]);

  const currentSlots = level + (mode === "ladder" && tacticianSlot ? 1 : 0);

  const handleSwitchWorkspace = (next: WorkspaceMode) => {
    if (next === "flex") {
      setFlexActive(true);
      return;
    }
    setFlexActive(false);
    if (next !== mode) handleSwitchMode(next);
  };

  const handleSwitchMode = (nextMode: BuilderMode) => {
    setMode(nextMode);
    resetSolve();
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
    metaSource,
    ...overrides,
  });

  const {
    solving,
    results,
    solvedKey,
    swaps,
    removals,
    removalsLoading,
    roadmaps,
    openRoadmapId,
    runSolve: runBuilderSolve,
    resetSolve,
    toggleRoadmap,
  } = useTeamBuilderSolve(dataset, buildSolverInput);

  // Filters changed since the shown results were built: dim them, as the Flex tab does.
  const resultsStale = solvedKey !== null && solvedKey !== solverInputKey(buildSolverInput());

  // The flex tab has its own solver and Build button; ignore builder solves there.
  const runSolve: typeof runBuilderSolve = (overrides, opts) => {
    if (!flexActive) runBuilderSolve(overrides, opts);
  };

  const applyPlannerCode = (raw: string) => {
    if (!dataset) return;
    const parsed = decodeTeamPlannerCode(raw, dataset.codeToChampionId);
    if (parsed.error === "wrong_set") {
      setPlannerFeedback({ ok: false, msg: t("tb.wrongSet") });
      return;
    }
    if (parsed.error || parsed.unitIds.length === 0) {
      setPlannerFeedback({
        ok: false,
        msg: t("tb.invalidCode"),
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
    setPlannerFeedback({ ok: true, msg: t("tb.importedUnits", { count: ids.length }) });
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
    handleSwitchMode(mode);
  };

  const copyUnits = async (unitIds: string[]): Promise<boolean> => {
    if (!dataset) return false;
    const code = encodeTeamPlannerCode(unitIds, dataset.championById);
    if (!code) return false;
    lastSelfCopiedRef.current = code;
    return copyTextToClipboard(code);
  };

  const handleCopyTeam = async (team: SolvedTeam) => {
    if (!(await copyUnits(team.units.map((u) => u.id)))) return;
    setCopiedId(team.id);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === team.id ? null : cur));
    }, 1600);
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
    // Smeech / ladder: boards closest to the trait target come first (every board that meets it
    // ties), so with no fitting board the one with the most traits leads.
    const closeness = (t: SolvedTeam) =>
      mode === "collab" ? Number(t.meetsGoal) : Math.min(t.activeTraitCount, targetTraits);
    const goalFirst = (a: SolvedTeam, b: SolvedTeam) => closeness(b) - closeness(a);
    if (sortMode === "tier") {
      copy.sort((a, b) => b.tierScore - a.tierScore || b.totalScore - a.totalScore);
    } else if (sortMode === "traits") {
      copy.sort((a, b) => b.activeTraitCount - a.activeTraitCount || b.totalScore - a.totalScore);
    } else {
      copy.sort((a, b) => b.totalScore - a.totalScore || b.activeTraitCount - a.activeTraitCount);
    }
    // Stable sort: the chosen order holds within each closeness group.
    copy.sort(goalFirst);
    return copy;
  }, [results, sortMode, mode, targetTraits]);

  const carrySet = useMemo(() => new Set(carryIds), [carryIds]);
  const includeSet = useMemo(() => new Set(includeIds), [includeIds]);
  const collabSet = useMemo(() => new Set(collabIds), [collabIds]);

  const canSolve =
    Boolean(dataset) && !solving && (mode !== "collab" || collabIds.length >= minCollab);

  const modeSubtitle =
    mode === "smeech"
      ? t("tb.subtitleSmeech", { level, traits: targetTraits })
      : mode === "ladder"
      ? t("tb.subtitleLadder", {
          slots: currentSlots,
          slotDesc: tacticianSlot ? t("tb.subtitleLadderTactician") : `Lv.${level}`,
          traits: targetTraits,
        })
      : t("tb.subtitleCollab", { minCollab });

  const levelChoices = mode === "ladder" ? [4, 5, 6, 7, 8, 9, 10] : [5, 6, 7, 8, 9, 10];

  const stateClass = overlayMode ? "tb-state-box hex-hud-interactive" : "tb-state-box";
  if (loadError) {
    return (
      <div className={stateClass}>
        <p className="tb-state-title" title={t("tb.loadErrorTitle")}>{t("tb.loadErrorTitle")}</p>
        <span>{loadError}</span>
        <button type="button" className="tb-btn" onClick={() => window.location.reload()}>
          {t("tb.retryLoad")}
        </button>
      </div>
    );
  }

  if (!dataset) {
    return (
      <div className={stateClass}>
        <span className="hex-spinner" />
        <p className="tb-state-title" title={t("tb.loadingData")}>{t("tb.loadingData")}</p>
      </div>
    );
  }

  const captureBar = (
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
  );

  const pickers = (
    <TeamBuilderPickers
      dataset={dataset}
      includeIds={includeIds}
      carryIds={carryIds}
      excludeIds={excludeIds}
      onAddInclude={addInclude}
      onAddCarry={addCarry}
      onAddExclude={addExclude}
      onSetInclude={setIncludeIds}
      onSetCarry={setCarryIds}
      onSetExclude={setExcludeIds}
    />
  );

  const mainContent = (
    <section
      className={`tb-root ${overlayMode ? "tb-root-overlay" : "tb-root-desktop"}`}
      aria-label={t("tb.rootAria")}
    >
      {overlayMode && (
        <TeamBuilderOverlayHeader
          enabledModes={enabledModes}
          mode={flexActive ? "flex" : mode}
          onPointerDown={drag.onPointerDown}
          onSwitchMode={handleSwitchWorkspace}
          onClose={onClose}
        />
      )}

      {flexActive ? (
        <FlexEmblemWorkbench
          dataset={dataset}
          metaComps={metaComps}
          overlayMode={overlayMode}
          enabledModes={enabledModes}
          onSwitchMode={handleSwitchWorkspace}
          emblemTraitIds={emblemTraitIds}
          onAddEmblem={handleAddEmblem}
          onRemoveEmblem={handleRemoveEmblem}
          onClearEmblems={() => setEmblemTraitIds([])}
          onCopyUnits={copyUnits}
          includeIds={includeIds}
          carryIds={carryIds}
          excludeIds={excludeIds}
          filters={
            <>
              {captureBar}
              {pickers}
            </>
          }
          onResetFilters={() => {
            setCarryIds([]);
            setIncludeIds([]);
            setExcludeIds(dataset.defaultExcludedIds);
            setPlannerInput("");
            setPlannerFeedback(null);
            resetCapture();
          }}
        />
      ) : (
      <OverlayScroll className={overlayMode ? "tb-overlay-scroll" : "tb-dashboard-body"}>
        <section
          className={overlayMode ? "tb-rail-overlay" : "tb-workbench"}
          aria-label={t("tb.workbenchAria")}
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
            onSwitchMode={handleSwitchWorkspace}
            onLevelChange={handleLevelChange}
            onTargetTraitsChange={setTargetTraits}
            onToggleTactician={handleToggleTactician}
            onResetAll={handleResetAll}
            onSolve={() => runSolve()}
          />

          {captureBar}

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

          {pickers}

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
            level={level}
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
          stale={resultsStale}
          sortedResults={sortedResults}
          swaps={swaps}
          removals={removals}
          removalsLoading={removalsLoading}
          targetTraits={targetTraits}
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
            runSolve({ includeIds: nextInc }, { skipSwaps: true });
          }}
          onApplyRemoval={(r) => {
            setIncludeIds(r.resultingIncludeIds);
            runSolve({ includeIds: r.resultingIncludeIds });
          }}
          onPickRemovalTeam={(team) => {
            const nextInc = team.units.map((u) => u.id).filter((id) => !carrySet.has(id));
            setIncludeIds(nextInc);
            runSolve({ includeIds: nextInc });
          }}
          onLowerTarget={(target) => {
            setTargetTraits(target);
            runSolve({ targetTraits: target });
          }}
          onToggleRoadmap={toggleRoadmap}
          onCopyTeam={(team) => void handleCopyTeam(team)}
        />
      </OverlayScroll>
      )}
    </section>
  );

  if (overlayMode) {
    return (
      <div
        className="hex-meta-card hex-comps-overlay-drawer hex-hud-interactive tb-overlay-drawer"
        ref={drag.ref}
        style={{ left: drag.pos.x, top: drag.pos.y }}
      >
        {mainContent}
      </div>
    );
  }

  return mainContent;
}
