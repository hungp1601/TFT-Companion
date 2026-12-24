import { isUnlockOnly } from "../data/rolldown";
import type { BuilderChampion, TeamBuilderDataset } from "../data/teamBuilderData";
import { TRAIT_ID_KDA, getDefaultLadderTarget } from "../data/teamBuilderConstants";
import {
  buildSolvedTeam,
  compileFastUnit,
  createFastEvalCtx,
  evaluateBoardFast,
  type FastUnit,
} from "./team-builder/boardEval";
import {
  levelCostBounds,
  type CostBounds,
  type EvalResult,
  type RoadmapStep,
  type SolvedTeam,
  type RemovalSuggestion,
  type SolverInput,
  type SwapSuggestion,
} from "./team-builder/solverTypes";
import { hashString, mulberry32 } from "./team-builder/random";

export {
  clampLadderCostBounds,
  levelCostBounds,
  type ActiveTraitSummary,
  type BuilderMode,
  type CostBounds,
  type RemovalSuggestion,
  type RoadmapStep,
  type SolvedTeam,
  type SolverInput,
  type SortMode,
  type SwapSuggestion,
  type UnlockFilter,
} from "./team-builder/solverTypes";

function runSolverPass(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  effectiveBounds: CostBounds,
  requireMainTank4: boolean,
  preferredSet?: Set<string>,
  customRestarts?: number,
  customSteps?: number
): Array<{ board: BuilderChampion[]; evalRes: EvalResult }> {
  const carrySet = new Set(input.carryIds);
  const excludeSet = new Set(input.excludeIds);
  const collabSet = new Set(input.collabIds);

  const lockedIds = Array.from(new Set([...input.carryIds, ...input.includeIds])).slice(0, slots);
  const lockedUnits = lockedIds
    .map((id) => dataset.championById[id])
    .filter((u): u is BuilderChampion => Boolean(u));
  const lockedSet = new Set(lockedUnits.map((u) => u.id));

  const pool = dataset.champions.filter((u) => {
    if (lockedSet.has(u.id)) return false;
    // Unlock-only champions play when the player adds them: these modes cannot tell who has one.
    if (excludeSet.has(u.id) || isUnlockOnly(u.cost)) return false;
    if (input.unlockFilter === "available" && u.unlockable) return false;
    if (u.cost === 3 && effectiveBounds.c3[1] === 0) return false;
    if (u.cost === 4 && effectiveBounds.c4[1] === 0) return false;
    if (u.cost >= 5 && effectiveBounds.c5[1] === 0) return false;
    return true;
  });

  const { ctx, traitIndexMap } = createFastEvalCtx(
    dataset,
    input,
    slots,
    effectiveBounds,
    requireMainTank4
  );
  const fastLocked = lockedUnits.map((u) =>
    compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, ctx, preferredSet)
  );
  const fastPool = pool.map((u) =>
    compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, ctx, preferredSet)
  );

  const freeSlots = Math.max(0, slots - fastLocked.length);
  if (freeSlots === 0) {
    const evalRes = evaluateBoardFast(fastLocked, ctx);
    return [{ board: lockedUnits, evalRes }];
  }

  if (fastPool.length < freeSlots) {
    return [];
  }

  // Seeded, so solving again without a change shows the same boards.
  const rand = mulberry32(hashString(JSON.stringify([input, slots])));
  const highTarget = input.mode === "ladder" && input.targetTraits >= 11;
  const restarts = customRestarts ?? (highTarget ? 320 : 210);
  const steps = customSteps ?? (highTarget ? 1200 : 950);

  const candidates = new Map<string, { board: BuilderChampion[]; evalRes: EvalResult }>();
  const eliteBoards: Array<{ board: FastUnit[]; obj: number }> = [];

  for (let r = 0; r < restarts; r++) {
    let board: FastUnit[];

    if (highTarget && eliteBoards.length > 0 && rand() < 0.72) {
      const base = eliteBoards[Math.floor(rand() * eliteBoards.length)].board;
      board = base.slice();
      const inBoard = new Set(board.map((u) => u.champ.id));
      const mutCount = Math.min(freeSlots, 2 + Math.floor(rand() * 3));
      for (let m = 0; m < mutCount; m++) {
        const slotIdx = fastLocked.length + Math.floor(rand() * freeSlots);
        for (let tries = 0; tries < 12; tries++) {
          const cand = fastPool[Math.floor(rand() * fastPool.length)];
          if (!inBoard.has(cand.champ.id)) {
            inBoard.delete(board[slotIdx].champ.id);
            board[slotIdx] = cand;
            inBoard.add(cand.champ.id);
            break;
          }
        }
      }
    } else {
      board = fastLocked.slice();
      const used = new Set(fastLocked.map((u) => u.champ.id));
      while (board.length < slots) {
        const cand = fastPool[Math.floor(rand() * fastPool.length)];
        if (!used.has(cand.champ.id)) {
          used.add(cand.champ.id);
          board.push(cand);
        }
      }
    }

    const inBoard = new Set(board.map((u) => u.champ.id));
    let curEval = evaluateBoardFast(board, ctx);
    let bestBoard: FastUnit[] | null = curEval.deficit === 0 ? board.slice() : null;
    let bestEval: EvalResult | null = curEval.deficit === 0 ? curEval : null;

    for (let s = 0; s < steps; s++) {
      const slotIdx = fastLocked.length + Math.floor(rand() * freeSlots);
      const cand = fastPool[Math.floor(rand() * fastPool.length)];
      if (inBoard.has(cand.champ.id)) continue;

      const prev = board[slotIdx];
      board[slotIdx] = cand;

      const nextEval = evaluateBoardFast(board, ctx);

      if (nextEval.objective >= curEval.objective || rand() < 0.002) {
        inBoard.delete(prev.champ.id);
        inBoard.add(cand.champ.id);
        curEval = nextEval;
        if (curEval.deficit === 0 && (!bestEval || curEval.objective > bestEval.objective)) {
          bestBoard = board.slice();
          bestEval = curEval;
        }
      } else {
        board[slotIdx] = prev;
      }
    }

    if (bestBoard && bestEval) {
      const key = bestBoard
        .map((u) => u.champ.id)
        .sort()
        .join("|");
      const existing = candidates.get(key);
      if (!existing || bestEval.objective > existing.evalRes.objective) {
        candidates.set(key, {
          board: bestBoard.map((u) => u.champ),
          evalRes: bestEval,
        });
        if (highTarget) {
          eliteBoards.push({ board: bestBoard, obj: bestEval.objective });
          eliteBoards.sort((a, b) => b.obj - a.obj);
          if (eliteBoards.length > 6) eliteBoards.length = 6;
        }
      }
    }
  }

  return Array.from(candidates.values()).sort((a, b) => b.evalRes.objective - a.evalRes.objective);
}

export function solveTeams(dataset: TeamBuilderDataset, input: SolverInput): SolvedTeam[] {
  const slots = input.level + (input.mode === "ladder" && input.tacticianSlot ? 1 : 0);
  const effectiveBounds = levelCostBounds(dataset, input);

  const wantMainTank4 = input.mode === "collab" && input.level >= 8;
  let fallbackMainTank = false;

  let rawCandidates = runSolverPass(dataset, input, slots, effectiveBounds, wantMainTank4);

  if (rawCandidates.length === 0 && wantMainTank4) {
    fallbackMainTank = true;
    rawCandidates = runSolverPass(dataset, input, slots, effectiveBounds, false);
  }

  const lockedCount = Math.min(slots, new Set([...input.carryIds, ...input.includeIds]).size);
  const maxOverlap = Math.max(lockedCount + 1, Math.ceil(slots / 2));
  const limit = input.maxResults ?? 12;

  const carrySet = new Set(input.carryIds);
  const collabSet = new Set(input.collabIds);

  const selected: SolvedTeam[] = [];
  const selectedIdSets: Array<Set<string>> = [];

  for (const item of rawCandidates) {
    if (selected.length >= limit) break;
    const ids = item.board.map((u) => u.id);
    let tooSimilar = false;
    for (const prevSet of selectedIdSets) {
      let overlap = 0;
      for (const id of ids) {
        if (prevSet.has(id)) overlap++;
      }
      if (overlap > maxOverlap) {
        tooSimilar = true;
        break;
      }
    }
    if (tooSimilar) continue;
    selectedIdSets.push(new Set(ids));
    selected.push(
      buildSolvedTeam(
        item.board,
        dataset,
        input,
        carrySet,
        collabSet,
        item.evalRes.rawStrength,
        fallbackMainTank
      )
    );
  }

  return selected;
}

/**
 * Quick 1-unit swap suggestions when the user pasted/entered their current board
 * in `includeIds` and is currently below `targetTraits`.
 */
export function computeSwapSuggestions(
  dataset: TeamBuilderDataset,
  input: SolverInput
): SwapSuggestion[] {
  if (input.mode === "collab") return [];
  const baseIds = Array.from(new Set([...input.carryIds, ...input.includeIds]));
  const slots = input.level + (input.mode === "ladder" && input.tacticianSlot ? 1 : 0);
  if (baseIds.length < 3 || baseIds.length > slots) return [];

  const baseBoard = baseIds
    .map((id) => dataset.championById[id])
    .filter((u): u is BuilderChampion => Boolean(u));
  if (baseBoard.length !== baseIds.length) return [];

  const carrySet = new Set(input.carryIds);
  const excludeSet = new Set(input.excludeIds);
  const collabSet = new Set(input.collabIds);
  const baseSet = new Set(baseIds);
  const effectiveBounds = levelCostBounds(dataset, input);

  const { ctx, traitIndexMap } = createFastEvalCtx(dataset, input, slots, effectiveBounds, false);
  const fastBase = baseBoard.map((u) =>
    compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, ctx)
  );
  const curEval = evaluateBoardFast(fastBase, ctx);
  if (curEval.activeTraitCount >= input.targetTraits) return [];

  const fastPool = dataset.champions
    .filter((u) => {
      if (baseSet.has(u.id) || excludeSet.has(u.id) || isUnlockOnly(u.cost)) return false;
      if (input.unlockFilter === "available" && u.unlockable) return false;
      if (u.cost === 3 && effectiveBounds.c3[1] === 0) return false;
      if (u.cost === 4 && effectiveBounds.c4[1] === 0) return false;
      if (u.cost >= 5 && effectiveBounds.c5[1] === 0) return false;
      return true;
    })
    .map((u) => compileFastUnit(u, traitIndexMap, input, carrySet, collabSet, ctx));

  const swappableIndices = baseBoard
    .map((u, idx) => (carrySet.has(u.id) ? -1 : idx))
    .filter((idx) => idx >= 0);

  const suggestions: SwapSuggestion[] = [];
  const workBoard = fastBase.slice();

  for (const idx of swappableIndices) {
    const removed = fastBase[idx];
    for (const cand of fastPool) {
      workBoard[idx] = cand;
      const ev = evaluateBoardFast(workBoard, ctx);
      if (ev.activeTraitCount > curEval.activeTraitCount && ev.deficit <= curEval.deficit) {
        suggestions.push({
          remove: [removed.champ],
          add: [cand.champ],
          resultingTraits: ev.activeTraitCount,
          resultingTierScore: Math.round(ev.tierScore),
          resultingUnitIds: workBoard.map((u) => u.champ.id),
        });
      }
    }
    workBoard[idx] = removed;
  }

  suggestions.sort(
    (a, b) =>
      b.resultingTraits - a.resultingTraits || b.resultingTierScore - a.resultingTierScore
  );

  const seen = new Set<string>();
  const unique: SwapSuggestion[] = [];
  for (const s of suggestions) {
    const key = [...s.resultingUnitIds].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(s);
    if (unique.length >= 6) break;
  }

  return unique;
}

/** Best board (most traits, then strongest) a quick solver pass finds with the given owned units locked. */
function quickBestBoard(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  slots: number,
  bounds: CostBounds
): { board: BuilderChampion[]; evalRes: EvalResult } | null {
  const res = runSolverPass(dataset, input, slots, bounds, false, undefined, 70, 700);
  let best: { board: BuilderChampion[]; evalRes: EvalResult } | null = null;
  for (const r of res) {
    if (
      !best ||
      r.evalRes.activeTraitCount > best.evalRes.activeTraitCount ||
      (r.evalRes.activeTraitCount === best.evalRes.activeTraitCount &&
        r.evalRes.objective > best.evalRes.objective)
    ) {
      best = r;
    }
  }
  return best;
}

/**
 * When no board reaches the trait target, finds which owned (captured) units to drop —
 * one, two, or three when fewer are not enough — so the rest of the board can reach more traits.
 * Carries stay locked: the player picked them on purpose.
 */
export function computeRemovalSuggestions(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  currentBest: number
): RemovalSuggestion[] {
  if (input.mode === "collab") return [];
  const carrySet = new Set(input.carryIds);
  const owned = Array.from(new Set(input.includeIds)).filter(
    (id) => !carrySet.has(id) && dataset.championById[id]
  );
  if (owned.length === 0) return [];
  const slots = input.level + (input.mode === "ladder" && input.tacticianSlot ? 1 : 0);

  const carryIdSet = new Set(input.carryIds);
  const collabSet = new Set(input.collabIds);
  const tryRemove = (ids: string[]): RemovalSuggestion => {
    const drop = new Set(ids);
    const resultingIncludeIds = input.includeIds.filter((id) => !drop.has(id));
    const nextInput = { ...input, includeIds: resultingIncludeIds };
    const best = quickBestBoard(dataset, nextInput, slots, levelCostBounds(dataset, nextInput));
    const reachable = best?.evalRes.activeTraitCount ?? 0;
    return {
      remove: ids.map((id) => dataset.championById[id]),
      reachableTraits: reachable,
      meetsGoal: reachable >= input.targetTraits,
      resultingIncludeIds,
      team: best
        ? buildSolvedTeam(best.board, dataset, nextInput, carryIdSet, collabSet, best.evalRes.rawStrength, false)
        : null,
    };
  };

  const singles = owned.map((id) => tryRemove([id]));
  singles.sort((a, b) => b.reachableTraits - a.reachableTraits);
  const out: RemovalSuggestion[] = [...singles];

  // Widen only while nothing reaches the goal: pairs, then triples, from the most helpful singles.
  const top = singles.slice(0, 5).map((s) => s.remove[0].id);
  if (!out.some((s) => s.meetsGoal) && owned.length >= 2) {
    for (let i = 0; i < top.length; i++) {
      for (let j = i + 1; j < top.length; j++) out.push(tryRemove([top[i], top[j]]));
    }
  }
  if (!out.some((s) => s.meetsGoal) && owned.length >= 3) {
    for (let i = 0; i < top.length; i++) {
      for (let j = i + 1; j < top.length; j++) {
        for (let k = j + 1; k < top.length; k++) out.push(tryRemove([top[i], top[j], top[k]]));
      }
    }
  }

  // A bigger removal is only worth showing when it beats every smaller one.
  const bestBySize = new Map<number, number>();
  for (const s of out) {
    bestBySize.set(s.remove.length, Math.max(bestBySize.get(s.remove.length) ?? 0, s.reachableTraits));
  }
  const bestBelow = (size: number) => {
    let best = currentBest;
    for (const [n, v] of bestBySize) if (n < size) best = Math.max(best, v);
    return best;
  };

  return out
    .filter((s) => s.reachableTraits > bestBelow(s.remove.length))
    .sort(
      (a, b) =>
        Number(b.meetsGoal) - Number(a.meetsGoal) ||
        a.remove.length - b.remove.length ||
        b.reachableTraits - a.reachableTraits
    )
    .slice(0, 4);
}

/**
 * Build Lv.3 → Lv.10 transition roadmap for a solved Thứ Hạng Tộc Hệ board.
 */
export function buildLevelRoadmap(
  dataset: TeamBuilderDataset,
  input: SolverInput,
  anchorTeam: SolvedTeam
): RoadmapStep[] {
  const anchorIds = new Set(anchorTeam.units.map((u) => u.id));
  const steps: RoadmapStep[] = [];
  const levels = [3, 4, 5, 6, 7, 8, 9, 10];
  let prevIds = new Set<string>();

  for (const lv of levels) {
    const slots = lv + (input.tacticianSlot ? 1 : 0);
    const targetTraits = getDefaultLadderTarget(slots);

    let units: BuilderChampion[];
    let activeTraitCount: number;

    if (lv === input.level) {
      units = anchorTeam.units;
      activeTraitCount = anchorTeam.activeTraitCount;
    } else {
      const stepInput: SolverInput = {
        ...input,
        mode: "ladder",
        level: lv,
        targetTraits,
        includeIds: input.includeIds.filter((id) => {
          const u = dataset.championById[id];
          if (!u) return false;
          if (lv <= 4 && u.cost >= 4) return false;
          if (lv <= 6 && u.cost >= 5) return false;
          if (lv < (u.unlockLevel ?? 0)) return false;
          return true;
        }),
        carryIds: input.carryIds.filter((id) => {
          const u = dataset.championById[id];
          if (!u) return false;
          if (lv <= 4 && u.cost >= 4) return false;
          if (lv <= 6 && u.cost >= 5) return false;
          if (lv < (u.unlockLevel ?? 0)) return false;
          return true;
        }),
      };
      const bounds = levelCostBounds(dataset, stepInput);
      const res = runSolverPass(dataset, stepInput, slots, bounds, false, anchorIds, 55, 320);
      if (res.length > 0) {
        units = [...res[0].board].sort(
          (a, b) => b.cost - a.cost || a.name.localeCompare(b.name, "vi")
        );
        activeTraitCount = res[0].evalRes.activeTraitCount;
      } else {
        units = [...anchorTeam.units]
          .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, "vi"))
          .slice(0, slots);
        const traitCounts = new Map<string, number>();
        for (const u of units) {
          for (const tid of u.traits) {
            const delta = tid === TRAIT_ID_KDA ? input.kdaStars : 1;
            traitCounts.set(tid, (traitCounts.get(tid) ?? 0) + delta);
          }
        }
        for (const emb of input.emblemTraitIds) {
          traitCounts.set(emb, (traitCounts.get(emb) ?? 0) + 1);
        }
        activeTraitCount = 0;
        for (const [tid, cnt] of traitCounts.entries()) {
          const def = dataset.traits[tid];
          const minUnits = def?.breakpoints?.[0] ?? 0;
          if (def && !def.isUnique && minUnits > 0 && cnt >= minUnits) {
            activeTraitCount++;
          }
        }
      }
    }

    const curIds = new Set(units.map((u) => u.id));
    const addedIds = new Set<string>();
    const tempIds = new Set<string>();
    for (const u of units) {
      if (prevIds.size > 0 && !prevIds.has(u.id)) addedIds.add(u.id);
      if (lv < input.level && !anchorIds.has(u.id)) tempIds.add(u.id);
    }
    prevIds = curIds;

    steps.push({
      level: lv,
      slots,
      targetTraits,
      units,
      activeTraitCount,
      addedIds,
      tempIds,
    });
  }

  return steps;
}
