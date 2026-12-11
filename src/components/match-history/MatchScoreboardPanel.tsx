import { useI18n } from "../../i18n";
import { GameTooltip } from "../GameTooltip";
import { hexAssetUrl, type DDragonAssets } from "../MetaCompsPanel";
import {
  IconCheck,
  IconClock,
  IconCoin,
  IconCopy,
  IconEliminated,
  IconStar,
  IconSword,
} from "../icons";
import {
  calcTeamGold,
  cleanSpeciesName,
  cleanToken,
  computeAvgLobbyRank,
  formatDurationMMSS,
  formatRankShort,
  type MatchScoreboard,
  type MatchUnit,
  MatchUnitsRow,
  placementColor,
  sortMatchUnits,
  TeamGoldBadge,
  TraitStrip,
} from "./matchHistoryUtils";

interface MatchScoreboardPanelProps {
  matchId: string;
  scoreboard?: MatchScoreboard;
  loading: boolean;
  error?: string;
  assets: DDragonAssets | null;
  copiedId: string | null;
  copiedLabel: string;
  copyLabel: string;
  onCopyUnits: (key: string, units: MatchUnit[]) => void;
  onInspectPlayer?: (gameName: string, tagLine: string) => void;
}

export function MatchScoreboardPanel({
  matchId,
  scoreboard,
  loading,
  error,
  assets,
  copiedId,
  copiedLabel,
  copyLabel,
  onCopyUnits,
  onInspectPlayer,
}: MatchScoreboardPanelProps) {
  const { t } = useI18n();
  const avgLobby = scoreboard ? computeAvgLobbyRank(scoreboard.participants) : null;
  const durStr = scoreboard ? formatDurationMMSS(scoreboard.game_duration) : "";

  return (
    <>
      {loading && <div className="hex-loading-pulse" />}
      {error &&
        (error === "REQUIRES_RIOT_API_KEY" ? (
          <div className="hex-empty-state" style={{ padding: "12px 10px", fontSize: 12 }}>
            {t("match.scoreboardRequiresKey", {
              key: "RGAPI_KEY",
              proxy: "RIOT_PROXY_URL",
              path: "~/Library/Application Support/HexForge/.env",
            })}
          </div>
        ) : (
          <div style={{ fontSize: 11, color: "var(--status-danger)" }}>{error}</div>
        ))}
      {scoreboard && (
        <div className="hex-scoreboard-summary">
          {scoreboard.tft_set && (
            <span className="hex-scoreboard-summary-pill">{scoreboard.tft_set}</span>
          )}
          {durStr && (
            <span className="hex-scoreboard-summary-pill" title={t("match.durationTip")}>
              <IconClock size={11} />
              {durStr}
            </span>
          )}
          {avgLobby && (
            <span
              className="hex-scoreboard-summary-pill"
              style={{ color: avgLobby.color, borderColor: `color-mix(in srgb, ${avgLobby.color} 30%, transparent)` }}
              title={t("match.avgLobbyRankTip")}
            >
              <IconStar size={11} />
              {t("match.avgShort", { label: avgLobby.label })}
            </span>
          )}
        </div>
      )}
      {scoreboard &&
        scoreboard.participants.map((p) => {
          const pUnits = sortMatchUnits(p.units, assets);
          const displayName =
            p.game_name && p.tag_line
              ? `${p.game_name}#${p.tag_line}`
              : p.game_name || p.puuid.slice(0, 10);
          const canInspect = Boolean(onInspectPlayer && p.game_name && p.tag_line && !p.is_self);
          const copyKey = `${matchId}:${p.puuid}`;
          const pTeamGold = calcTeamGold(p.units, assets);
          const rankInfo = formatRankShort(p.rank_tier, p.rank_division, p.rank_lp);
          const tactAsset = p.companion?.item_id
            ? assets?.tacticians?.[String(p.companion.item_id)]
            : undefined;
          const tactImgUrl =
            assets && tactAsset?.image?.full
              ? hexAssetUrl(assets.version, "tft-tactician", tactAsset.image.full)
              : null;
          const tactName = tactAsset?.name ?? cleanSpeciesName(p.companion?.species);
          const aliveTime = formatDurationMMSS(p.time_eliminated);

          return (
            <div
              key={p.puuid}
              className="hex-match-card"
              style={
                p.is_self
                  ? {
                      background: "var(--accent-soft)",
                      borderColor: "var(--border-accent)",
                    }
                  : undefined
              }
            >
              {p.companion && (
                <GameTooltip
                  data={{
                    title: tactName,
                    badge: p.companion.species ? cleanSpeciesName(p.companion.species) : undefined,
                    icon: tactImgUrl,
                    description: t("match.littleLegendDesc", {
                      skin: p.companion.skin_id ? ` · Skin #${p.companion.skin_id}` : "",
                    }),
                  }}
                >
                  {tactImgUrl ? (
                    <img
                      src={tactImgUrl}
                      alt={tactName}
                      className="hex-tactician-avatar"
                      loading="lazy"
                    />
                  ) : (
                    <span className="hex-tactician-fallback" title={tactName}>
                      {tactName.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </GameTooltip>
              )}
              <div className="hex-match-meta-col" style={{ width: 168 }}>
                <div className="hex-match-top-line">
                  <span
                    className="hex-placement-badge"
                    style={{ background: placementColor(p.placement), color: "var(--ink-on-badge)" }}
                  >
                    #{p.placement}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Lv.{p.level}</span>
                  {pTeamGold > 0 && (
                    <span style={{ fontSize: 11 }}>
                      · <TeamGoldBadge gold={pTeamGold} />
                    </span>
                  )}
                </div>
                <div
                  className="hex-match-sub-line"
                  style={{ maxWidth: "100%", display: "flex", alignItems: "center", gap: 5 }}
                >
                  {canInspect ? (
                    <button
                      type="button"
                      onClick={() => onInspectPlayer!(p.game_name, p.tag_line)}
                      title={t("match.viewProfile", { name: displayName })}
                      style={{
                        background: "none",
                        border: "none",
                        padding: 0,
                        color: "var(--text-primary)",
                        fontWeight: 600,
                        fontSize: 12,
                        cursor: "pointer",
                        textAlign: "left",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        maxWidth: "100%",
                      }}
                    >
                      {displayName}
                    </button>
                  ) : (
                    <span
                      style={{
                        color: p.is_self ? "var(--accent)" : "var(--text-primary)",
                        fontWeight: p.is_self ? 700 : 600,
                        fontSize: 12,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        maxWidth: "100%",
                      }}
                      title={displayName}
                    >
                      {displayName}
                    </span>
                  )}
                </div>
                {rankInfo && (
                  <div className="hex-match-sub-line">
                    <span
                      className="hex-rank-pill"
                      style={{ color: rankInfo.color, borderColor: `color-mix(in srgb, ${rankInfo.color} 30%, transparent)` }}
                      title={rankInfo.full}
                    >
                      {rankInfo.text}
                    </span>
                  </div>
                )}
                <div className="hex-participant-stats">
                  {p.total_damage > 0 && (
                    <span className="hex-pstat" title={t("match.totalDamageTip")}>
                      <IconSword size={11} />
                      {p.total_damage}
                    </span>
                  )}
                  {p.players_eliminated > 0 && (
                    <span className="hex-pstat" title={t("match.eliminatedTip", { count: p.players_eliminated })}>
                      <IconEliminated size={11} />
                      {p.players_eliminated}
                    </span>
                  )}
                  {p.gold_left > 0 && (
                    <span className="hex-pstat" style={{ color: "var(--tier-gold)" }} title={t("match.goldLeftTip", { gold: p.gold_left })}>
                      <IconCoin size={11} />
                      {p.gold_left}
                    </span>
                  )}
                  {aliveTime && (
                    <span
                      className="hex-pstat"
                      title={t("match.aliveTimeTip", {
                        time: aliveTime,
                        round: p.last_round > 0 ? ` · ${t("match.aliveRound", { round: p.last_round })}` : "",
                      })}
                    >
                      {aliveTime}
                    </span>
                  )}
                </div>
              </div>

              <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                <TraitStrip traits={p.traits} assets={assets} />
                {p.augments && p.augments.length > 0 && (
                  <div className="hex-augment-strip">
                    {p.augments.map((aug, aIdx) => {
                      const augName = cleanToken(aug);
                      const augDesc = assets?.augmentDescs?.[aug];
                      return (
                        <GameTooltip
                          key={`${p.puuid}-aug-${aIdx}`}
                          data={{ title: augName, description: augDesc }}
                        >
                          <span className="hex-augment-chip">{augName}</span>
                        </GameTooltip>
                      );
                    })}
                  </div>
                )}

                <MatchUnitsRow units={pUnits} assets={assets} keyPrefix={p.puuid} />
              </div>

              <button
                type="button"
                className={`hex-copy-code-btn ${copiedId === copyKey ? "hex-copy-code-done" : ""}`}
                onClick={() => onCopyUnits(copyKey, p.units)}
                disabled={!assets || p.units.length === 0}
                aria-label={copiedId === copyKey ? copiedLabel : copyLabel}
                title={copiedId === copyKey ? copiedLabel : copyLabel}
              >
                {copiedId === copyKey ? (
                  <IconCheck size={14} strokeWidth={2.5} />
                ) : (
                  <IconCopy size={14} />
                )}
              </button>
            </div>
          );
        })}
    </>
  );
}
