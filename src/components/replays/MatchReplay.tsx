import { lazy, Suspense, useState } from "react";
import { useI18n } from "../../i18n";
import { IconClose } from "../icons";
import type { MatchRoundRecord } from "../round-detail/roundDetailUtils";
import { replayStart, replayTitle, type ReplayFile } from "./replayUtils";
import "../../styles/replays.scss";

// The video player is only downloaded when a video is opened, never by the in-game overlay.
const ReplayPlayer = lazy(() => import("./ReplayPlayer"));

/** The videos of one match: more than one when the game was reopened or recording was restarted. */
export function MatchReplay({ replays, startWith, tracked }: {
  replays: ReplayFile[];
  startWith?: string;
  /** The rounds the round tracker recorded in this match. */
  tracked?: MatchRoundRecord[];
}) {
  const { t, locale } = useI18n();
  const [path, setPath] = useState(startWith);
  const shown = replays.find((r) => r.path === path) ?? replays[0];
  const clock = new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : locale === "vi" ? "vi-VN" : "en-GB", { hour: "2-digit", minute: "2-digit" });

  return (
    <>
      {replays.length > 1 && (
        <div className="hex-replay-parts" role="group" aria-label={t("replay.tab")}>
          {replays.map((r, i) => (
            <button key={r.path} type="button" className="hex-small-btn" aria-pressed={r === shown} onClick={() => setPath(r.path)}>
              {t("replay.part", { number: i + 1, time: clock.format(replayStart(r.name) ?? 0) })}
            </button>
          ))}
        </div>
      )}
      <Suspense fallback={<div className="hex-loading-pulse" />}>
        <ReplayPlayer key={shown.path} replay={shown} tracked={tracked} />
      </Suspense>
    </>
  );
}

/** A video whose match is not in the history (another account, or the match has not arrived yet). */
export function UnlistedReplay({ replay, onClose }: { replay: ReplayFile; onClose: () => void }) {
  const { t, locale } = useI18n();
  return (
    <section className="hex-widget hex-replay-unlisted">
      <header>
        <div>
          <h2>{replayTitle(replay.name, locale)}</h2>
          <p>{t("replay.unlisted")}</p>
        </div>
        <button type="button" className="hex-player-icon" onClick={onClose} title={t("replay.close")} aria-label={t("replay.close")}>
          <IconClose size={16} />
        </button>
      </header>
      <MatchReplay replays={[replay]} />
    </section>
  );
}
