import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { GameTooltip } from "../GameTooltip";
import { hexAssetUrl, loadDDragonAssets, useDDragonAssets } from "../meta-comps/metaCompsUtils";
import { CHAMPION_COST_COLORS } from "../../styles/colorTokens";
import { matchDamageMeterPortraits, type PortraitRef } from "../../utils/portraitMatcher";
import type { MatchRoundRecord, UnitDamageEntry } from "./roundDetailUtils";

interface ChampInfo {
  id: string;
  name: string;
  cost: number;
  iconUrl: string;
}

interface DamageRow {
  key: string;
  champ: ChampInfo | null;
  /** 8x8 fingerprint from the Damage Meter, matched against champion icons. */
  portrait: string;
  damage: number;
  /** Match view only: rounds this unit dealt damage in. */
  rounds?: number;
  /** Portrait match not finished yet. */
  pending?: boolean;
  /** Round view only: 2 for the second copy of the same champion on the board, 3 for the third. */
  copy?: number;
}

type DamageScope = "round" | "match";

// Matching is per fingerprint and the live session re-renders every few seconds: remember results
// across renders so only newly recorded rows get matched.
const matchCache = new Map<string, string | null>();
let champListPromise: Promise<{ refs: PortraitRef[]; byId: Map<string, ChampInfo> }> | null = null;

function loadChampions() {
  if (champListPromise) return champListPromise;
  champListPromise = loadDDragonAssets()
    .then((dd) => {
      const byId = new Map<string, ChampInfo>();
      const refs: PortraitRef[] = [];
      for (const [apiName, c] of Object.entries(dd.champions)) {
        const icon = c.image?.icon;
        if (!icon) continue;
        const iconUrl = hexAssetUrl(dd.version, "tft-champion", icon);
        byId.set(apiName, {
          id: apiName,
          name: c.name || apiName,
          cost: dd.championMeta[apiName]?.cost ?? 1,
          iconUrl,
        });
        refs.push({ id: apiName, iconUrl });
      }
      if (refs.length === 0) champListPromise = null;
      return { refs, byId };
    })
    .catch((err) => {
      champListPromise = null;
      throw err;
    });
  return champListPromise;
}

function useDamageMeterChampions(rounds: MatchRoundRecord[]) {
  const [byId, setById] = useState<Map<string, ChampInfo>>(new Map());
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const pending = new Set<string>();
    for (const r of rounds) {
      for (const e of r.unit_damage ?? []) {
        if (e.portrait && !matchCache.has(e.portrait)) pending.add(e.portrait);
      }
    }
    let alive = true;
    loadChampions()
      .then(async ({ refs, byId: champs }) => {
        if (!alive) return;
        setById(champs);
        if (pending.size === 0) return;
        const list = [...pending];
        const ids = await matchDamageMeterPortraits(list, refs);
        list.forEach((p, i) => matchCache.set(p, ids[i] ?? null));
        if (alive) setVersion((v) => v + 1);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [rounds]);

  return useMemo(() => {
    void version;
    const champOf = (portrait: string): ChampInfo | null => {
      const id = portrait ? matchCache.get(portrait) : null;
      return id ? byId.get(id) ?? null : null;
    };
    /** Still waiting on the matcher (as opposed to matched to nothing). */
    const isPending = (portrait: string) => !!portrait && !matchCache.has(portrait);
    return { champOf, isPending };
  }, [byId, version]);
}

const fmt = (n: number) => n.toLocaleString("vi-VN");

type Matcher = { champOf: (p: string) => ChampInfo | null; isPending: (p: string) => boolean };

function roundRows(entries: UnitDamageEntry[], { champOf, isPending }: Matcher): DamageRow[] {
  const seen = new Map<string, number>();
  return entries.map((e, i) => {
    const champ = champOf(e.portrait);
    let copy: number | undefined;
    if (champ) {
      const n = (seen.get(champ.id) ?? 0) + 1;
      seen.set(champ.id, n);
      if (n > 1) copy = n;
    }
    return {
      key: `${i}-${e.portrait.slice(0, 12)}`,
      champ,
      portrait: e.portrait,
      damage: e.damage,
      pending: isPending(e.portrait),
      copy,
    };
  });
}

function matchRows(rounds: MatchRoundRecord[], { champOf, isPending }: Matcher): DamageRow[] {
  const byChamp = new Map<string, DamageRow>();
  let unknown: DamageRow | null = null;
  for (const r of rounds) {
    // Two copies of a unit in one round still count as one round for the average.
    const seenThisRound = new Set<string>();
    for (const e of r.unit_damage ?? []) {
      const champ = champOf(e.portrait);
      if (!champ) {
        unknown ??= { key: "unknown", champ: null, portrait: "", damage: 0, rounds: 0 };
        unknown.damage += e.damage;
        if (isPending(e.portrait)) unknown.pending = true;
        continue;
      }
      const row = byChamp.get(champ.id) ?? { key: champ.id, champ, portrait: e.portrait, damage: 0, rounds: 0 };
      row.damage += e.damage;
      if (!seenThisRound.has(champ.id)) {
        seenThisRound.add(champ.id);
        row.rounds = (row.rounds ?? 0) + 1;
      }
      byChamp.set(champ.id, row);
    }
  }
  const rows = [...byChamp.values()].sort((a, b) => b.damage - a.damage);
  if (unknown && unknown.damage > 0) rows.push(unknown);
  return rows;
}

function ChampIcon({ row }: { row: DamageRow }) {
  const assets = useDDragonAssets();
  if (row.champ) {
    const { id, name, iconUrl } = row.champ;
    const cost = Math.min(5, Math.max(1, row.champ.cost));
    const meta = assets?.championMeta[id];
    return (
      <GameTooltip
        data={{
          title: name,
          subtitle: meta?.role || undefined,
          badge: `${cost}g`,
          badgeColor: CHAMPION_COST_COLORS[cost],
          icon: iconUrl,
          tags: meta?.traits,
          ability: assets?.abilities[id],
        }}
      >
        <img
          className={`rh-dmg-icon rh-dmg-cost-${cost}`}
          src={iconUrl}
          alt={name}
          loading="lazy"
          draggable={false}
        />
      </GameTooltip>
    );
  }
  // The stored 8x8 fingerprint is only good for matching: blown up it is an unreadable blur.
  return (
    <span className="rh-dmg-icon rh-dmg-icon-unknown" aria-hidden="true">
      ?
    </span>
  );
}

export function MatchRoundDamagePanel({
  rounds,
  current,
}: {
  rounds: MatchRoundRecord[];
  current: MatchRoundRecord;
}) {
  const { t } = useI18n();
  const matcher = useDamageMeterChampions(rounds);
  const [scope, setScope] = useState<DamageScope>("round");
  const roundsWithDamage = useMemo(() => rounds.filter((r) => (r.unit_damage?.length ?? 0) > 0), [rounds]);

  const rows = useMemo(
    () => (scope === "round" ? roundRows(current.unit_damage ?? [], matcher) : matchRows(rounds, matcher)),
    [scope, current, rounds, matcher]
  );

  if (roundsWithDamage.length === 0) return null;

  const total = rows.reduce((s, r) => s + r.damage, 0);
  const max = rows.reduce((m, r) => Math.max(m, r.damage), 0);

  return (
    <section className="rh-dmg-panel" aria-label={t("round.dmg.title")}>
      <div className="rh-dmg-head">
        <span className="rh-dmg-title">{t("round.dmg.title")}</span>
        <div className="rh-dmg-scope" role="group" aria-label={t("round.dmg.scopeAria")}>
          <button
            type="button"
            aria-pressed={scope === "round"}
            className={scope === "round" ? "rh-dmg-scope-on" : ""}
            onClick={() => setScope("round")}
          >
            Round {current.stage}
          </button>
          <button
            type="button"
            aria-pressed={scope === "match"}
            className={scope === "match" ? "rh-dmg-scope-on" : ""}
            onClick={() => setScope("match")}
            title={t("round.dmg.fullMatchTip", { count: roundsWithDamage.length })}
          >
            {t("round.dmg.fullMatch")}
          </button>
        </div>
        {total > 0 && <span className="rh-dmg-total">{t("round.dmg.total", { total: fmt(total) })}</span>}
      </div>

      {rows.length === 0 ? (
        <p className="rh-dmg-empty">{t("round.dmg.empty")}</p>
      ) : (
        <ol className="rh-dmg-list">
          {rows.map((r, i) => {
            const share = total > 0 ? Math.round((r.damage / total) * 100) : 0;
            const baseName = r.champ?.name ?? (r.pending ? t("round.dmg.pending") : t("round.dmg.unknown"));
            const name = r.copy ? `${baseName} (${r.copy})` : baseName;
            return (
              <li key={r.key} className={`rh-dmg-row ${i === 0 && r.champ ? "rh-dmg-row-top" : ""}`}>
                <ChampIcon row={r} />
                <div className="rh-dmg-main">
                  <div className="rh-dmg-line">
                    <span className="rh-dmg-name" title={name}>
                      {name}
                    </span>
                    {scope === "match" && r.champ && r.rounds ? (
                      <span className="rh-dmg-sub">
                        {t("round.dmg.avgPerRound", {
                          rounds: r.rounds,
                          avg: fmt(Math.round(r.damage / r.rounds)),
                        })}
                      </span>
                    ) : null}
                  </div>
                  <div className="rh-dmg-bar-track">
                    <div
                      className="rh-dmg-bar-fill"
                      style={{ width: `${max > 0 ? Math.max(2, (r.damage / max) * 100) : 0}%` }}
                    />
                  </div>
                </div>
                <div className="rh-dmg-val">
                  <strong>{fmt(r.damage)}</strong>
                  <span>{share}%</span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
