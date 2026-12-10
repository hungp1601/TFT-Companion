import { useEffect, useRef, useState } from "react";
import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  buildLevelRoadmap,
  computeSwapSuggestions,
  solveTeams,
  type RoadmapStep,
  type SolvedTeam,
  type SolverInput,
  type SwapSuggestion,
} from "../../utils/teamBuilderSolver";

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
  const [roadmaps, setRoadmaps] = useState<Record<string, RoadmapStep[]>>({});
  const [openRoadmapId, setOpenRoadmapId] = useState<string | null>(null);

  const solveTimerRef = useRef<number | null>(null);
  const roadmapTimerRef = useRef<number | null>(null);
  const solveGenRef = useRef(0);
  const lastSolvedInputRef = useRef<SolverInput | null>(null);

  const clearTimers = () => {
    for (const ref of [solveTimerRef, roadmapTimerRef]) {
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
    setSwaps([]);
    setOpenRoadmapId(null);
    setRoadmaps({});
  };

  const runSolve = (overrides?: Partial<SolverInput>) => {
    if (!dataset) return;
    const req = buildSolverInput(overrides);
    if (req.mode === "collab" && req.collabIds.length < req.minCollab) return;
    clearTimers();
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
    swaps,
    roadmaps,
    openRoadmapId,
    runSolve,
    resetSolve,
    toggleRoadmap,
  };
}
