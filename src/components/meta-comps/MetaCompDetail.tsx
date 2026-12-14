import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "../../i18n";
import { CHAMPION_COST_COLORS } from "../../styles/colorTokens";
import { handleTabKeyDown } from "../app/handleTabKeyDown";
import { ChampionTile } from "../ChampionTile";
import { GameTooltip } from "../GameTooltip";
import { CompAugments } from "./CompAugments";
import {
  assignBoardPositions,
  cellToRowCol,
  fetchCompDetails,
  type CompBoardOption,
  type CompDetails,
} from "./compDetails";
import { cleanToken, hexAssetUrl, type DDragonAssets, type MetaComp } from "./metaCompsUtils";

interface MetaCompDetailProps {
  comp: MetaComp;
  assets: DDragonAssets | null;
  /** unit apiName -> recommended item apiNames (from the comp's best builds). */
  unitItems: Map<string, string[]>;
  /** In-game overlay: smaller board, fewer sections, level boards collapsed. */
  overlay?: boolean;
}

type Tab = "early" | number;

const HEX_W_FULL = 44;
const HEX_W_OVERLAY = 40;
/** Gap between hexes so neighbours' borders and item icons don't run into each other. */
const HEX_GAP = 4;

function champVisual(assets: DDragonAssets | null, apiName: string) {
  const c = assets?.champions[apiName];
  const cost = c?.tier ?? assets?.championMeta[apiName]?.cost ?? 1;
  return {
    name: c?.name ?? cleanToken(apiName),
    cost,
    color: CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1],
    img: assets && c?.image?.full ? hexAssetUrl(assets.version, "tft-champion", c.image.full) : null,
  };
}

function itemVisual(assets: DDragonAssets | null, apiName: string) {
  const it = assets?.items[apiName];
  return {
    name: it?.name ?? cleanToken(apiName),
    icon: assets && it?.image?.full ? hexAssetUrl(assets.version, "tft-item", it.image.full) : null,
    desc: assets?.itemDescs[apiName],
  };
}

function sortByCost(units: string[], assets: DDragonAssets | null): string[] {
  return [...units].sort(
    (a, b) => (assets?.champions[a]?.tier ?? 1) - (assets?.champions[b]?.tier ?? 1)
  );
}

function BoardRow({
  label,
  board,
  assets,
  mode,
}: {
  label: string;
  board: CompBoardOption;
  assets: DDragonAssets | null;
  mode: "early" | "late";
}) {
  const { t, locale } = useI18n();
  return (
    <div className="hex-cd-board-row">
      <span className="hex-cd-board-lvl">{label}</span>
      <div className="hex-cd-board-units">
        {sortByCost(board.units, assets).map((u) => {
          const v = champVisual(assets, u);
          return (
            <ChampionTile
              key={u}
              name={v.name}
              apiName={u}
              cost={v.cost}
              imageUrl={v.img}
              tags={assets?.championMeta[u]?.traits}
              showName
              size="sm"
            />
          );
        })}
      </div>
      <div className="hex-cd-board-stat">
        {mode === "early" && typeof board.win === "number" ? (
          <>
            <strong>{(board.win * 100).toFixed(1)}%</strong>
            <span>{t("comps.detail.roundWin")}</span>
          </>
        ) : typeof board.avg === "number" ? (
          <>
            <strong>{board.avg.toFixed(2)}</strong>
            <span>{t("comps.detail.avgPlace")}</span>
          </>
        ) : null}
        <span className="hex-cd-board-games">
          {t("comps.detail.games").replace("{n}", board.count.toLocaleString(locale))}
        </span>
      </div>
    </div>
  );
}

export function PositioningBoard({
  units,
  details,
  assets,
  unitItems,
  hexW = HEX_W_FULL,
}: {
  units: string[];
  details: CompDetails;
  assets: DDragonAssets | null;
  unitItems: Map<string, string[]>;
  hexW?: number;
}) {
  const HEX_W = hexW;
  const HEX_H = Math.round(HEX_W * 1.1547);
  const PITCH_X = HEX_W + HEX_GAP;
  const PITCH_Y = Math.round(HEX_H * 0.75) + Math.round(HEX_GAP * 0.87);
  const placement = useMemo(
    () => assignBoardPositions(units, details.unitCells),
    [units, details.unitCells]
  );

  const width = PITCH_X * 7.5;
  const height = HEX_H + PITCH_Y * 3 + 8;
  const hexes = [];
  for (let cell = 1; cell <= 28; cell++) {
    const { row, col } = cellToRowCol(cell);
    const left = `${(col + (row % 2) / 2) * PITCH_X / width * 100}%`;
    const top = `${row * PITCH_Y / height * 100}%`;
    const unit = placement.get(cell);
    if (!unit) {
      hexes.push(
        <div key={cell} className="hex-cd-hex hex-cd-hex-empty" style={{ left, top }} />
      );
      continue;
    }
    const v = champVisual(assets, unit);
    const items = (unitItems.get(unit) ?? []).map((id) => itemVisual(assets, id));
    hexes.push(
      <div key={cell} className="hex-cd-hex-slot" style={{ left, top }}>
        <GameTooltip
          data={{
            title: v.name,
            subtitle: assets?.championMeta[unit]?.role || undefined,
            badge: `${v.cost}g`,
            badgeColor: v.color,
            icon: v.img,
            tags: assets?.championMeta[unit]?.traits,
            items: items.length > 0 ? items.map((i) => ({ name: i.name, icon: i.icon })) : undefined,
            ability: assets?.abilities[unit],
          }}
        >
          <div className="hex-cd-hex hex-cd-hex-unit" style={{ background: v.color }}>
            <div className="hex-cd-hex-inner">
              {v.img ? (
                <img src={v.img} alt={v.name} loading="lazy" />
              ) : (
                <span>{v.name.slice(0, 2)}</span>
              )}
            </div>
          </div>
        </GameTooltip>
        {items.length > 0 && (
          <div className="hex-cd-hex-items">
            {items.slice(0, 3).map((it, i) =>
              it.icon ? (
                <GameTooltip key={i} data={{ title: it.name, icon: it.icon, description: it.desc }}>
                  <img src={it.icon} alt={it.name} />
                </GameTooltip>
              ) : null
            )}
          </div>
        )}
        <span className="hex-cd-hex-name">{v.name}</span>
      </div>
    );
  }

  return (
    <div
      className="hex-cd-hexboard"
      style={
        {
          width,
          maxWidth: "100%",
          aspectRatio: `${width} / ${height}`,
          "--hex-w": `${HEX_W / width * 100}%`,
          "--hex-h": `${HEX_H / height * 100}%`,
        } as CSSProperties
      }
    >
      {hexes}
    </div>
  );
}

export function useCompDetails(compId: string) {
  const [details, setDetails] = useState<CompDetails | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState("loading");
    fetchCompDetails(compId)
      .then((d) => {
        if (!alive) return;
        setDetails(d);
        setState("ready");
      })
      .catch(() => {
        if (alive) setState("error");
      });
    return () => {
      alive = false;
    };
  }, [compId, attempt]);

  return { details, state, retry: () => setAttempt((n) => n + 1) };
}

export function MetaCompDetail({ comp, assets, unitItems, overlay = false }: MetaCompDetailProps) {
  const { t } = useI18n();
  const { details, state, retry } = useCompDetails(comp.cluster_id);
  const [selection, setSelection] = useState<Tab>("early");
  const [showBoards, setShowBoards] = useState(!overlay);

  if (state === "loading") {
    return <div className="hex-cd hex-cd-status" role="status">{t("comps.detail.loading")}</div>;
  }
  if (state === "error" || !details) {
    return (
      <div className="hex-cd hex-cd-status" role="alert">
        {t("comps.detail.failed")}{" "}
        <button type="button" className="hex-filter-pill" onClick={retry}>
          {t("comps.detail.retry")}
        </button>
      </div>
    );
  }

  const lateLevels = Object.keys(details.options)
    .map(Number)
    .filter((l) => details.options[l]?.length && (details.finalLevels[l] ?? 1) >= 0.005)
    .sort((a, b) => a - b);
  const earlyLevels = Object.keys(details.early)
    .map(Number)
    .filter((l) => details.early[l]?.length)
    .sort((a, b) => a - b);

  const tab = selection === "early" && !earlyLevels.length ? lateLevels[0] : selection;
  const lvlLabel = (n: number) => t("comps.detail.lvlShort").replace("{n}", String(n));

  const itemPriority = details.items
    .filter((it) => {
      const a = assets?.items[it.item];
      return a?.image?.full && !/Emblem|Component|Artifact|Radiant/i.test(it.item);
    })
    .slice(0, overlay ? 6 : 8);

  const boardsSection = tab === undefined ? (
    <div className="hex-cd-status">{t("comps.detail.noBoards")}</div>
  ) : (
    <>
        <div className="hex-cd-tabs" role="tablist" aria-label={t("comps.detail.boardsToggle")}>
          {earlyLevels.length > 0 && (
            <button
              type="button"
              role="tab"
              tabIndex={tab === "early" ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              aria-selected={tab === "early"}
              className={`hex-cd-tab ${tab === "early" ? "active" : ""}`}
              onClick={() => setSelection("early")}
            >
              <span title={t("comps.detail.early")}>{t("comps.detail.early")}</span>
            </button>
          )}
          {lateLevels.map((l) => (
            <button
              key={l}
              type="button"
              role="tab"
              tabIndex={tab === l ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              aria-selected={tab === l}
              className={`hex-cd-tab ${tab === l ? "active" : ""}`}
              onClick={() => setSelection(l)}
            >
              <span title={lvlLabel(l)}>{lvlLabel(l)}</span>
              {details.finalLevels[l] !== undefined && (
                <small>{(details.finalLevels[l] * 100).toFixed(1)}%</small>
              )}
            </button>
          ))}
        </div>

        <div className="hex-cd-boards" role="tabpanel">
          {tab === "early" ? (
            earlyLevels.map((l) => (
              <BoardRow
                key={l}
                label={lvlLabel(l)}
                board={details.early[l][0]}
                assets={assets}
                mode="early"
              />
            ))
          ) : (details.options[tab] ?? []).length > 0 ? (
            details.options[tab].slice(0, 3).map((b, i) => (
              <BoardRow key={i} label={`#${i + 1}`} board={b} assets={assets} mode="late" />
            ))
          ) : (
            <div className="hex-cd-status">{t("comps.detail.noBoards")}</div>
          )}
        </div>
    </>
  );

  const positioningSection = (
    <>
      <div className="hex-cd-section-title">{t("comps.detail.positioning")}</div>
      <PositioningBoard
        units={comp.units}
        details={details}
        assets={assets}
        unitItems={unitItems}
        hexW={overlay ? HEX_W_OVERLAY : HEX_W_FULL}
      />
      {!overlay && <div className="hex-cd-hint">{t("comps.detail.positioningHint")}</div>}
    </>
  );

  const levelling = t("comps.detail.levelling", { style: comp.levelling });
  const guideSection = (
    <>
        {details.levels.length > 0 && (
          <>
            <div className="hex-cd-section-title" title={levelling}>
              {levelling}
            </div>
            <div className="hex-cd-levels">
              {details.levels.map((lv) => (
                <div key={lv.level} className="hex-cd-level">
                  <span className="hex-cd-level-lvl">{lvlLabel(lv.level)}</span>
                  <span className="hex-cd-level-stage">
                    {lv.stage && lv.round ? `${lv.stage}-${lv.round}` : "–"}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}

        {itemPriority.length > 0 && (
          <>
            <div className="hex-cd-section-title">{t("comps.detail.itemPriority")}</div>
            <div className="hex-cd-items">
              {itemPriority.map((it, i) => {
                const v = itemVisual(assets, it.item);
                return (
                  <span key={it.item} className="hex-cd-item">
                    {i > 0 && <span className="hex-cd-item-sep" aria-hidden="true">›</span>}
                    <GameTooltip data={{ title: v.name, icon: v.icon, description: v.desc }}>
                      {v.icon ? <img src={v.icon} alt={v.name} /> : <span>{v.name}</span>}
                    </GameTooltip>
                  </span>
                );
              })}
            </div>
          </>
        )}
    </>
  );

  if (overlay) {
    return (
      <div className="hex-cd hex-cd-overlay">
        <div className="hex-cd-right">{positioningSection}</div>
        <div className="hex-cd-left">
          {guideSection}
          <CompAugments comp={comp} assets={assets} compact />
        </div>
        <div className="hex-cd-overlay-boards">
          <button
            type="button"
            className="hex-cd-boards-toggle"
            aria-expanded={showBoards}
            onClick={() => setShowBoards((v) => !v)}
          >
            {showBoards ? "▾" : "▸"} {t("comps.detail.boardsToggle")}
          </button>
          {showBoards && boardsSection}
        </div>
      </div>
    );
  }

  return (
    <div className="hex-cd">
      <div className="hex-cd-left">
        {boardsSection}
        <CompAugments comp={comp} assets={assets} />
      </div>
      <div className="hex-cd-right">
        {positioningSection}
        {guideSection}
      </div>
    </div>
  );
}
