import { useApi } from "../hooks/useApi";
import { useI18n } from "../i18n";

interface Stats {
  total_games: number;
  avg_placement: number;
  wins: number;
  top4: number;
  win_rate_pct: number;
}

export function PlayerStats({ refreshKey }: { refreshKey?: string | number } = {}) {
  const { t } = useI18n();
  const { data: stats, loading } = useApi<Stats>("get_player_stats", {}, [refreshKey]);

  if (loading || !stats || stats.total_games === 0) return null;
  const top4Rate = Math.round((stats.top4 / stats.total_games) * 1000) / 10;

  return (
    <div
      className="hex-hud-interactive hex-widget-row"
    >
      <StatCard label={t("stats.games")} value={stats.total_games} />
      <StatCard label={t("stats.avg")} value={stats.avg_placement.toFixed(2)} />
      <StatCard label={t("stats.wins")} value={stats.wins} />
      <StatCard label="Top 4" value={stats.top4} />
      <StatCard label={t("stats.top4Rate")} value={`${top4Rate}%`} />
      <StatCard label={t("stats.winRate")} value={`${stats.win_rate_pct}%`} />
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="hex-stat-card">
      <div className="hex-stat-value">{value}</div>
      <div className="hex-stat-label">{label}</div>
    </div>
  );
}