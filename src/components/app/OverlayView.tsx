import { useEffect, useRef, useState } from "react";
import { isTeamBuilderEnabled } from "../../config/features";
import { UpdateBadge, type UpdateInfo } from "../../hooks/useAppUpdater";
import { OVERLAY_DRAG_EVENT, useDraggable } from "../../hooks/useDraggable";
import { useI18n } from "../../i18n";
import { AugmentTierOverlay } from "../AugmentTierOverlay";
import { LobbyOverlayPanel } from "../LobbyOverlayPanel";
import { MetaCompsPanel } from "../MetaCompsPanel";
import { MetaItemsPanel } from "../MetaItemsPanel";
import { PinnedComp } from "../meta-comps/PinnedComp";
import { ShopMarkers } from "../meta-comps/ShopMarkers";
import { useDDragonAssets } from "../meta-comps/metaCompsUtils";
import { useLinger } from "../../hooks/useLinger";
import { usePreference } from "../../hooks/usePreference";
import { useMetaRows } from "../meta-comps/useMetaRows";
import { compKey, usePinnedCompKey } from "../meta-comps/compPin";
import { PinnedWidget } from "../PinnedWidget";
import { TeamBuilderPanel } from "../TeamBuilderPanel";
import { IconGrid, IconHexagon, IconHome, IconSword, IconUsers } from "../icons";
import { tauriInvoke, type FollowedProfile, type PlayerInfo } from "./appUtils";
import { OverlayHint } from "./OverlayHint";
import { OverlayRecordButton } from "./OverlayRecordButton";
import { HudTips, INGAME_GUIDE_KEY, SHOP_MARKERS_KEY } from "./HudTips";

const drawers = [
  { id: "comps", label: "nav.comps", Icon: IconGrid },
  { id: "builder", label: "nav.builder", Icon: IconHexagon },
  { id: "items", label: "nav.items", Icon: IconSword },
  { id: "lobby", label: "lobby.title", Icon: IconUsers },
] as const;

/** A little over --motion-exit, so the fade finishes before the panel unmounts. */
const DRAWER_EXIT_MS = 140;

type Drawer = (typeof drawers)[number]["id"] | "guide";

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
  const pinnedCompKey = usePinnedCompKey();
  const { rows, loadState } = useMetaRows("comps", 100, !!pinnedCompKey);
  const pinnedComp = rows.find((row) => compKey(row) === pinnedCompKey);
  const [shopMarkersPref] = usePreference(SHOP_MARKERS_KEY);
  const [ingameGuide] = usePreference(INGAME_GUIDE_KEY);
  const shopMarkers = ingameGuide && shopMarkersPref;
  const assets = useDDragonAssets();
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  // Going from one drawer straight to another: the new one starts half visible, so the game does not flash through.
  const [swapping, setSwapping] = useState(false);
  const { value: shownDrawer, leaving } = useLinger(drawer === "guide" ? null : drawer, DRAWER_EXIT_MS);
  const activeTrigger = useRef<HTMLButtonElement>(null);
  const builderEnabled = isTeamBuilderEnabled();

  const pillDrag = useDraggable(true, { x: 14, y: 6 });
  const pillPosRef = useRef(pillDrag.pos);
  pillPosRef.current = pillDrag.pos;
  const lastHitRectsKeyRef = useRef<string>("");
  const anyOverlayDrawerOpen = drawer !== null;
  useEffect(() => {
    if (!pinnedComp && drawer === "guide") setDrawer(null);
  }, [pinnedComp, drawer]);

  function closeDrawer() {
    activeTrigger.current?.focus({ preventScroll: true });
    setDrawer(null);
  }

  // Sync overlay hit-test area to exact interactive HUD element bounds so
  // transparent areas outside the pill bar & open drawers stay click-through.
  useEffect(() => {
    if (!inTauri) return;

    // Drags are tracked in a ref (not state) so starting one does not re-render every drawer.
    let dragging = false;
    const sendHitRects = () => {
      if (dragging) {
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
          width: isTeamBuilderEnabled() ? 252 : 216,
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
    // A panel slides in: measure it again where it comes to rest.
    container?.addEventListener("animationend", onResize);
    const onDragEvent = (e: Event) => {
      dragging = Boolean((e as CustomEvent<{ dragging?: boolean }>).detail?.dragging);
      // Released panels changed position: measure them again right away.
      if (!dragging) lastHitRectsKeyRef.current = "";
      sendHitRects();
    };
    window.addEventListener(OVERLAY_DRAG_EVENT, onDragEvent);
    return () => {
      window.removeEventListener(OVERLAY_DRAG_EVENT, onDragEvent);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      mutObs?.disconnect();
      window.removeEventListener("resize", onResize);
      container?.removeEventListener("animationend", onResize);
    };
  }, [
    inTauri,
    anyOverlayDrawerOpen,
    drawer,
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
        closeDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="app-container overlay-view" data-drawer-motion={leaving ? "leaving" : swapping ? "swap" : undefined}>
      <div
        className="hex-overlay-pillbar hex-hud-interactive hex-drag-handle"
        style={{
          left: pillDrag.pos.x,
          top: pillDrag.pos.y,
          // The shared drag hook keeps only 160px on screen. Keep the last button reachable too.
          transform: `translateX(min(0px, calc(100vw - ${pillDrag.pos.x}px - 100%)))`,
        }}
        ref={pillDrag.ref}
        role="group"
        aria-label={t("action.dragBarTip")}
        onPointerDown={pillDrag.onPointerDown}
        title={t("action.dragBarTip")}
      >
        <span className="hex-overlay-grip" aria-hidden="true" />
        <OverlayRecordButton inTauri={inTauri} divider />
        {drawers.map(({ id, label, Icon }) => {
          if (id === "builder" && !builderEnabled) return null;
          const open = drawer === id;
          return (
            <button
              key={id}
              ref={open ? activeTrigger : null}
              type="button"
              className="hex-overlay-pillbtn"
              title={open ? `${t(label)} · ${t("action.close")} (Esc)` : t(label)}
              aria-label={t(label)}
              aria-expanded={open}
              aria-keyshortcuts={open ? "Escape" : undefined}
              onClick={() => {
                setSwapping(!open && shownDrawer !== undefined);
                setDrawer(open ? null : id);
              }}
            >
              <Icon size={17} />
            </button>
          );
        })}
        <span className="hex-overlay-divider" aria-hidden="true" />
        <button
          type="button"
          className="hex-overlay-pillbtn"
          title={t("action.dashboard")}
          aria-label={t("action.dashboard")}
          onClick={onBackToDashboard}
        >
          <IconHome size={17} />
        </button>
      </div>

      <AugmentTierOverlay comp={pinnedComp} />
      {inTauri && pinnedComp && shopMarkers && <ShopMarkers comp={pinnedComp} assets={assets} />}
      <HudTips comp={pinnedComp} />
      {pinnedCompKey && loadState !== "loading" && (
        <PinnedComp
          key={pinnedCompKey}
          comp={pinnedComp}
          failed={loadState === "error"}
          hidden={anyOverlayDrawerOpen && drawer !== "guide"}
          expanded={drawer === "guide"}
          onExpand={() => setDrawer("guide")}
          onClose={closeDrawer}
          trigger={activeTrigger}
        />
      )}
      {shownDrawer === "comps" && <MetaCompsPanel overlayMode onClose={closeDrawer} />}
      {builderEnabled && shownDrawer === "builder" && (
        <TeamBuilderPanel overlayMode onClose={closeDrawer} />
      )}
      {shownDrawer === "items" && <MetaItemsPanel overlayMode onClose={closeDrawer} />}
      {shownDrawer === "lobby" && (
        <LobbyOverlayPanel platform={followedProfile?.platform} onClose={closeDrawer} />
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
      <OverlayHint root=".overlay-view" />
    </div>
  );
}
