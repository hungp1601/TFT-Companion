import { useEffect, useState, type MutableRefObject } from "react";
import { decodeTeamPlannerCode, type TeamBuilderDataset } from "../../data/teamBuilderData";
import { parseCapturedBoardOcr } from "../../utils/boardCaptureParser";
import { matchPortraitPatches } from "../../utils/portraitMatcher";
import {
  isTauriRuntime,
  type LastCombatBoardSnapshot,
  type ResolvedCombatBoard,
} from "./teamBuilderControls";

export interface ClipboardOffer {
  code: string;
  unitIds: string[];
}

export function useTeamBuilderSync(
  dataset: TeamBuilderDataset | null,
  lastSeenClipRef: MutableRefObject<string>,
  lastSelfCopiedRef: MutableRefObject<string>
) {
  const [combatBoard, setCombatBoard] = useState<ResolvedCombatBoard | null>(null);
  const [clipboardOffer, setClipboardOffer] = useState<ClipboardOffer | null>(null);

  // Auto-sync latest PvP combat board (Damage Meter 2D portrait matching)
  useEffect(() => {
    if (!dataset || !isTauriRuntime()) return;
    let alive = true;
    let reqId = 0;
    let unlisten: (() => void) | undefined;

    const loadCombatBoard = async () => {
      const myReq = ++reqId;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const snap = await invoke<LastCombatBoardSnapshot | null>("get_last_combat_board");
        if (!alive || myReq !== reqId || !snap) return;
        const fromPortraits = await matchPortraitPatches(snap.portrait_patches, dataset.champions);
        if (!alive || myReq !== reqId) return;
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
        if (alive && myReq === reqId && merged.length > 0) {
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

  // Lightweight auto-clipboard watcher for new 02...TFTSet19 Team Planner codes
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
  }, [dataset, lastSeenClipRef, lastSelfCopiedRef]);

  return { combatBoard, clipboardOffer, setClipboardOffer };
}
