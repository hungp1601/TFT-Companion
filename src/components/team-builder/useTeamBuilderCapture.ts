import { useEffect, useRef, useState } from "react";
import { getDefaultLadderTarget, type TeamBuilderDataset } from "../../data/teamBuilderData";
import {
  matchCollabPreset,
  parseCapturedBoardOcr,
  type BoardOcrPayload,
  type ParsedBoardCapture,
} from "../../utils/boardCaptureParser";
import { matchPortraitPatches } from "../../utils/portraitMatcher";
import type { BuilderMode, SolverInput } from "../../utils/teamBuilderSolver";
import { isTauriRuntime } from "./teamBuilderControls";

interface UseTeamBuilderCaptureArgs {
  dataset: TeamBuilderDataset | null;
  locale: string;
  mode: BuilderMode;
  level: number;
  tacticianSlot: boolean;
  targetTraits: number;
  minCollab: 3 | 5;
  carryIds: string[];
  excludeIds: string[];
  collabIds: string[];
  onApplyPlannerCode: (raw: string) => void;
  onSetPlannerInput: (v: string) => void;
  onUpdateState: (next: {
    includeIds?: string[];
    excludeIds?: string[];
    level?: number;
    targetTraits?: number;
    collabIds?: string[];
    selectedCollabPresetId?: string;
  }) => void;
  onRunSolve: (overrides?: Partial<SolverInput>) => void;
}

export function useTeamBuilderCapture({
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
  onApplyPlannerCode,
  onSetPlannerInput,
  onUpdateState,
  onRunSolve,
}: UseTeamBuilderCaptureArgs) {
  const [capturing, setCapturing] = useState(false);
  const [captureResult, setCaptureResult] = useState<ParsedBoardCapture | null>(null);
  const [captureMsg, setCaptureMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const captureGenRef = useRef(0);
  const latestRef = useRef({
    mode,
    level,
    tacticianSlot,
    targetTraits,
    minCollab,
    carryIds,
    excludeIds,
    collabIds,
    onUpdateState,
    onRunSolve,
  });
  latestRef.current = {
    mode,
    level,
    tacticianSlot,
    targetTraits,
    minCollab,
    carryIds,
    excludeIds,
    collabIds,
    onUpdateState,
    onRunSolve,
  };

  useEffect(() => {
    return () => {
      captureGenRef.current++;
    };
  }, []);

  const resetCapture = () => {
    captureGenRef.current++;
    setCapturing(false);
    setCaptureResult(null);
    setCaptureMsg(null);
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
        setCaptureMsg({
          ok: false,
          text: "Clipboard đang trống. Hãy sao chép mã đội hình (02...TFTSet19) trong TFT.",
        });
        return;
      }
      onSetPlannerInput(clipText.trim());
      onApplyPlannerCode(clipText);
    } catch (err) {
      setCaptureMsg({ ok: false, text: `Không đọc được Clipboard: ${String(err)}` });
    }
  };

  const handleCaptureBoard = async () => {
    if (!dataset || capturing) return;
    const gen = ++captureGenRef.current;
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
      if (gen !== captureGenRef.current) return;

      if (!payload.ok) {
        setCaptureMsg({
          ok: false,
          text:
            payload.error ||
            "Không chụp được cửa sổ TFT. Kiểm tra quyền Ghi màn hình trong Cài đặt.",
        });
        return;
      }

      const parsed = parseCapturedBoardOcr(payload, dataset);
      const portraitIds =
        payload.portrait_patches && payload.portrait_patches.length > 0
          ? await matchPortraitPatches(payload.portrait_patches, dataset.champions)
          : [];
      if (gen !== captureGenRef.current) return;
      const detectedUnits = Array.from(new Set([...parsed.boardUnitIds, ...portraitIds])).slice(
        0,
        10
      );
      setCaptureResult(parsed);

      const cur = latestRef.current;
      let nextLevel = cur.level;
      if (parsed.detectedLevel && parsed.detectedLevel >= 4 && parsed.detectedLevel <= 10) {
        nextLevel = Math.max(cur.mode === "ladder" ? 4 : 5, parsed.detectedLevel);
      } else if (detectedUnits.length > cur.level) {
        nextLevel = Math.min(10, detectedUnits.length);
      }

      let nextTarget = cur.targetTraits;
      if (cur.mode === "ladder" && nextLevel !== cur.level) {
        nextTarget = getDefaultLadderTarget(nextLevel + (cur.tacticianSlot ? 1 : 0));
      }

      let nextCollabIds = cur.collabIds;
      let matchedPresetId: string | undefined;
      if (cur.mode === "collab" && cur.collabIds.length < cur.minCollab) {
        const presetId = matchCollabPreset(detectedUnits, dataset);
        const preset = dataset.collabSets.find((p) => p.id === presetId);
        if (preset) {
          matchedPresetId = preset.id;
          nextCollabIds = preset.unitIds;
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
        if (nextLevel !== cur.level || matchedPresetId) {
          cur.onUpdateState({
            level: nextLevel,
            targetTraits: nextTarget,
            collabIds: matchedPresetId ? nextCollabIds : undefined,
            selectedCollabPresetId: matchedPresetId,
          });
        }
        return;
      }

      const detSet = new Set(detectedUnits);
      const nextInclude = detectedUnits.filter((id) => !cur.carryIds.includes(id));
      const nextExclude = cur.excludeIds.filter(
        (id) => !detSet.has(id) && !nextCollabIds.includes(id)
      );

      cur.onUpdateState({
        includeIds: nextInclude,
        excludeIds: nextExclude,
        level: nextLevel,
        targetTraits: nextTarget,
        collabIds: matchedPresetId ? nextCollabIds : undefined,
        selectedCollabPresetId: matchedPresetId,
      });

      setCaptureMsg({
        ok: true,
        text: `Đã bắt ${detectedUnits.length} tướng${
          parsed.detectedLevel ? ` · Lv.${parsed.detectedLevel}` : ""
        }${
          parsed.detectedTraitIds.length > 0 ? ` · ${parsed.detectedTraitIds.length} tộc` : ""
        }${matchedPresetId ? " · tự chọn bộ Collab" : ""} (${parsed.elapsedMs}ms).`,
      });

      cur.onRunSolve({
        includeIds: nextInclude,
        excludeIds: nextExclude,
        level: nextLevel,
        targetTraits: nextTarget,
        collabIds: nextCollabIds,
      });
    } catch (err) {
      if (gen === captureGenRef.current) {
        setCaptureMsg({ ok: false, text: `Lỗi capture: ${String(err)}` });
      }
    } finally {
      if (gen === captureGenRef.current) {
        setCapturing(false);
      }
    }
  };

  return {
    capturing,
    captureResult,
    captureMsg,
    resetCapture,
    handleCaptureBoard,
    handlePasteFromClipboard,
  };
}
