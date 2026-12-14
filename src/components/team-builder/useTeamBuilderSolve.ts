import { useEffect, useRef, useState } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  buildLevelRoadmap,
  computeRemovalSuggestions,
  computeSwapSuggestions,
  solveTeams,
  type RemovalSuggestion,
  type RoadmapStep,
  type SolvedTeam,
  type SolverInput,
  type SwapSuggestion,
} from "../../utils/teamBuilderSolver";

/** Identity of a solve request, to tell whether shown results still match the filters. */
export function solverInputKey(req: SolverInput): string {
  return JSON.stringify(req);
}

/**
 * Runs the solver off the click handler (a short timeout lets "solving" paint first) and builds
 * level roadmaps on demand. A newer solve or a reset invalidates any pending one.
 */
export function useTeamBuilderSolve(
  dataset: TeamBuilderDataset | null,
  buildSolverInput: (overrides?: Partial<SolverInput>) => SolverInput
) {
  const [solving, setSolving] = useState(false);
  const [results, setResults] = useState<SolvedTeam[] | null>(null);
  const [swaps, setSwaps] = useState<SwapSuggestion[]>([]);
  const [removals, setRemovals] = useState<RemovalSuggestion[] | null>(null);
  const [removalsLoading, setRemovalsLoading] = useState(false);
  const [roadmaps, setRoadmaps] = useState<Record<string, RoadmapStep[]>>({});
  const [openRoadmapId, setOpenRoadmapId] = useState<string | null>(null);
  /** Key of the input the shown results were built from. */
  const [solvedKey, setSolvedKey] = useState<string | null>(null);

  const solveTimerRef = useRef<number | null>(null);
  const roadmapTimerRef = useRef<number | null>(null);
  const removalTimerRef = useRef<number | null>(null);
  const solveGenRef = useRef(0);
  const lastSolvedInputRef = useRef<SolverInput | null>(null);

  const clearTimers = () => {
    for (const ref of [solveTimerRef, roadmapTimerRef, removalTimerRef]) {
      if (ref.current !== null) {
        window.clearTimeout(ref.current);
        ref.current = null;
      }
    }
  };

  useEffect(
    () => () => {
      solveGenRef.current++;
      clearTimers();
    },
    []
  );

  /** Drop pending work and any shown results. */
  const resetSolve = () => {
    solveGenRef.current++;
    clearTimers();
    setSolving(false);
    setResults(null);
    setSolvedKey(null);
    setSwaps([]);
    setRemovals(null);
    setRemovalsLoading(false);
    setOpenRoadmapId(null);
    setRoadmaps({});
  };

  /** `skipSwaps`: the player just took a swap, so don't offer a new round of them. */
  const runSolve = (overrides?: Partial<SolverInput>, opts?: { skipSwaps?: boolean }) => {
    if (!dataset) return;
    const req = buildSolverInput(overrides);
    if (req.mode === "collab" && req.collabIds.length < req.minCollab) return;
    clearTimers();
    const gen = ++solveGenRef.current;
    setSolving(true);
    if (opts?.skipSwaps) setSwaps([]);
    setRemovals(null);
    setRemovalsLoading(false);
    setOpenRoadmapId(null);
    setRoadmaps({});
    solveTimerRef.current = window.setTimeout(() => {
      solveTimerRef.current = null;
      if (gen !== solveGenRef.current) return;
      const solved = solveTeams(dataset, req);
      const swapList = opts?.skipSwaps ? [] : computeSwapSuggestions(dataset, req);
      if (gen !== solveGenRef.current) return;
      lastSolvedInputRef.current = req;
      setResults(solved);
      setSolvedKey(solverInputKey(req));
      setSwaps(swapList);
      setSolving(false);

      // No board reaches the target: look for owned units worth dropping, after the
      // results have painted.
      const missesGoal = req.mode !== "collab" && !solved.some((t) => t.meetsGoal);
      if (!missesGoal || req.includeIds.length === 0) return;
      const currentBest = solved.reduce((m, t) => Math.max(m, t.activeTraitCount), 0);
      setRemovalsLoading(true);
      removalTimerRef.current = window.setTimeout(() => {
        removalTimerRef.current = null;
        if (gen !== solveGenRef.current) return;
        const list = computeRemovalSuggestions(dataset, req, currentBest);
        if (gen !== solveGenRef.current) return;
        setRemovals(list);
        setRemovalsLoading(false);
      }, 30);
    }, 25);
  };

  const toggleRoadmap = (team: SolvedTeam) => {
    if (!dataset) return;
    if (openRoadmapId === team.id) {
      setOpenRoadmapId(null);
      return;
    }
    setOpenRoadmapId(team.id);
    if (roadmaps[team.id]) return;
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
  };

  return {
    solving,
    results,
    solvedKey,
    swaps,
    removals,
    removalsLoading,
    roadmaps,
    openRoadmapId,
    runSolve,
    resetSolve,
    toggleRoadmap,
  };
}
