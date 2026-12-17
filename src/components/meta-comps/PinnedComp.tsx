import { useState, type Ref } from "react";
import { useDraggable } from "../../hooks/useDraggable";
import { usePreference } from "../../hooks/usePreference";
import { useShopMatches } from "../../hooks/useShopMatches";
import { useStageContext } from "../../hooks/useStageContext";
import { useI18n } from "../../i18n";
import { handleTabKeyDown } from "../app/handleTabKeyDown";
import { previewHudTips, STAGE_TIPS_KEY, STREAK_TIPS_KEY } from "../app/HudTips";
import { GameTooltip } from "../GameTooltip";
import { IconChevronDown, IconClose, IconGrid, IconPin, IconStar } from "../icons";
import { CompAugments } from "./CompAugments";
import { PositioningBoard, useCompDetails } from "./MetaCompDetail";
import { CompLineup } from "./MetaCompRow";
import { compKey, setPinnedComp } from "./compPin";
import { compItems, guideBoards, nextMilestone } from "./guideUtils";
import { ItemRecipe } from "./ItemRecipe";
import { cleanToken, compName, hexAssetUrl, useDDragonAssets, type DDragonAssets, type MetaComp } from "./metaCompsUtils";

interface PinnedProps {
  comp?: MetaComp;
  failed: boolean;
  hidden: boolean;
  expanded: boolean;
  onExpand: () => void;
  onClose: () => void;
  trigger: Ref<HTMLButtonElement>;
}

export function PinnedComp({ comp, failed, hidden, expanded, onExpand, onClose, trigger }: PinnedProps) {
  const { t } = useI18n();
  const assets = useDDragonAssets();
  const drag = useDraggable(true, { x: 14, y: 58 });
  const [collapsed, setCollapsed] = useState(false);
  const title = comp ? compName(comp, assets) : t("comps.pinned");
  const unpin = comp ? t("comps.unpin", { name: title }) : t("comps.clearPin");
  const guide = t(expanded ? "guide.close" : "guide.open");
  const collapse = t(collapsed ? "guide.show" : "guide.hide");

  return (
    <aside
      hidden={hidden}
      className="hex-pinned-comp"
      ref={drag.ref}
      aria-label={t("comps.pinned")}
      style={{
        left: drag.pos.x,
        top: drag.pos.y,
        transform: `translate(min(0px, calc(100vw - ${drag.pos.x}px - 100%)), min(0px, calc(100vh - ${drag.pos.y}px - 100%)))`,
      }}
    >
      <header className="hex-hud-interactive hex-drag-handle" onPointerDown={drag.onPointerDown}>
        <IconPin />
        <strong title={title}>{title}</strong>
        {comp && (
          <button type="button" ref={expanded ? trigger : null} className="hex-guide-trigger"
            aria-label={guide} title={guide} aria-expanded={expanded}
            onClick={() => {
              setCollapsed(false);
              if (expanded) onClose();
              else onExpand();
            }}>
            <IconGrid />{t("guide.title")}
          </button>
        )}
        <button type="button" title={collapse} aria-label={collapse} aria-expanded={!collapsed}
          onClick={() => { if (expanded) onClose(); setCollapsed(!collapsed); }}>
          <IconChevronDown />
        </button>
        <button type="button" title={unpin} aria-label={unpin}
          onClick={() => { if (expanded) onClose(); setPinnedComp(null); }}>
          <IconClose />
        </button>
      </header>
      {!collapsed && (comp ? (
        <PinnedLineup comp={comp} assets={assets} expanded={expanded} />
      ) : (
        <p>{failed ? t("meta.loadFailed") : t("comps.unavailable")}</p>
      ))}
    </aside>
  );
}

interface Plan {
  notes: string;
  stars: string[];
}

function loadPlan(key: string): Plan {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof data?.notes === "string" && Array.isArray(data.stars) &&
        data.stars.every((unit: unknown) => typeof unit === "string")) {
      return { notes: data.notes, stars: data.stars };
    }
  } catch { /* A corrupt entry should not prevent the overlay from opening. */ }
  return { notes: "", stars: [] };
}

export const SHOP_MARKERS_KEY = "hexforge_shop_markers";

const tabs = ["levels", "positioning", "items", "notes"] as const;

function PinnedLineup({ comp, assets, expanded }: {
  comp: MetaComp;
  assets: DDragonAssets | null;
  expanded: boolean;
}) {
  const { t } = useI18n();
  const live = useStageContext();
  const shop = useShopMatches(comp.units, assets).ids;
  const { details, state, retry } = useCompDetails(comp.cluster_id);
  const [tab, setTab] = useState<typeof tabs[number]>("levels");
  const key = "hexforge_plan:" + compKey(comp);
  const [plan, setPlan] = useState(() => loadPlan(key));
  const [saveFailed, setSaveFailed] = useState(false);
  const [tips, toggleTips] = usePreference(STAGE_TIPS_KEY);
  const [markers, toggleMarkers] = usePreference(SHOP_MARKERS_KEY);
  const [streakTips, toggleStreakTips] = usePreference(STREAK_TIPS_KEY);
  const [selection, setSelection] = useState<number | null>(null);
  const unitItems = compItems(comp);
  const step = nextMilestone(details?.levels ?? [], live);
  const levelLabel = (n: number) => t("comps.detail.lvlShort", { n });
  const timingText = step && t("guide.timing", { level: step.level, stage: step.stage + "-" + step.round });
  const boards = guideBoards(details);
  const levels = Object.keys(boards).map(Number).filter((n) => boards[n].length > 0).sort((a, b) => a - b);
  const level = selection ?? live?.level ?? step?.level ?? levels[0];
  const board = boards[level]?.[0];

  function save(next: Plan) {
    setPlan(next);
    try {
      if (!next.notes && !next.stars.length) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  }

  return (
    <>
      {/* Only the expanded guide captures clicks. The passive lineup remains click-through. */}
      <CompLineup comp={comp} assets={assets} unitItems={unitItems} stars={plan.stars} shop={markers ? shop : undefined} />
      {tips && live && step && (
        <div className="hex-stage-tip" role="status">
          <strong>{live.stage}</strong>
          <span title={timingText}>{timingText}</span>
        </div>
      )}
      {expanded && (
        <div className="hex-pin-guide hex-hud-interactive">
          <div role="tablist" aria-label={t("guide.title")} className="hex-guide-tabs">
            {tabs.map((id) => {
              const label = t("guide." + id);
              return <button type="button" role="tab" key={id} title={label}
                tabIndex={tab === id ? 0 : -1} aria-selected={tab === id}
                onKeyDown={handleTabKeyDown} onClick={() => setTab(id)}>{label}</button>;
            })}
          </div>
          <div className="hex-guide-body" role="tabpanel" key={tab}>
            {tab === "notes" ? (
              <>
                <strong>{t("guide.targets")}</strong>
                <div className="hex-guide-stars">
                  {comp.units.map((unit) => {
                    const name = assets?.champions[unit]?.name ?? cleanToken(unit);
                    const marked = plan.stars.includes(unit);
                    return <button type="button" key={unit} title={name} aria-pressed={marked}
                      onClick={() => save({ ...plan, stars: marked ? plan.stars.filter((x) => x !== unit) : [...plan.stars, unit] })}>
                      <IconStar /><span>{name}</span>
                    </button>;
                  })}
                </div>
                <textarea aria-label={t("guide.notes")} placeholder={t("guide.placeholder")}
                  rows={3} maxLength={800} value={plan.notes} onChange={(e) => save({ ...plan, notes: e.target.value })} />
                <small role="status">{t(saveFailed ? "guide.unsaved" : "guide.saved")}</small>
              </>
            ) : tab === "items" ? (
              <Builds comp={comp} assets={assets} unitItems={unitItems} />
            ) : state === "loading" ? (
              <p role="status">{t("comps.detail.loading")}</p>
            ) : !details || state === "error" ? (
              <button type="button" onClick={retry}>{t("comps.detail.retry")}</button>
            ) : tab === "positioning" ? (
              <>
                <PositioningBoard units={comp.units} details={details} assets={assets} unitItems={unitItems} hexW={40} />
                <small>{t("comps.detail.positioningHint")}</small>
              </>
            ) : (
              <>
                <div className="hex-guide-caption">
                  <strong>{live ? live.stage + (live.level ? " · " + levelLabel(live.level) : "") : t("guide.schedule")}</strong>
                  <label><input type="checkbox" checked={tips} onChange={toggleTips} />{t("guide.tips")}</label>
                  <label><input type="checkbox" checked={markers} onChange={toggleMarkers} />{t("guide.shop")}</label>
                  <label><input type="checkbox" checked={streakTips} onChange={toggleStreakTips} />{t("guide.streakTips")}</label>
                  <button type="button" onClick={previewHudTips}>{t("guide.previewTips")}</button>
                </div>
                <div className="hex-guide-levels">
                  {levels.map((n) => {
                    const timing = details.levels.find((entry) => entry.level === n);
                    return <button key={n} type="button" aria-pressed={n === level} title={levelLabel(n)}
                      onClick={() => setSelection(selection === n ? null : n)}>
                      <b>{levelLabel(n)}</b>
                      <span>{timing?.stage && timing.round ? timing.stage + "-" + timing.round : "–"}</span>
                    </button>;
                  })}
                </div>
                <div className="hex-guide-caption">
                  <strong>{board ? t("guide.board", { level }) : t("comps.detail.noBoards")}</strong>
                  {selection !== null && <button type="button" onClick={() => setSelection(null)}>{t("guide.auto")}</button>}
                </div>
                {board && <CompLineup comp={{ ...comp, units: board.units }} assets={assets} unitItems={unitItems} stars={plan.stars} />}
                <CompAugments comp={comp} assets={assets} compact />
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Builds({ comp, assets, unitItems }: {
  comp: MetaComp;
  assets: DDragonAssets | null;
  unitItems: Map<string, string[]>;
}) {
  const { t } = useI18n();
  const holders = comp.units.filter((unit) => unitItems.get(unit)?.length);
  if (!holders.length) return <p>{t("guide.noItems")}</p>;
  return holders.map((unit) => (
    <div className="hex-guide-build" key={unit}>
      <strong title={assets?.champions[unit]?.name ?? cleanToken(unit)}>{assets?.champions[unit]?.name ?? cleanToken(unit)}</strong>
      {unitItems.get(unit)?.map((id, index) => {
        const item = assets?.items[id];
        const name = item?.name ?? cleanToken(id);
        return (
          <div key={index}>
            {assets && item?.image?.full && (
              <GameTooltip data={{
                title: name,
                icon: hexAssetUrl(assets.version, "tft-item", item.image.full),
                description: assets.itemDescs[id],
              }}>
                <img alt={name} src={hexAssetUrl(assets.version, "tft-item", item.image.full)} />
              </GameTooltip>
            )}
            <span title={name}>{name}</span>
            {assets && <ItemRecipe item={id} assets={assets} />}
          </div>
        );
      })}
    </div>
  ));
}
