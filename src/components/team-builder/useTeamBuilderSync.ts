import { useEffect, useState, type MutableRefObject } from "react";
import { decodeTeamPlannerCode, type TeamBuilderDataset } from "../../data/teamBuilderData";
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
        if (!alive || myReq !== reqId) return;
        if (!snap) return setCombatBoard(null);
        // Portraits only: the snapshot's fast HUD OCR has player names, never board units
        const unitIds = await matchPortraitPatches(snap.portrait_patches, dataset.champions);
        // < 3 is a hidden Damage Meter, not a board
        if (alive && myReq === reqId && unitIds.length >= 3) {
          setCombatBoard({
            stage: snap.stage,
            opponent: snap.opponent,
            level: snap.level,
            unitIds,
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
