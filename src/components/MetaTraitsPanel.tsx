import { Fragment, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n";
import { CHAMPION_COST_COLORS } from "../styles/colorTokens";
import { normalizeViSearch } from "../utils/vietnameseSearch";
import { StatText } from "./StatText";
import { GameTooltip } from "./GameTooltip";
import { IconChevronDown, IconLevelUp, IconRankings, IconStar, IconUsers } from "./icons";
import { IconSelect } from "./IconSelect";
import { MetaMessage, MetaPanelHeader } from "./meta-comps/MetaPanelHeader";
import { TraitChip, traitTooltipData } from "./TraitChip";
import { hexAssetUrl, loadDDragonAssets, useMetaGamePatch, type DDragonAssets } from "./meta-comps/metaCompsUtils";
import { MetaSampleFilter } from "./meta-comps/MetaSampleFilter";
import { useMetaSample, type MetaSample } from "./meta-comps/metaSample";
import { statApiUrl } from "./meta-comps/unitStats";
import { usePersistentState } from "../hooks/usePersistentState";

interface TraitTierRow {
  key: string;
  traitId: string;
  tierIdx: number;
  minUnits: number;
  style: number;
  games: number;
  avg: number;
  top4: number;
  win: number;
  playRate: number;
}

type TypeFilter = "all" | "origin" | "class" | "unique";
type SortKey = "avg" | "top4" | "win" | "play";

function avgColor(avg: number): string {
  if (avg <= 4.15) return "var(--status-ok)";
  if (avg <= 4.5) return "var(--status-warn)";
  return "var(--status-danger)";
}

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

interface RawTraitStats {
  results?: Array<{ trait?: string; places?: number[] }>;
  games?: Array<{ count?: number }>;
}

const statsCache = new Map<string, Promise<RawTraitStats>>();

/** Trait stats for the shared rank/day sample, cached per sample. */
function loadTraitStats(sample: MetaSample, force = false): Promise<RawTraitStats> {
  const url = statApiUrl("traits", sample);
  const hit = statsCache.get(url);
  if (hit && !force) return hit;
  const req = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<RawTraitStats>;
    })
    .catch((e) => {
      statsCache.delete(url);
      throw e;
    });
  statsCache.set(url, req);
  return req;
}

export function MetaTraitsPanel() {
  const { t, tx, locale } = useI18n();
  const [assets, setAssets] = useState<DDragonAssets | null>(null);
  const gamePatch = useMetaGamePatch();
  const [stats, setStats] = useState<RawTraitStats | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = usePersistentState<TypeFilter>(
    "rankings.traits.type", "all", (v) => (["all", "origin", "class", "unique"] as unknown[]).includes(v)
  );
  const [sortBy, setSortBy] = usePersistentState<SortKey>("rankings.traits.sort", "avg", (v) => (["avg", "top4", "win", "play"] as unknown[]).includes(v));
  const [minPlay, setMinPlay] = usePersistentState("rankings.traits.hideRare", true, (v) => typeof v === "boolean");
  const [expanded, setExpanded] = useState<string | null>(null);

  const [refresh, setRefresh] = useState(0);
  const { sample } = useMetaSample();

  useEffect(() => {
    let alive = true;
    setLoadState("loading");
    Promise.all([loadDDragonAssets(), loadTraitStats(sample, refresh > 0)])
      .then(([data, stats]) => {
        if (!alive) return;
        setAssets(data);
        setStats(stats);
        setLoadState("ready");
      })
      .catch(() => {
        if (alive) setLoadState("error");
      });
    return () => {
      alive = false;
    };
  }, [refresh, locale, sample]);

  const resetFilters = () => {
    setSearch("");
    setTypeFilter("all");
    setMinPlay(true);
    setSortBy("avg");
  };

  const rows = useMemo<TraitTierRow[]>(() => {
    if (!stats || !assets) return [];
    const totalGames = (stats.games ?? []).reduce((s, g) => s + (Number(g.count) || 0), 0);
    const out: TraitTierRow[] = [];
    for (const r of stats.results ?? []) {
      const raw = String(r.trait ?? "");
      const cut = raw.lastIndexOf("_");
      if (cut <= 0) continue;
      const traitId = raw.slice(0, cut);
      const tierNo = Number(raw.slice(cut + 1));
      const meta = assets.traitMeta[traitId];
      if (!meta || !Number.isFinite(tierNo) || tierNo < 1) continue;
      const eff = meta.effects[tierNo - 1];
      if (!eff) continue;
      const places = Array.isArray(r.places) ? r.places : [];
      let games = 0;
      let sum = 0;
      for (let i = 0; i < 8; i++) {
        const c = Number(places[i]) || 0;
        games += c;
        sum += c * (i + 1);
      }
      if (games === 0) continue;
      out.push({
        key: raw,
        traitId,
        tierIdx: tierNo - 1,
        minUnits: eff.minUnits,
        style: eff.style,
        games,
        avg: sum / games,
        top4: ((places[0] || 0) + (places[1] || 0) + (places[2] || 0) + (places[3] || 0)) / games,
        win: (places[0] || 0) / games,
        playRate: totalGames > 0 ? games / totalGames : 0,
      });
    }
    return out;
  }, [stats, assets]);

  // Per-trait display data, built once per asset load rather than per row render / keystroke.
  const traitInfo = useMemo(() => {
    const out = new Map<string, { name: string; icon: string | null; units: string[]; search: string }>();
    if (!assets) return out;
    for (const [id, meta] of Object.entries(assets.traitMeta)) {
      const name = assets.traits[id]?.name ?? meta.name ?? id;
      const units = Array.from(new Set(meta.units ?? []));
      const img = assets.traits[id]?.image?.full;
      out.set(id, {
        name,
        icon: img ? hexAssetUrl(assets.version, "tft-trait", img) : null,
        units,
        search: normalizeViSearch(
          `${name} ${meta.name} ${id} ${units.map((u) => assets.champions[u]?.name ?? u).join(" ")}`
        ),
      });
    }
    return out;
  }, [assets]);

  const visible = useMemo(() => {
    if (!assets) return [];
    const q = normalizeViSearch(search);
    const filtered = rows.filter((r) => {
      const type = assets.traitMeta[r.traitId]?.type ?? "";
      if (typeFilter === "unique" && type !== "unique") return false;
      if (typeFilter === "origin" && (type === "class" || type === "unique")) return false;
      if (typeFilter === "class" && type !== "class") return false;
      if (minPlay && r.playRate < 0.002) return false;
      if (q && !(traitInfo.get(r.traitId)?.search ?? "").includes(q)) return false;
      return true;
    });
    const sorters: Record<SortKey, (a: TraitTierRow, b: TraitTierRow) => number> = {
      avg: (a, b) => a.avg - b.avg,
      top4: (a, b) => b.top4 - a.top4,
      win: (a, b) => b.win - a.win,
      play: (a, b) => b.playRate - a.playRate,
    };
    return filtered.sort(sorters[sortBy]);
  }, [rows, assets, traitInfo, search, typeFilter, sortBy, minPlay]);

  return (
    <section className="hex-meta-card">
      <MetaPanelHeader
        section="traits"
        version={gamePatch}
        search={search}
        onSearch={setSearch}
        onRefresh={() => setRefresh((n) => n + 1)}
        syncing={loadState === "loading" && refresh > 0}
        status={rows.length && loadState === "error" ? { error: true, text: t("traits.loadFailed") } : undefined}
      />

      <div className="hex-comps-filter-bar">
        <div className="hex-filter-group" role="group" aria-label={t("traits.typeLabel")}>
          {(
            [
              ["all", t("comps.filterAll")],
              ["origin", t("traits.typeOrigin")],
              ["class", t("traits.typeClass")],
              ["unique", t("traits.typeUnique")],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`hex-filter-pill ${typeFilter === v ? "active" : ""}`}
              title={label}
              aria-pressed={typeFilter === v}
              onClick={() => setTypeFilter(v)}
            >
              {label}
            </button>
          ))}
        </div>
        <IconSelect
          value={sortBy}
          onChange={setSortBy}
          ariaLabel={tx("Sắp xếp tộc hệ", "Sort traits")}
          options={[
            { value: "avg", label: t("traits.sortAvg"), icon: <IconRankings size={14} /> },
            { value: "top4", label: t("traits.sortTop4"), icon: <IconLevelUp size={14} /> },
            { value: "win", label: t("traits.sortWin"), icon: <IconStar size={14} /> },
            { value: "play", label: t("traits.sortPlay"), icon: <IconUsers size={14} /> },
          ]}
        />
        <MetaSampleFilter section="traits" />
        <button
          type="button"
          className={`hex-filter-pill ${minPlay ? "active" : ""}`}
          title={t("traits.hideRare")}
          aria-pressed={minPlay}
          onClick={() => setMinPlay((v) => !v)}
        >
          {t("traits.hideRare")}
        </button>
      </div>

      {rows.length === 0 || visible.length === 0 ? (
        <MetaMessage
          state={rows.length ? "ready" : loadState}
          error={t("traits.loadFailed")}
          empty={rows.length ? t("traits.noMatches") : tx(
            "Chưa có thống kê tộc hệ. Bấm Làm mới để thử lại.",
            "Trait stats are unavailable. Refresh to try again."
          )}
          onReset={rows.length ? resetFilters : undefined}
        />
      ) : (
        <div className="hex-items-table-wrap hex-traits-table-wrap">
          <table className="hex-items-table">
            <thead>
              <tr>
                <th>{t("traits.colTrait")}</th>
                <th>{t("items.colAvg")}</th>
                <th>Top 4</th>
                <th>Top 1</th>
                <th>{t("traits.colPlay")}</th>
                <th>{t("traits.colUnits")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const meta = assets?.traitMeta[r.traitId];
                const info = traitInfo.get(r.traitId);
                const name = info?.name ?? r.traitId;
                const open = expanded === r.key;
                const units = info?.units ?? [];
                return (
                  <Fragment key={r.key}>
                    <tr
                      className="hex-trait-row"
                      onClick={() => setExpanded((cur) => (cur === r.key ? null : r.key))}
                      aria-expanded={open}
                    >
                      <td>
                        <div className="hex-item-cell">
                          {/* One hover card for the chip and the name, so the whole label shows it. */}
                          <GameTooltip
                            data={traitTooltipData({
                              name,
                              iconUrl: info?.icon,
                              count: r.minUnits,
                              meta,
                            })}
                          >
                            <span className="hex-trait-label">
                              <TraitChip iconUrl={info?.icon} count={r.minUnits} style={r.style} />
                              <span className="hex-item-name">{name}</span>
                            </span>
                          </GameTooltip>
                          <button
                            type="button"
                            className="hex-trait-toggle"
                            aria-label={`${name} (${r.minUnits})`}
                            title={`${name} (${r.minUnits})`}
                            aria-expanded={open}
                          >
                            <IconChevronDown size={14} />
                          </button>
                        </div>
                      </td>
                      <td data-label={t("items.colAvg")} className="hex-num-cell" style={{ color: avgColor(r.avg) }}>
                        {r.avg.toFixed(2)}
                      </td>
                      <td data-label="Top 4" className="hex-num-cell">{pct(r.top4)}</td>
                      <td data-label="Top 1" className="hex-num-cell">{pct(r.win)}</td>
                      <td data-label={t("traits.colPlay")} className="hex-num-cell hex-muted-cell">{pct(r.playRate)}</td>
                      <td>
                        <div className="hex-pop-units">
                          {units.slice(0, 10).map((uId) => {
                            const c = assets?.champions[uId];
                            const cost = assets?.championMeta[uId]?.cost ?? c?.tier ?? 1;
                            const color = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
                            const cName = c?.name ?? uId;
                            const url =
                              assets && c?.image?.full
                                ? hexAssetUrl(assets.version, "tft-champion", c.image.full)
                                : null;
                            return (
                              <GameTooltip
                                key={uId}
                                data={{
                                  title: cName,
                                  subtitle: assets?.championMeta[uId]?.role || undefined,
                                  badge: `${cost}g`,
                                  badgeColor: color,
                                  icon: url,
                                  tags: assets?.championMeta[uId]?.traits,
                                  ability: assets?.abilities[uId],
                                }}
                              >
                                <div className="hex-pop-unit-circle" style={{ borderColor: color }}>
                                  {url ? (
                                    <img src={url} alt={cName} className="hex-champ-img" loading="lazy" />
                                  ) : (
                                    <span className="hex-champ-fallback">{cName.slice(0, 1)}</span>
                                  )}
                                </div>
                              </GameTooltip>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                    {open && meta && (
                      <tr className="hex-trait-detail-row">
                        <td colSpan={6}>
                          {meta.desc && <p className="hex-trait-desc"><StatText text={meta.desc} /></p>}
                          <ul className="hex-trait-tier-list">
                            {meta.effects.map((eff, i) => (
                              <li
                                key={`${eff.minUnits}-${i}`}
                                className={i === r.tierIdx ? "hex-trait-tier-current" : undefined}
                              >
                                <TraitChip
                                  iconUrl={info?.icon}
                                  count={eff.minUnits}
                                  style={eff.style}
                                  tooltip={traitTooltipData({
                                    name,
                                    iconUrl: info?.icon,
                                    count: eff.minUnits,
                                    meta,
                                  })}
                                />
                                <span><StatText text={eff.desc?.replace(/^\(\d+\)\s*/, "") || "—"} /></span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
