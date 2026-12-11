import { ChampionTile } from "../ChampionTile";
import { GameTooltip } from "../GameTooltip";
import { type MatchRoundSession } from "../MatchRoundDetail";
import { hexAssetUrl, type DDragonAssets } from "../MetaCompsPanel";
export { placementColor } from "../../styles/colorTokens";

export interface MatchUnit {
  character_id: string;
  tier: number;
  items: string[];
}

export interface MatchTrait {
  name: string;
  num_units: number;
  style: number;
}

export interface MatchCompanion {
  item_id: number;
  skin_id: number;
  species: string;
}

export interface MatchParticipantDetail {
  puuid: string;
  game_name: string;
  tag_line: string;
  is_self: boolean;
  placement: number;
  level: number;
  last_round: number;
  gold_left: number;
  total_damage: number;
  players_eliminated: number;
  time_eliminated: number;
  companion?: MatchCompanion | null;
  augments?: string[];
  rank_tier?: string | null;
  rank_division?: string | null;
  rank_lp?: number | null;
  traits: MatchTrait[];
  units: MatchUnit[];
}

export interface MatchScoreboard {
  match_id: string;
  game_datetime: number;
  game_duration: number;
  queue_id: number;
  tft_set: string;
  participants: MatchParticipantDetail[];
}

export interface DetailedMatch {
  match_id: string;
  game_datetime: number;
  placement: number;
  queue_id: number;
  lp_delta?: number | null;
  game_version: string;
  avg_rating: string;
  level: number;
  last_round: number;
  game_duration: number;
  traits?: MatchTrait[];
  units: MatchUnit[];
  augments?: string[];
}

export type QueueFilter = "TODAY" | "ALL" | "RANKED" | "NORMAL" | "DOUBLE_UP";

export function isMatchToday(ts: number): boolean {
  if (!ts) return false;
  const ms = ts < 1e12 ? ts * 1000 : ts;
  const d = new Date(ms);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function queueCategory(queueId: number): Exclude<QueueFilter, "ALL"> | "OTHER" {
  if (queueId === 1100) return "RANKED";
  if (queueId === 1090) return "NORMAL";
  if (queueId === 1160) return "DOUBLE_UP";
  return "OTHER";
}

export function cleanToken(tok: string): string {
  return tok
    .replace(/^DA_Artifact_/i, "")
    .replace(/^DA_/i, "")
    .replace(/^TFT\d+_/i, "")
    .replace(/19$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

export function buildTeamPlannerCode(
  units: MatchUnit[],
  plannerCodes: Record<string, string>
): string | null {
  const codes = units
    .map((u) => plannerCodes[u.character_id])
    .filter((c): c is string => Boolean(c))
    .slice(0, 10);
  if (codes.length === 0) return null;
  while (codes.length < 10) codes.push("000");
  return `02${codes.join("")}TFTSet19`;
}

export function formatGameVersion(v?: string): string {
  if (!v || v.includes("?") || v.startsWith("TFT Unreal")) return "";
  return v;
}

export function formatDurationMMSS(sec: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function cleanSpeciesName(species?: string): string {
  if (!species) return "Linh thú";
  return species
    .replace(/^Pet/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}

const TIER_META: Record<string, { short: string; label: string; color: string; order: number }> = {
  IRON: { short: "Sắt", label: "Sắt", color: "var(--tier-iron)", order: 0 },
  BRONZE: { short: "Đồng", label: "Đồng", color: "var(--tier-bronze)", order: 1 },
  SILVER: { short: "Bạc", label: "Bạc", color: "var(--tier-silver)", order: 2 },
  GOLD: { short: "Vàng", label: "Vàng", color: "var(--tier-gold)", order: 3 },
  PLATINUM: { short: "BK", label: "Bạch Kim", color: "var(--tier-platinum)", order: 4 },
  EMERALD: { short: "LB", label: "Lục Bảo", color: "var(--tier-emerald)", order: 5 },
  DIAMOND: { short: "KC", label: "Kim Cương", color: "var(--tier-diamond)", order: 6 },
  MASTER: { short: "CT", label: "Cao Thủ", color: "var(--tier-master)", order: 7 },
  GRANDMASTER: { short: "ĐCT", label: "Đại Cao Thủ", color: "var(--tier-grandmaster)", order: 8 },
  CHALLENGER: { short: "TĐ", label: "Thách Đấu", color: "var(--tier-challenger)", order: 9 },
};

export function formatRankShort(
  tier?: string | null,
  division?: string | null,
  lp?: number | null
): { text: string; full: string; color: string } | null {
  if (!tier) return null;
  const key = tier.toUpperCase();
  const meta = TIER_META[key];
  if (!meta) return null;
  const isApex = key === "MASTER" || key === "GRANDMASTER" || key === "CHALLENGER";
  const divStr = !isApex && division ? ` ${division}` : "";
  const lpStr = typeof lp === "number" ? ` · ${lp} LP` : "";
  return {
    text: `${meta.short}${divStr}${typeof lp === "number" ? ` ${lp}` : ""}`,
    full: `${meta.label}${divStr}${lpStr}`,
    color: meta.color,
  };
}

export function computeAvgLobbyRank(
  participants: MatchParticipantDetail[]
): { label: string; color: string } | null {
  const ranked = participants
    .map((p) => (p.rank_tier ? TIER_META[p.rank_tier.toUpperCase()] : undefined))
    .filter((m): m is NonNullable<typeof m> => Boolean(m));
  if (ranked.length === 0) return null;
  const avgOrder = Math.round(ranked.reduce((s, m) => s + m.order, 0) / ranked.length);
  const found = Object.values(TIER_META).find((m) => m.order === avgOrder);
  return found ? { label: found.label, color: found.color } : null;
}

export function traitStyleClass(style: number): string {
  if (style === 6) return "hex-trait-unique";
  if (style >= 4) return "hex-trait-prismatic";
  if (style === 3) return "hex-trait-gold";
  if (style === 2) return "hex-trait-silver";
  return "hex-trait-bronze";
}

export function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function calcTeamGold(units: MatchUnit[], assets: DDragonAssets | null): number {
  let total = 0;
  for (const u of units) {
    const cost = assets?.champions[u.character_id]?.tier ?? 1;
    const copies = Math.pow(3, Math.max(0, (u.tier || 1) - 1));
    total += cost * copies;
  }
  return total;
}

export function sortMatchUnits(units: MatchUnit[], assets: DDragonAssets | null): MatchUnit[] {
  return [...units].sort((a, b) => {
    const aCost = assets?.champions[a.character_id]?.tier ?? 1;
    const bCost = assets?.champions[b.character_id]?.tier ?? 1;
    if (b.items.length !== a.items.length) return b.items.length - a.items.length;
    return bCost - aCost;
  });
}

export function matchSessionsToMatches(
  matchList: DetailedMatch[],
  roundSessions: MatchRoundSession[]
): Record<string, MatchRoundSession> {
  const map: Record<string, MatchRoundSession> = {};
  const usedSessions = new Set<string>();
  const usedMatches = new Set<string>();
  const validSessions = roundSessions.filter((s) => s.rounds.length > 0);

  // 1. Exact match_id links first
  for (const m of matchList) {
    const hit = validSessions.find(
      (s) => !usedSessions.has(s.session_id) && s.matched_match_id === m.match_id
    );
    if (hit) {
      map[m.match_id] = hit;
      usedSessions.add(hit.session_id);
      usedMatches.add(m.match_id);
    }
  }

  // 2. Globally optimal timestamp proximity matching (handles game_datetime as either start or end time)
  const MAX_DIFF_MS = 90 * 60 * 1000;
  const candidates: Array<{ matchId: string; session: MatchRoundSession; diff: number }> = [];

  for (const m of matchList) {
    if (usedMatches.has(m.match_id)) continue;
    const mMs = m.game_datetime < 1e12 ? m.game_datetime * 1000 : m.game_datetime;
    const durMs = m.game_duration > 0 ? m.game_duration * 1000 : 0;

    for (const s of validSessions) {
      if (usedSessions.has(s.session_id)) continue;
      const sStart = s.started_at;
      const lastRec = s.rounds[s.rounds.length - 1]?.recorded_at;
      const sEnd = s.ended_at ?? lastRec ?? sStart;

      const diffs = [Math.abs(sStart - mMs), Math.abs(sEnd - mMs)];
      if (durMs > 0) {
        diffs.push(Math.abs(sStart - (mMs - durMs)), Math.abs(sEnd - (mMs + durMs)));
      }
      const diff = Math.min(...diffs);
      if (diff <= MAX_DIFF_MS) {
        candidates.push({ matchId: m.match_id, session: s, diff });
      }
    }
  }

  candidates.sort((a, b) => a.diff - b.diff || b.session.rounds.length - a.session.rounds.length);
  for (const c of candidates) {
    if (usedMatches.has(c.matchId) || usedSessions.has(c.session.session_id)) continue;
    map[c.matchId] = c.session;
    usedMatches.add(c.matchId);
    usedSessions.add(c.session.session_id);
  }

  return map;
}

export function TraitStrip({
  traits,
  assets,
}: {
  traits?: MatchTrait[];
  assets: DDragonAssets | null;
}) {
  if (!traits || traits.length === 0) return null;
  return (
    <div className="hex-trait-strip">
      {traits.slice(0, 8).map((tr) => {
        const tAsset = assets?.traits[tr.name];
        const imgUrl =
          assets && tAsset?.image?.full
            ? hexAssetUrl(assets.version, "tft-trait", tAsset.image.full)
            : null;
        const tName = tAsset?.name ?? cleanToken(tr.name);
        return (
          <GameTooltip
            key={tr.name}
            data={{
              title: tName,
              badge: `${tr.num_units}`,
              icon: imgUrl,
              description: tAsset?.description ? stripTags(tAsset.description) : undefined,
            }}
          >
            <span className={`hex-trait-chip ${traitStyleClass(tr.style)}`}>
              {imgUrl ? (
                <img src={imgUrl} alt="" className="hex-trait-icon" loading="lazy" />
              ) : (
                <span style={{ fontSize: 10, opacity: 0.85 }}>{tName.slice(0, 2)}</span>
              )}
              <span>{tr.num_units}</span>
            </span>
          </GameTooltip>
        );
      })}
    </div>
  );
}

export function TeamGoldBadge({ gold }: { gold: number }) {
  if (gold <= 0) return null;
  return (
    <span
      title={`Tổng giá trị vàng đội hình: ${gold}g`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 3,
        color: "var(--accent)",
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="12" cy="12" r="10" opacity="0.25" />
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2.2" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span>{gold}g</span>
    </span>
  );
}

export function MatchUnitsRow({
  units,
  assets,
  keyPrefix,
}: {
  units: MatchUnit[];
  assets: DDragonAssets | null;
  keyPrefix?: string;
}) {
  return (
    <div className="hex-match-units-row">
      {units.map((u, idx) => {
        const cAsset = assets?.champions[u.character_id];
        const cost = cAsset?.tier ?? 1;
        const champName = cAsset?.name ?? cleanToken(u.character_id);
        const portraitUrl =
          assets && cAsset?.image?.full
            ? hexAssetUrl(assets.version, "tft-champion", cAsset.image.full)
            : null;
        const tooltipItems = u.items.map((id) => {
          const iAsset = assets?.items[id];
          return {
            name: iAsset?.name ?? cleanToken(id),
            icon:
              assets && iAsset?.image?.full
                ? hexAssetUrl(assets.version, "tft-item", iAsset.image.full)
                : null,
          };
        });

        return (
          <ChampionTile
            key={`${keyPrefix ? `${keyPrefix}-` : ""}${u.character_id}-${idx}`}
            name={champName}
            apiName={u.character_id}
            cost={cost}
            imageUrl={portraitUrl}
            stars={u.tier}
            items={tooltipItems}
          />
        );
      })}
    </div>
  );
}
