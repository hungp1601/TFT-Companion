import { useState } from "react";
import { useApi } from "../hooks/useApi";

interface LeaderboardEntry {
  puuid?: string;
  summoner_id?: string;
  tier?: string;
  rank?: string;
  league_points?: number;
  rated_rating?: number;
  wins?: number;
  losses?: number;
  queue_type?: string;
}

interface LeagueListResponse {
  tier?: string;
  queue?: string;
  name?: string;
  entries?: LeaderboardEntry[];
}

function tierColor(tier?: string): string {
  switch (tier?.toUpperCase()) {
    case "CHALLENGER": return "var(--tier-challenger)";
    case "GRANDMASTER": return "var(--tier-grandmaster)";
    case "MASTER": return "var(--tier-master)";
    case "HYPERROLL": return "var(--tier-hyperroll)";
    default: return "var(--text-muted)";
  }
}

const TABS = ["challenger", "grandmaster", "master", "hyperroll"] as const;
type LeaderboardTab = (typeof TABS)[number];

function leaderboardCmd(tab: LeaderboardTab): string {
  return tab === "hyperroll" ? "get_rated_ladder_standings" : `get_${tab}_standings`;
}

export function LeaderboardDisplay() {
  const [active, setActive] = useState<LeaderboardTab>("challenger");

  const { data, loading } = useApi<LeagueListResponse | LeaderboardEntry[]>(
    leaderboardCmd(active),
    {},
    [active]
  );

  const entries = Array.isArray(data) ? data : (data?.entries ?? []);
  const displayTier = Array.isArray(data) ? "HYPERROLL" : data?.tier;

  return (
    <div className="hex-widget hex-hud-interactive" style={{ marginBottom: 12 }}>
      <div className="hex-widget-header">
        <div className="hex-leaderboard-tabs">
          {TABS.map((tab) => (
            <button
              key={tab}
              className={`hex-lb-tab ${active === tab ? "hex-lb-tab-active" : ""}`}
              onClick={() => setActive(tab)}
              style={{
                color: active === tab ? tierColor(tab) : "var(--text-muted)",
              }}
            >
              {tab === "challenger" ? "Challenger" : tab === "grandmaster" ? "GM" : tab === "master" ? "Master" : "Hyper Roll"}
            </button>
          ))}
        </div>
      </div>

      {loading && entries.length === 0 && <div className="hex-loading-pulse" />}

      {!loading && entries.length > 0 && (
        <div className="hex-lb-entries">
          {entries.slice(0, 5).map((entry, i) => {
            const total = (entry.wins || 0) + (entry.losses || 0);
            const wr = total > 0 ? ((entry.wins || 0) / total * 100).toFixed(1) : "0.0";
            const score = entry.league_points ?? Math.round(entry.rated_rating ?? 0);
            return (
              <div key={`${displayTier || active}-${i}`} className="hex-lb-row">
                <span className="hex-lb-rank">#{i + 1}</span>
                <span className="hex-lb-lp" style={{ color: tierColor(displayTier) }}>
                  {score}
                </span>
                <span className="hex-lb-wr">{wr}%</span>
              </div>
            );
          })}
        </div>
      )}

      {!loading && entries.length === 0 && (
        <div className="hex-empty-state">No data.</div>
      )}
    </div>
  );
}