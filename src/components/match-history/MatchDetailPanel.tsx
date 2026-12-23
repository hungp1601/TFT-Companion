import { useI18n } from "../../i18n";
import { IconActivity, IconUsers, IconVideo } from "../icons";
import { MatchRoundDetail, type MatchRoundSession } from "../MatchRoundDetail";
import type { DDragonAssets } from "../MetaCompsPanel";
import { MatchReplay } from "../replays/MatchReplay";
import type { ReplayFile } from "../replays/replayUtils";
import { isPvpResult, normalizedResult } from "../round-detail/roundDetailUtils";
import type { DetailedMatch, MatchScoreboard, MatchUnit } from "./matchHistoryUtils";
import { MatchScoreboardPanel } from "./MatchScoreboardPanel";

export type MatchDetailTab = "scoreboard" | "rounds" | "video";

/** What opens under a match: the lobby, its tracked rounds and, when it was recorded, the video. */
export function MatchDetailPanel({
  match, tab, onSelectTab, session, augments, replays, replayPath, scoreboard, loading, error, assets, copiedId,
  onCopyUnits, onInspectPlayer,
}: {
  match: DetailedMatch;
  tab: MatchDetailTab;
  onSelectTab: (tab: MatchDetailTab) => void;
  session?: MatchRoundSession;
  augments?: string[];
  replays?: ReplayFile[];
  /** The video to start with when the match has several. */
  replayPath?: string;
  scoreboard?: MatchScoreboard;
  loading: boolean;
  error?: string;
  assets: DDragonAssets | null;
  copiedId: string | null;
  onCopyUnits: (key: string, units: MatchUnit[]) => void;
  onInspectPlayer?: (gameName: string, tagLine: string) => void;
}) {
  const { t } = useI18n();
  const pvpRounds = session?.rounds.filter((r) => isPvpResult(normalizedResult(r))).length;
  const tabs = [
    { id: "scoreboard", icon: IconUsers, label: t("match.playersTab"), title: t("match.playersTabTitle") },
    { id: "rounds", icon: IconActivity, label: `Round Tracker${session ? ` (${pvpRounds}R)` : ""}`, title: t("match.roundsTabTitle") },
    ...(replays ? [{ id: "video", icon: IconVideo, label: t("replay.tab"), title: t("replay.watch") } as const] : []),
  ] as const;
  // The video may have been deleted meanwhile
  const active = tab === "video" && !replays ? "scoreboard" : tab;

  return (
    <div className="hex-match-dropdown-panel">
      <div className="hex-detail-menubar" role="tablist" aria-label={t("match.detailsTablist")}>
        {tabs.map(({ id, icon: Icon, label, title }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active === id}
            className={`hex-detail-tab ${active === id ? "hex-detail-tab-active" : ""}`}
            onClick={() => onSelectTab(id)}
            title={title}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {active === "video" && replays && <MatchReplay replays={replays} startWith={replayPath} tracked={session?.rounds} />}
      {active === "rounds" &&
        (session ? (
          <MatchRoundDetail session={session} confirmedAugments={augments} />
        ) : (
          <div className="hex-empty-state" style={{ padding: "14px 10px", fontSize: 12 }}>
            {t("match.noRoundData")}
          </div>
        ))}
      {active === "scoreboard" && (
        <MatchScoreboardPanel
          matchId={match.match_id}
          scoreboard={scoreboard}
          loading={loading}
          error={error}
          assets={assets}
          copiedId={copiedId}
          copiedLabel={t("action.copied")}
          copyLabel={t("action.copyCode")}
          onCopyUnits={onCopyUnits}
          onInspectPlayer={onInspectPlayer}
        />
      )}
    </div>
  );
}
