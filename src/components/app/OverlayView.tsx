import { useEffect, useRef, useState } from "react";
import { isTeamBuilderEnabled } from "../../config/features";
import { UpdateBadge, type UpdateInfo } from "../../hooks/useAppUpdater";
import { useDraggable } from "../../hooks/useDraggable";
import { useI18n } from "../../i18n";
import { AugmentTierOverlay } from "../AugmentTierOverlay";
import { LobbyOverlayPanel } from "../LobbyOverlayPanel";
import { MetaCompsPanel } from "../MetaCompsPanel";
import { MetaItemsPanel } from "../MetaItemsPanel";
import { PinnedWidget } from "../PinnedWidget";
import { TeamBuilderPanel } from "../TeamBuilderPanel";
import { IconGrid, IconHexagon, IconHome, IconSword, IconUsers } from "../icons";
import { tauriInvoke, type FollowedProfile, type PlayerInfo } from "./appUtils";

interface OverlayViewProps {
  inTauri: boolean;
  player: PlayerInfo | null;
  followedProfile: FollowedProfile | null;
  pinned: boolean;
  pinnedRank: string;
  pinnedInGame: boolean;
  onUnpin: () => void;
  onBackToDashboard: () => void;
  updateInfo: UpdateInfo;
}

export function OverlayView({
  inTauri,
  player,
  followedProfile,
  pinned,
  pinnedRank,
  pinnedInGame,
  onUnpin,
  onBackToDashboard,
  updateInfo,
}: OverlayViewProps) {
  const { t } = useI18n();
  const [showOverlayComps, setShowOverlayComps] = useState(false);
  const [showOverlayBuilder, setShowOverlayBuilder] = useState(false);
  const [showOverlayItems, setShowOverlayItems] = useState(false);
  const [showOverlayLobby, setShowOverlayLobby] = useState(false);
  const [overlayDragging, setOverlayDragging] = useState(false);

  const pillDrag = useDraggable(true, { x: 14, y: 10 });
  const pillPosRef = useRef(pillDrag.pos);
  pillPosRef.current = pillDrag.pos;
  const lastHitRectsKeyRef = useRef<string>("");
  const anyOverlayDrawerOpen =
    showOverlayComps || showOverlayBuilder || showOverlayItems || showOverlayLobby;

  useEffect(() => {
    if (!inTauri) return;
    const onDragEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ dragging?: boolean }>).detail;
      setOverlayDragging(Boolean(detail?.dragging));
    };
    window.addEventListener("hex-overlay-drag", onDragEvent);
    return () => window.removeEventListener("hex-overlay-drag", onDragEvent);
  }, [inTauri]);

  // Sync overlay hit-test area to exact interactive HUD element bounds so
  // transparent areas outside the pill bar & open drawers stay click-through.
  useEffect(() => {
    if (!inTauri) return;

    const sendHitRects = () => {
      if (overlayDragging || pillDrag.dragging) {
        const dragKey = `drag:${anyOverlayDrawerOpen ? 1 : 0}`;
        if (lastHitRectsKeyRef.current === dragKey) return;
        lastHitRectsKeyRef.current = dragKey;
        tauriInvoke("set_panel_rects", {
          rects: [{ x: 0, y: 0, width: 8000, height: 8000 }],
          interactive: anyOverlayDrawerOpen,
        }).catch(() => {});
        return;
      }

      const nodes = document.querySelectorAll(".hex-hud-interactive");
      const rects: { x: number; y: number; width: number; height: number }[] = [];
      const pad = 4;
      nodes.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        const x = Math.max(0, Math.floor(r.left - pad));
        const y = Math.max(0, Math.floor(r.top - pad));
        const right = Math.ceil(r.right + pad);
        const bottom = Math.ceil(r.bottom + pad);
        rects.push({
          x,
          y,
          width: Math.max(16, right - x),
          height: Math.max(16, bottom - y),
        });
      });

      if (rects.length === 0) {
        rects.push({
          x: Math.max(0, Math.round(pillPosRef.current.x - 4)),
          y: Math.max(0, Math.round(pillPosRef.current.y - 4)),
          width: isTeamBuilderEnabled() ? 216 : 180,
          height: 48,
        });
      }

      const nextKey = `${anyOverlayDrawerOpen ? 1 : 0}|${rects
        .map((r) => `${r.x},${r.y},${r.width},${r.height}`)
        .join(";")}`;
      if (lastHitRectsKeyRef.current === nextKey) return;
      lastHitRectsKeyRef.current = nextKey;

      tauriInvoke("set_panel_rects", {
        rects,
        interactive: anyOverlayDrawerOpen,
      }).catch(() => {});
    };

    const container = document.querySelector(".overlay-view");
    const resizeObs =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => scheduleSync(false)) : null;
    const observeInteractive = () => {
      if (!resizeObs) return;
      resizeObs.disconnect();
      document.querySelectorAll(".hex-hud-interactive").forEach((el) => resizeObs.observe(el));
    };

    let rafId: number | null = null;
    let needsReobserve = false;
    const scheduleSync = (reobserve = false) => {
      if (reobserve) needsReobserve = true;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (needsReobserve) {
          needsReobserve = false;
          observeInteractive();
        }
        sendHitRects();
      });
    };

    observeInteractive();
    sendHitRects();
    scheduleSync(false);

    const mutObs =
      container && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            scheduleSync(true);
          })
        : null;
    if (mutObs && container) {
      mutObs.observe(container, {
        childList: true,
        subtree: true,
      });
    }

    const onResize = () => scheduleSync(false);
    window.addEventListener("resize", onResize);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      mutObs?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [
    inTauri,
    anyOverlayDrawerOpen,
    showOverlayComps,
    showOverlayBuilder,
    showOverlayItems,
    showOverlayLobby,
    overlayDragging,
    pillDrag.dragging,
  ]);

  // Recover overlay keyboard focus whenever user clicks any search/input inside overlay after clicking outside
  useEffect(() => {
    if (!inTauri) return;
    const onPointerDownCapture = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const inputEl = target?.closest("input, textarea, select") as HTMLElement | null;
      if (inputEl) {
        tauriInvoke("focus_overlay_input")
          .then(() => {
            inputEl.focus();
            setTimeout(() => inputEl.focus(), 40);
          })
          .catch(() => {
            inputEl.focus();
          });
      }
    };
    window.addEventListener("pointerdown", onPointerDownCapture, true);
    return () => window.removeEventListener("pointerdown", onPointerDownCapture, true);
  }, [inTauri]);

  // Close overlay drawers on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOverlayDragging(false);
        setShowOverlayComps(false);
        setShowOverlayBuilder(false);
        setShowOverlayItems(false);
        setShowOverlayLobby(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="app-container overlay-view">
      <div
        className={`hex-overlay-pillbar hex-hud-interactive hex-drag-handle ${
          pillDrag.dragging ? "hex-dragging" : ""
        }`}
        style={{ left: pillDrag.pos.x, top: pillDrag.pos.y }}
        onPointerDown={pillDrag.onPointerDown}
        title={t("action.dragBarTip")}
      >
        <span
          aria-hidden="true"
          style={{ color: "var(--text-faint)", fontSize: 12, padding: "0 2px", lineHeight: 1 }}
        >
          ⠿
        </span>
        <button
          type="button"
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${
            showOverlayComps ? "hex-overlay-pillbtn-active" : ""
          }`}
          title={t("nav.comps")}
          aria-label={t("nav.comps")}
          onClick={() => {
            setShowOverlayComps((v) => !v);
            setShowOverlayBuilder(false);
            setShowOverlayItems(false);
            setShowOverlayLobby(false);
          }}
        >
          <IconGrid size={15} />
        </button>
        {isTeamBuilderEnabled() && (
          <button
            type="button"
            className={`hex-overlay-pillbtn hex-overlay-iconbtn ${
              showOverlayBuilder ? "hex-overlay-pillbtn-active" : ""
            }`}
            title={t("nav.builder")}
            aria-label={t("nav.builder")}
            onClick={() => {
              setShowOverlayBuilder((v) => !v);
              setShowOverlayComps(false);
              setShowOverlayItems(false);
              setShowOverlayLobby(false);
            }}
          >
            <IconHexagon size={15} />
          </button>
        )}
        <button
          type="button"
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${
            showOverlayItems ? "hex-overlay-pillbtn-active" : ""
          }`}
          title={t("nav.items")}
          aria-label={t("nav.items")}
          onClick={() => {
            setShowOverlayItems((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayBuilder(false);
            setShowOverlayLobby(false);
          }}
        >
          <IconSword size={15} />
        </button>
        <button
          type="button"
          className={`hex-overlay-pillbtn hex-overlay-iconbtn ${
            showOverlayLobby ? "hex-overlay-pillbtn-active" : ""
          }`}
          title={t("lobby.title")}
          aria-label={t("lobby.title")}
          onClick={() => {
            setShowOverlayLobby((v) => !v);
            setShowOverlayComps(false);
            setShowOverlayBuilder(false);
            setShowOverlayItems(false);
          }}
        >
          <IconUsers size={15} />
        </button>
        <button
          type="button"
          className="hex-overlay-pillbtn hex-overlay-iconbtn"
          title={t("action.dashboard")}
          aria-label={t("action.dashboard")}
          onClick={onBackToDashboard}
        >
          <IconHome size={15} />
        </button>
      </div>

      <AugmentTierOverlay />
      {showOverlayComps && (
        <MetaCompsPanel overlayMode onClose={() => setShowOverlayComps(false)} />
      )}
      {isTeamBuilderEnabled() && showOverlayBuilder && (
        <TeamBuilderPanel overlayMode onClose={() => setShowOverlayBuilder(false)} />
      )}
      {showOverlayItems && (
        <MetaItemsPanel overlayMode onClose={() => setShowOverlayItems(false)} />
      )}
      {showOverlayLobby && (
        <LobbyOverlayPanel
          platform={followedProfile?.platform}
          onClose={() => setShowOverlayLobby(false)}
        />
      )}

      {pinned && player && (
        <PinnedWidget
          data={player}
          rankLabel={pinnedRank}
          inGame={pinnedInGame}
          onUnpin={onUnpin}
        />
      )}

      <UpdateBadge update={updateInfo} />
    </div>
  );
}
