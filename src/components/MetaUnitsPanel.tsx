import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useI18n } from "../i18n";
import { usePersistentState } from "../hooks/usePersistentState";
import { CHAMPION_COST_COLORS, META_TIER_COLORS } from "../styles/colorTokens";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { ChampionTile } from "./ChampionTile";
import { GameTooltip } from "./GameTooltip";
import { IconSelect } from "./IconSelect";
import { IconGrid } from "./icons";
import { MetaMessage, MetaPanelHeader } from "./meta-comps/MetaPanelHeader";
import { hexAssetUrl, loadDDragonAssets, useMetaGamePatch, type DDragonAssets } from "./meta-comps/metaCompsUtils";
import { MetaSampleFilter, useRankLabel } from "./meta-comps/MetaSampleFilter";
import { useMetaSample } from "./meta-comps/metaSample";
import {
  loadUnitBestItems,
  loadUnitStats,
  unitTier,
  type UnitStats,
  type UnitStatRow,
} from "./meta-comps/unitStats";

type SortKey = "avg" | "top4" | "win" | "play";
/** Shop costs 1–5; "unlock" covers units bought outside the shop odds (cost 6+, e.g. Smeech). */
type CostFilter = 1 | 2 | 3 | 4 | 5 | "unlock";
const COST_FILTERS: CostFilter[] = [1, 2, 3, 4, 5, "unlock"];
const RARE_PLAY_RATE = 0.005;


function avgColor(avg: number): string {
  if (avg <= 4.15) return "var(--status-ok)";
  if (avg <= 4.5) return "var(--status-warn)";
  return "var(--status-danger)";
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function formatGames(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function costColor(cost: number): string {
  return CHAMPION_COST_COLORS[Math.min(cost, 6)] ?? CHAMPION_COST_COLORS[1];
}

function costMatches(cost: number, filters: CostFilter[]): boolean {
  if (filters.length === 0) return true;
  return filters.some((f) => (f === "unlock" ? cost >= 6 : cost === f));
}

export function MetaUnitsPanel() {
  const { t, tx, locale } = useI18n();
  const gamePatch = useMetaGamePatch();
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const [stats, setStats] = useState<UnitStats | null>(null);
  const [bestItems, setBestItems] = useState<Record<string, string[]>>({});
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [refresh, setRefresh] = useState(0);

  const [search, setSearch] = useState("");
  const { sample } = useMetaSample();
  const { rank, days } = sample;
  const rankLabel = useRankLabel();
  // Remembered across restarts, like the shared rank/day sample.
  const [costs, setCosts] = usePersistentState<CostFilter[]>(
    "rankings.units.costs", [],
    (v) => Array.isArray(v) && v.every((c) => (COST_FILTERS as unknown[]).includes(c))
  );
  const [trait, setTrait] = usePersistentState("rankings.units.trait", "", (v) => typeof v === "string");
  const [sortBy, setSortBy] = usePersistentState<SortKey>("rankings.units.sort", "avg", (v) => (["avg", "top4", "win", "play"] as unknown[]).includes(v));
  const [hideRare, setHideRare] = usePersistentState("rankings.units.hideRare", true, (v) => typeof v === "boolean");

  useEffect(() => {
    let alive = true;
    setLoadState("loading");
    const force = refresh > 0;
    Promise.all([loadDDragonAssets(), loadUnitStats({ rank, days }, force)])
      .then(([a, s]) => {
        if (!alive) return;
        setAssets(a);
        setStats(s);
        setLoadState("ready");
      })
      .catch(() => {
        if (alive) setLoadState("error");
      });
    // Best items are decoration: the table renders without them.
    loadUnitBestItems(force)
      .then((m) => alive && setBestItems(m))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh, locale, rank, days]);

  const resetFilters = () => {
    setSearch("");
    setCosts([]);
    setTrait("");
    setHideRare(true);
    setSortBy("avg");
  };

  // Units the current set lookup knows (drops props such as Meep or the golden egg).
  const unitInfo = useMemo(() => {
    const out = new Map<string, { name: string; cost: number; traits: string[]; role: string; icon: string | null; search: string }>();
    if (!assets) return out;
    for (const [id, meta] of Object.entries(assets.championMeta)) {
      if (meta.cost <= 0) continue;
      const c = assets.champions[id];
      const name = c?.name ?? id;
      out.set(id, {
        name,
        cost: meta.cost,
        traits: meta.traits,
        role: meta.role,
        icon: c?.image?.full ? hexAssetUrl(assets.version, "tft-champion", c.image.full) : null,
        search: normalizeViSearch(`${name} ${id} ${meta.traits.join(" ")}`),
      });
    }
    return out;
  }, [assets]);

  const rows = useMemo(
    () => (stats?.rows ?? []).filter((r) => unitInfo.has(r.apiName)),
    [stats, unitInfo]
  );

  const traitOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of rows) for (const tr of unitInfo.get(r.apiName)?.traits ?? []) names.add(tr);
    return [...names].sort((a, b) => a.localeCompare(b, locale));
  }, [rows, unitInfo, locale]);

  // Lookup traits list champions by display name; DDragon keys icons by apiName.
  const traitIcons = useMemo(() => {
    const out = new Map<string, string>();
    if (!assets) return out;
    for (const tr of Object.values(assets.traits)) {
      if (tr?.name && tr.image?.full && !out.has(tr.name)) {
        out.set(tr.name, hexAssetUrl(assets.version, "tft-trait", tr.image.full));
      }
    }
    return out;
  }, [assets]);

  // A trait saved from an older set must not empty the table.
  const activeTrait = traitOptions.length && !traitOptions.includes(trait) ? "" : trait;

  const visible = useMemo(() => {
    const q = normalizeViSearch(search);
    const filtered = rows.filter((r) => {
      const info = unitInfo.get(r.apiName)!;
      if (!costMatches(info.cost, costs)) return false;
      if (activeTrait && !info.traits.includes(activeTrait)) return false;
      if (hideRare && r.playRate < RARE_PLAY_RATE) return false;
      if (q && !info.search.includes(q)) return false;
      return true;
    });
    const sorters: Record<SortKey, (a: UnitStatRow, b: UnitStatRow) => number> = {
      avg: (a, b) => a.avg - b.avg,
      top4: (a, b) => b.top4 - a.top4,
      win: (a, b) => b.win - a.win,
      play: (a, b) => b.playRate - a.playRate,
    };
    return filtered.sort(sorters[sortBy]);
  }, [rows, unitInfo, search, costs, activeTrait, hideRare, sortBy]);

  const toggleCost = (c: CostFilter) =>
    setCosts((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));

  const sortHeader = (key: SortKey, label: string) => (
    <th aria-sort={sortBy === key ? (key === "avg" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className={`hex-sort-th ${sortBy === key ? "active" : ""}`}
        title={t("units.sortBy", { col: label })}
        onClick={() => setSortBy(key)}
      >
        {label}
      </button>
    </th>
  );

  return (
    <section className="hex-meta-card">
      <MetaPanelHeader
        section="units"
        version={stats?.patch ?? gamePatch}
        search={search}
        onSearch={setSearch}
        onRefresh={() => setRefresh((n) => n + 1)}
        syncing={loadState === "loading" && refresh > 0}
        status={rows.length && loadState === "error" ? { error: true, text: t("units.loadFailed") } : undefined}
      />

      <div className="hex-comps-filter-bar">
        <div className="hex-filter-group" role="group" aria-label={t("units.costLabel")}>
          <button
            type="button"
            className={`hex-filter-pill ${costs.length === 0 ? "active" : ""}`}
            aria-pressed={costs.length === 0}
            title={t("comps.filterAll")}
            onClick={() => setCosts([])}
          >
            {t("comps.filterAll")}
          </button>
          {COST_FILTERS.map((c) => {
            const label = c === "unlock" ? t("units.costUnlock") : `${c}`;
            const title = c === "unlock" ? t("units.costUnlockHint") : t("units.costN", { n: c });
            return (
              <button
                key={c}
                type="button"
                className={`hex-filter-pill hex-cost-pill ${costs.includes(c) ? "active" : ""}`}
                style={{ "--pill-cost": costColor(c === "unlock" ? 6 : c) } as CSSProperties}
                aria-pressed={costs.includes(c)}
                title={title}
                onClick={() => toggleCost(c)}
              >
                {c !== "unlock" && <span className="hex-cost-dot" aria-hidden="true" />}
                {label}
              </button>
            );
          })}
        </div>
        <IconSelect
          value={activeTrait}
          onChange={setTrait}
          ariaLabel={t("units.traitLabel")}
          options={[
            { value: "", label: t("units.traitAll"), icon: <IconGrid size={14} /> },
            ...traitOptions.map((tr) => ({
              value: tr,
              label: tr,
              icon: traitIcons.get(tr) ? <img src={traitIcons.get(tr)!} alt="" className="hex-trait-option-icon" /> : null,
            })),
          ]}
        />
        <MetaSampleFilter section="units" />
        <button
          type="button"
          className={`hex-filter-pill ${hideRare ? "active" : ""}`}
          title={t("units.hideRare")}
          aria-pressed={hideRare}
          onClick={() => setHideRare((v) => !v)}
        >
          {t("units.hideRare")}
        </button>
      </div>

      {stats && stats.totalBoards > 0 && (
        <p className="hex-units-sample">
          {t("units.sample", { games: formatGames(Math.round(stats.totalBoards / 8)), rank: rankLabel(rank), days })}
        </p>
      )}

      {rows.length === 0 || visible.length === 0 ? (
        <MetaMessage
          state={rows.length ? "ready" : loadState}
          error={t("units.loadFailed")}
          empty={rows.length ? t("units.noMatches") : tx(
            "Chưa có thống kê tướng. Bấm Làm mới để thử lại.",
            "Champion stats are unavailable. Refresh to try again."
          )}
          onReset={rows.length ? resetFilters : undefined}
        />
      ) : (
        <div className="hex-items-table-wrap hex-units-table-wrap">
          <table className="hex-items-table">
            <thead>
              <tr>
                <th>{t("units.colUnit")}</th>
                <th>{t("items.colTier")}</th>
                {sortHeader("avg", t("items.colAvg"))}
                {sortHeader("top4", "Top 4")}
                {sortHeader("win", "Top 1")}
                {sortHeader("play", t("traits.colPlay"))}
                <th>{t("units.colItems")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const info = unitInfo.get(r.apiName)!;
                const tier = unitTier(r.avg);
                const tierColor = META_TIER_COLORS[tier] ?? "var(--meta-d)";
                const items = (bestItems[r.apiName] ?? []).filter((id) => assets?.items[id]).slice(0, 5);
                return (
                  <tr key={r.apiName}>
                    <td>
                      <div className="hex-item-cell">
                        <ChampionTile
                          name={info.name}
                          apiName={r.apiName}
                          cost={info.cost}
                          imageUrl={info.icon}
                          subtitle={info.role || undefined}
                          tags={info.traits}
                        />
                        <div className="hex-item-description">
                          <span className="hex-item-name" title={info.name}>
                            {info.name}
                            <span className="hex-units-cost" style={{ color: costColor(info.cost) }}>
                              {info.cost}g
                            </span>
                          </span>
                          {info.traits.length > 0 && (
                            <span className="hex-units-traits" title={info.traits.join(" · ")}>
                              {info.traits.join(" · ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className="hex-item-tier-badge" style={{ background: tierColor }}>{tier}</span>
                    </td>
                    <td data-label={t("items.colAvg")} className="hex-num-cell" style={{ color: avgColor(r.avg) }}>
                      {r.avg.toFixed(2)}
                    </td>
                    <td data-label="Top 4" className="hex-num-cell">{pct(r.top4)}</td>
                    <td data-label="Top 1" className="hex-num-cell">{pct(r.win)}</td>
                    <td
                      data-label={t("traits.colPlay")}
                      className="hex-num-cell hex-muted-cell"
                      title={t("units.boards", { n: r.games.toLocaleString(locale) })}
                    >
                      {pct(r.playRate)}
                    </td>
                    <td>
                      <div className="hex-pop-units" aria-label={t("units.colItems")}>
                        {items.length === 0 ? (
                          <span className="hex-muted-cell">—</span>
                        ) : (
                          items.map((id) => {
                            const it = assets!.items[id];
                            const url = it.image?.full ? hexAssetUrl(assets!.version, "tft-item", it.image.full) : null;
                            return (
                              <GameTooltip
                                key={id}
                                data={{ title: it.name, icon: url, description: assets!.itemDescs[id] }}
                              >
                                {url ? (
                                  <img src={url} alt={it.name} className="hex-units-item" loading="lazy" />
                                ) : (
                                  <span className="hex-item-icon-placeholder" />
                                )}
                              </GameTooltip>
                            );
                          })
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
