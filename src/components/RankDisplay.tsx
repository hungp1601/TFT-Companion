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
              {tftRank.wins || 0}W {tftRank.losses || 0}L ({wr}%) · {total} {t("comps.games")}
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
                {cutoffs.gm_needed_lp > 0
                  ? `${t("profile.needLp")} +${cutoffs.gm_needed_lp} ${t("profile.lpUnit")}`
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
                {cutoffs.challenger_needed_lp > 0
                  ? `${t("profile.needLp")} +${cutoffs.challenger_needed_lp} ${t("profile.lpUnit")}`
                  : t("profile.reached")}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
