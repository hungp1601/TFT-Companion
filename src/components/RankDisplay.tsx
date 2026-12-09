import { useApi } from "../hooks/useApi";
import { useI18n } from "../i18n";

interface RankInfo {
  tier?: string;
  rank?: string;
  league_points?: number;
  wins?: number;
  losses?: number;
  queue_type?: string;
  rating_numeric?: number;
  peak_rating?: string;
  prev_season_set?: string;
  prev_season_rank?: string;
  prev_season_peak?: string;
}

interface ServerCutoffs {
  platform: string;
  gm_cutoff_lp: number;
  challenger_cutoff_lp: number;
  gm_needed_lp: number;
  challenger_needed_lp: number;
  player_rating_numeric: number;
  peak_rating: string;
}

function tierColor(t?: string): string {
  switch (t?.toUpperCase()) {
    case "CHALLENGER": return "#c8a84e";
    case "GRANDMASTER": return "#cd4c3e";
    case "MASTER": return "#9b59b6";
    case "DIAMOND": return "#5dade2";
    case "EMERALD": return "#2ecc71";
    case "PLATINUM": return "#58d68d";
    case "GOLD": return "#f4d03f";
    case "SILVER": return "#aab7b8";
    case "BRONZE": return "#cd6155";
    case "IRON": return "#566573";
    default: return "#888";
  }
}

function tierRankToNumeric(tier?: string, rank?: string, lp = 0): number {
  const t = (tier || "").toUpperCase();
  if (t === "MASTER" || t === "GRANDMASTER" || t === "CHALLENGER") {
    return 2800 + Math.max(0, lp);
  }
  const baseMap: Record<string, number> = {
    IRON: 0,
    BRONZE: 400,
    SILVER: 800,
    GOLD: 1200,
    PLATINUM: 1600,
    EMERALD: 2000,
    DIAMOND: 2400,
  };
  const base = baseMap[t];
  if (base === undefined) return 0;
  const divMap: Record<string, number> = { IV: 0, III: 100, II: 200, I: 300 };
  const div = divMap[(rank || "").toUpperCase()] ?? 0;
  return base + div + Math.max(0, lp);
}

export function RankDisplay() {
  const { t } = useI18n();
  const { data: ranks, loading } = useApi<RankInfo[]>("get_player_rank", {}, []);
  const { data: cutoffs } = useApi<ServerCutoffs>("get_server_cutoffs", {}, []);

  if (loading) return <div className="hex-loading-pulse" />;

  const tftRank = (ranks ?? []).find(
    (r) => r.queue_type === "RANKED_TFT" || r.queue_type === "RANKED_TFT_TURBO"
  );

  if (!tftRank || !tftRank.tier) {
    return (
      <div className="hex-empty-state">{t("profile.noRanked")}</div>
    );
  }

  const total = (tftRank.wins || 0) + (tftRank.losses || 0);
  const wr = total > 0 ? ((tftRank.wins || 0) / total * 100).toFixed(1) : "—";
  const crestUrl = `https://cdn.metatft.com/file/metatft/ranks/${tftRank.tier.toLowerCase()}.png`;
  const peak = tftRank.peak_rating || cutoffs?.peak_rating;

  const tierUpper = tftRank.tier.toUpperCase();
  const effectiveRating =
    (tftRank.rating_numeric && tftRank.rating_numeric > 0 ? tftRank.rating_numeric : 0) ||
    tierRankToNumeric(tftRank.tier, tftRank.rank, tftRank.league_points || 0) ||
    (cutoffs?.player_rating_numeric || 0);
  const gmNeededLp = cutoffs
    ? tierUpper === "GRANDMASTER" || tierUpper === "CHALLENGER"
      ? 0
      : Math.max(0, 2800 + cutoffs.gm_cutoff_lp - effectiveRating)
    : 0;
  const challengerNeededLp = cutoffs
    ? tierUpper === "CHALLENGER"
      ? 0
      : Math.max(0, 2800 + cutoffs.challenger_cutoff_lp - effectiveRating)
    : 0;

  return (
    <div className="hex-widget hex-hud-interactive hex-rank-card">
      <div className="hex-rank-main">
        <img
          src={crestUrl}
          alt={tftRank.tier}
          className="hex-rank-crest"
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
        />
        <div className="hex-rank-info">
          <div className="hex-rank-content">
            <span
              className="hex-rank-badge"
              style={{
                color: tierColor(tftRank.tier),
                borderColor: tierColor(tftRank.tier),
              }}
            >
              {tftRank.tier} {tftRank.rank || ""}
            </span>
            <span className="hex-rank-lp">
              {tftRank.league_points || 0} {t("profile.lpUnit")}
            </span>
            <span className="hex-rank-wr">
              {tftRank.wins || 0}W {tftRank.losses || 0}L ({wr}%)
            </span>
          </div>
          {(peak || tftRank.prev_season_rank || tftRank.prev_season_peak) && (
            <div className="hex-rank-peak" style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
              {peak && (
                <span>
                  {t("profile.peakRank")}: <strong>{peak}</strong>
                </span>
              )}
              {(tftRank.prev_season_peak || tftRank.prev_season_rank) && (
                <span>
                  {t("profile.prevSeason")}
                  {tftRank.prev_season_set ? ` (${tftRank.prev_season_set})` : ""}:{" "}
                  <strong>{tftRank.prev_season_peak || tftRank.prev_season_rank}</strong>
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {cutoffs && (
        <div className="hex-cutoffs-row">
          <div className="hex-cutoff-box">
            <img
              src="https://cdn.metatft.com/file/metatft/ranks/grandmaster.png"
              alt="Grandmaster"
              className="hex-cutoff-icon"
            />
            <div className="hex-cutoff-meta">
              <div className="hex-cutoff-title">
                Grandmaster ({cutoffs.platform}) · {cutoffs.gm_cutoff_lp} {t("profile.lpUnit")}
              </div>
              <div className="hex-cutoff-need">
                {gmNeededLp > 0
                  ? `${t("profile.needLp")} +${gmNeededLp} ${t("profile.lpUnit")}`
                  : t("profile.reached")}
              </div>
            </div>
          </div>

          <div className="hex-cutoff-box">
            <img
              src="https://cdn.metatft.com/file/metatft/ranks/challenger.png"
              alt="Challenger"
              className="hex-cutoff-icon"
            />
            <div className="hex-cutoff-meta">
              <div className="hex-cutoff-title">
                Challenger ({cutoffs.platform}) · {cutoffs.challenger_cutoff_lp} {t("profile.lpUnit")}
              </div>
              <div className="hex-cutoff-need">
                {challengerNeededLp > 0
                  ? `${t("profile.needLp")} +${challengerNeededLp} ${t("profile.lpUnit")}`
                  : t("profile.reached")}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
