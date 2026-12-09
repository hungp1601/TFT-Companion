import {
  TeamBuilderDataset,
  decodeTeamPlannerCode,
} from "../data/teamBuilderData";
import { normalizeViSearch } from "./vietnameseSearch";

export interface BoardOcrLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
}

export interface BoardOcrPayload {
  ok: boolean;
  error?: string | null;
  lines: BoardOcrLine[];
  portrait_patches?: string[];
  image_width: number;
  image_height: number;
  elapsed_ms: number;
}

export interface ParsedBoardCapture {
  source: "planner_code" | "ocr";
  boardUnitIds: string[];
  inferredBoardUnitIds: string[];
  shopUnitIds: string[];
  detectedTraitIds: string[];
  detectedLevel: number | null;
  matchedCollabPresetId: string | null;
  elapsedMs: number;
}

function norm(raw: string): string {
  return normalizeViSearch(raw);
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < a.length || j < b.length) edits++;
  return edits <= 1;
}

interface ChampMatcher {
  id: string;
  aliases: string[]; // normalized alias strings
}

function buildChampMatchers(dataset: TeamBuilderDataset): ChampMatcher[] {
  return dataset.champions.map((u) => {
    const rawAliases = [
      u.name,
      u.enName,
      u.name.replace(/\s*\([^)]*\)\s*/g, "").trim(),
      u.enName.replace(/\s*\([^)]*\)\s*/g, "").trim(),
    ];
    if (u.id === "DA_Nunu19") rawAliases.push("Nunu", "Nunu Willump");
    if (u.id === "DA_DrMundo19") rawAliases.push("Mundo", "Dr Mundo");
    if (u.id === "DA_TwistedFate19") rawAliases.push("Twisted Fate");
    if (u.id === "DA_MissFortune19") rawAliases.push("Miss Fortune");
    if (u.id === "DA_RenataGlasc19") rawAliases.push("Renata", "Renata Glasc");
    if (u.id === "DA_KSante19") rawAliases.push("KSante", "K Sante");
    if (u.id === "DA_Kaisa19") rawAliases.push("KaiSa", "Kai Sa");

    const aliases = Array.from(new Set(rawAliases.map(norm).filter((s) => s.length >= 2)));
    return { id: u.id, aliases };
  });
}

function matchChampionInLine(lineNorm: string, matchers: ChampMatcher[]): string | null {
  if (!lineNorm || lineNorm.length > 36) return null;
  const words = lineNorm.split(" ");

  // 1. Exact full-line match (highest precision — ideal for shop cards & team planner labels)
  for (const m of matchers) {
    for (const alias of m.aliases) {
      if (lineNorm === alias) return m.id;
    }
  }

  // 2. Exact word/phrase boundary match (skip 2-letter names like "vi" unless whole line or exact token >= 3 chars)
  for (const m of matchers) {
    for (const alias of m.aliases) {
      if (alias.length < 3) continue;
      if (alias.includes(" ")) {
        if (lineNorm.includes(alias)) return m.id;
      } else if (words.includes(alias)) {
        return m.id;
      }
    }
  }

  // 3. Fuzzy match (edit distance <= 1) for >= 5-char single-word names (handles minor OCR noise)
  for (const m of matchers) {
    for (const alias of m.aliases) {
      if (alias.length < 5 || alias.includes(" ")) continue;
      for (const w of words) {
        if (w.length >= 4 && editDistanceAtMostOne(w, alias)) {
          return m.id;
        }
      }
    }
  }

  return null;
}

function extractLevelFromLines(lines: BoardOcrLine[]): number | null {
  for (const line of lines) {
    const t = line.text.trim();
    const m = t.match(/(?:cấp|cap|lv\.?|lvl\.?|level)\s*(\d{1,2})/i);
    if (m) {
      const lv = Number(m[1]);
      if (lv >= 3 && lv <= 10) return lv;
    }
  }
  return null;
}

export function parseCapturedBoardOcr(
  payload: BoardOcrPayload,
  dataset: TeamBuilderDataset
): ParsedBoardCapture {
  // 1. Check if a Team Planner code is visible on screen
  for (const line of payload.lines) {
    if (/02[0-9a-f]{6,}TFTSet19/i.test(line.text)) {
      const decoded = decodeTeamPlannerCode(line.text, dataset.codeToChampionId);
      if (decoded.unitIds.length > 0) {
        return {
          source: "planner_code",
          boardUnitIds: decoded.unitIds,
          inferredBoardUnitIds: [],
          shopUnitIds: [],
          detectedTraitIds: [],
          detectedLevel: extractLevelFromLines(payload.lines),
          matchedCollabPresetId: null,
          elapsedMs: payload.elapsed_ms,
        };
      }
    }
  }

  const matchers = buildChampMatchers(dataset);
  const boardSet = new Set<string>();
  const shopSet = new Set<string>();
  const traitSet = new Set<string>();

  // Match ALL Set 19 traits (including unique traits like Indie -> Seraphine!)
  const traitMatchers = Object.values(dataset.traits).map((tr) => ({
    id: tr.id,
    aliases: Array.from(new Set([norm(tr.name), norm(tr.enName)].filter((s) => s.length >= 3))),
  }));

  for (const line of payload.lines) {
    if (line.confidence < 0.28) continue;
    const lineNorm = norm(line.text);
    if (!lineNorm) continue;

    // Left trait sidebar detection (x < 0.24, y between 0.14 and 0.86)
    if (line.x < 0.24 && line.y >= 0.14 && line.y <= 0.86) {
      const words = lineNorm.split(" ");
      let matchedTrait = false;
      for (const tm of traitMatchers) {
        const hit = tm.aliases.some(
          (al) =>
            lineNorm === al ||
            (al.includes(" ") ? lineNorm.includes(al) : words.includes(al)) ||
            (al.length >= 5 && editDistanceAtMostOne(lineNorm, al))
        );
        if (hit) {
          traitSet.add(tm.id);
          matchedTrait = true;
        }
      }
      if (matchedTrait) continue;
    }

    // Champion detection: split Shop bar (bottom y >= 0.78) vs Board / Team Planner / Damage panel (y < 0.78)
    const champId = matchChampionInLine(lineNorm, matchers);
    if (champId) {
      if (line.y >= 0.78) {
        shopSet.add(champId);
      } else {
        boardSet.add(champId);
      }
    }
  }

  // Remove any unit already detected on board from shop list
  for (const id of boardSet) {
    shopSet.delete(id);
  }

  const boardUnitIds = Array.from(boardSet).slice(0, 10);
  const shopUnitIds = Array.from(shopSet).slice(0, 6);
  const detectedTraitIds = Array.from(traitSet);
  const detectedLevel = extractLevelFromLines(payload.lines);

  // If no explicit board champion names were visible (e.g. 3D board during planning phase),
  // infer likely board champions from the left sidebar trait signature + level.
  const inferredBoardUnitIds: string[] = [];
  if (boardUnitIds.length === 0 && detectedTraitIds.length > 0) {
    const maxSlots = detectedLevel ?? 6;
    const maxRealisticCost = maxSlots <= 4 ? 3 : maxSlots <= 6 ? 4 : 5;
    const uncovered = new Set(detectedTraitIds);
    const picked = new Set<string>();

    // Pass 1: exact unique traits (e.g., Indie -> Seraphine, Emo -> Amumu)
    for (const tid of detectedTraitIds) {
      const tr = dataset.traits[tid];
      if (!tr?.isUnique) continue;
      const owner = dataset.champions.find((u) => u.allTraits.includes(tid));
      if (owner && !picked.has(owner.id)) {
        picked.add(owner.id);
        inferredBoardUnitIds.push(owner.id);
        for (const t of owner.allTraits) uncovered.delete(t);
      }
    }

    // Pass 2: greedy trait-set cover over realistic-cost champions matching detected traits
    const detectedSet = new Set(detectedTraitIds);
    while (inferredBoardUnitIds.length < maxSlots && uncovered.size > 0) {
      let bestUnitId: string | null = null;
      let bestScore = -Infinity;
      for (const u of dataset.champions) {
        if (picked.has(u.id) || u.cost > maxRealisticCost) continue;
        // Prefer units whose traits are all present on the sidebar (zero spurious traits)
        let newCovered = 0;
        let matchingTotal = 0;
        let extraTraits = 0;
        for (const tid of u.traits) {
          if (uncovered.has(tid)) newCovered++;
          if (detectedSet.has(tid)) matchingTotal++;
          else extraTraits++;
        }
        if (newCovered === 0) continue;
        const score = newCovered * 10 + matchingTotal * 3 - extraTraits * 6 - u.cost * 0.4;
        if (score > bestScore) {
          bestScore = score;
          bestUnitId = u.id;
        }
      }
      if (!bestUnitId) break;
      picked.add(bestUnitId);
      inferredBoardUnitIds.push(bestUnitId);
      const chosen = dataset.championById[bestUnitId];
      if (chosen) {
        for (const t of chosen.allTraits) uncovered.delete(t);
      }
    }
  }

  const allDetected = new Set([...boardUnitIds, ...inferredBoardUnitIds, ...shopUnitIds]);

  // Best-matching Collab preset if >= 2 units overlap
  let matchedCollabPresetId: string | null = null;
  let bestOverlap = 1;
  for (const preset of dataset.collabSets) {
    let overlap = 0;
    for (const uid of preset.unitIds) {
      if (allDetected.has(uid)) overlap++;
    }
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      matchedCollabPresetId = preset.id;
    }
  }

  return {
    source: "ocr",
    boardUnitIds,
    inferredBoardUnitIds,
    shopUnitIds,
    detectedTraitIds,
    detectedLevel,
    matchedCollabPresetId,
    elapsedMs: payload.elapsed_ms,
  };
}
