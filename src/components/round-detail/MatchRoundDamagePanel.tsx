import { useEffect, useMemo, useState } from "react";
import { hexAssetUrl, loadDDragonAssets } from "../meta-comps/metaCompsUtils";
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
  /** Fallback art for an unrecognized unit: its own 8x8 fingerprint, pixelated. */
  portrait: string;
  damage: number;
  /** Match view only: rounds this unit dealt damage in. */
  rounds?: number;
  /** Portrait match not finished yet. */
  pending?: boolean;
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

const patchUrlCache = new Map<string, string>();

/** Render a base64 8x8 RGB fingerprint as a data URL (shown pixelated for unknown units). */
function patchToDataUrl(b64: string): string {
  const cached = patchUrlCache.get(b64);
  if (cached !== undefined) return cached;
  let url = "";
  try {
    const bin = atob(b64);
    if (bin.length === 192) {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 8;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const img = ctx.createImageData(8, 8);
        for (let i = 0; i < 64; i++) {
          img.data[i * 4] = bin.charCodeAt(i * 3);
          img.data[i * 4 + 1] = bin.charCodeAt(i * 3 + 1);
          img.data[i * 4 + 2] = bin.charCodeAt(i * 3 + 2);
          img.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        url = canvas.toDataURL();
      }
    }
  } catch {
    url = "";
  }
  patchUrlCache.set(b64, url);
  return url;
}

const fmt = (n: number) => n.toLocaleString("vi-VN");

type Matcher = { champOf: (p: string) => ChampInfo | null; isPending: (p: string) => boolean };

function roundRows(entries: UnitDamageEntry[], { champOf, isPending }: Matcher): DamageRow[] {
  return entries.map((e, i) => ({
    key: `${i}-${e.portrait.slice(0, 12)}`,
    champ: champOf(e.portrait),
    portrait: e.portrait,
    damage: e.damage,
    pending: isPending(e.portrait),
  }));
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
  if (row.champ) {
    return (
      <img
        className={`rh-dmg-icon rh-dmg-cost-${Math.min(5, Math.max(1, row.champ.cost))}`}
        src={row.champ.iconUrl}
        alt={row.champ.name}
        loading="lazy"
        draggable={false}
      />
    );
  }
  const url = row.portrait ? patchToDataUrl(row.portrait) : "";
  return url ? (
    <img className="rh-dmg-icon rh-dmg-icon-unknown rh-dmg-icon-pixel" src={url} alt="Tướng chưa nhận diện" />
  ) : (
    <span className="rh-dmg-icon rh-dmg-icon-unknown" aria-hidden="true">?</span>
  );
}

export function MatchRoundDamagePanel({
  rounds,
  current,
}: {
  rounds: MatchRoundRecord[];
  current: MatchRoundRecord;
}) {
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
    <section className="rh-dmg-panel" aria-label="Sát thương theo tướng">
      <div className="rh-dmg-head">
        <span className="rh-dmg-title">Sát thương theo tướng</span>
        <div className="rh-dmg-scope" role="group" aria-label="Phạm vi">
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
            title={`Cộng dồn ${roundsWithDamage.length} round đã ghi được sát thương`}
          >
            Cả trận
          </button>
        </div>
        {total > 0 && <span className="rh-dmg-total">Tổng {fmt(total)}</span>}
      </div>

      {rows.length === 0 ? (
        <p className="rh-dmg-empty">
          Chưa ghi được sát thương round này. Mở bảng “Sát Thương Gây Ra” bên phải màn hình trong lúc giao
          tranh để ghi lại.
        </p>
      ) : (
        <ol className="rh-dmg-list">
          {rows.map((r, i) => {
            const share = total > 0 ? Math.round((r.damage / total) * 100) : 0;
            const name = r.champ?.name ?? (r.pending ? "Đang nhận diện…" : "Chưa nhận diện");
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
                        {r.rounds} round · TB {fmt(Math.round(r.damage / r.rounds))}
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
