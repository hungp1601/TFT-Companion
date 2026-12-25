import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { IconCheck, IconClose, IconPencil, IconRefresh } from "../icons";
import {
  effectiveOpponent, normalizedResult, resultFullVi, resultShort, type MatchRoundRecord,
} from "../round-detail/roundDetailUtils";
import { formatClock, groupByStage, placeRound, roundIndexAt } from "./replayUtils";
import { usePlayer } from "./replayPlayerStore";
import type { useReplayRounds } from "./useReplayRounds";

/** Every round of the match: click one to jump there. Editing puts a round at the current time. */
export function ReplayRoundsPanel({ rounds, progress, error, scan, save, results }: ReturnType<typeof useReplayRounds> & {
  results: Record<string, MatchRoundRecord>;
}) {
  const { t } = useI18n();
  const store = usePlayer();
  const [editing, setEditing] = useState(false);
  const playing = usePlayer((s) => rounds[roundIndexAt(rounds, s.currentTime)]?.stage);
  const now = usePlayer((s) => formatClock(s.currentTime));
  const panel = useRef<HTMLElement>(null);
  const scanning = progress !== null;
  const percent = Math.round((progress ?? 0) * 100);
  const editLabel = t(editing ? "replay.editDone" : "replay.edit");

  const outcomes = Object.values(results).map(normalizedResult);
  const wins = outcomes.filter((res) => res === "WIN").length;
  const losses = outcomes.filter((res) => res === "LOSS").length;

  /** "Thua · Ao Shin · -5 HP" */
  const describe = (record: MatchRoundRecord) =>
    [
      resultFullVi(normalizedResult(record)),
      effectiveOpponent(record) && t("replay.versus", { name: effectiveOpponent(record) }),
      record.hp_delta ? t("replay.hpChange", { hp: `${record.hp_delta > 0 ? "+" : ""}${record.hp_delta}` }) : "",
    ].filter(Boolean).join(" · ");

  // Follow the video down the list. The panel scrolls by itself: scrollIntoView would move the page too.
  useEffect(() => {
    const box = panel.current;
    const chip = box?.querySelector("[aria-current]");
    if (!box || !chip || editing) return;
    const [view, at] = [box.getBoundingClientRect(), chip.getBoundingClientRect()];
    if (at.top < view.top || at.bottom > view.bottom) box.scrollTop += at.top - view.top - view.height / 2;
  }, [playing, editing]);

  const press = (name: string) => {
    const round = rounds.find((r) => r.stage === name);
    if (editing) save(placeRound(rounds, name, store.state.currentTime));
    else if (round) void store.seek(round.at_ms / 1000);
  };

  return (
    <aside ref={panel} className="hex-rounds" aria-label={t("replay.rounds")}>
      <header>
        <h2>{t("replay.rounds")}</h2>
        <button type="button" className="hex-player-icon" disabled={scanning} aria-pressed={editing}
          title={editLabel} aria-label={editLabel} onClick={() => setEditing(!editing)}>
          {editing ? <IconCheck size={16} /> : <IconPencil size={15} />}
        </button>
        <button type="button" className="hex-player-icon" disabled={scanning}
          title={t("replay.rescan")} aria-label={t("replay.rescan")} onClick={() => void scan(true)}>
          <IconRefresh size={15} />
        </button>
      </header>

      {scanning && (
        <div className="hex-rounds-scan" role="status">
          <span>{t("replay.scanning", { percent })}</span>
          <progress max={100} value={percent} aria-label={t("replay.rounds")} />
          <small>{t("replay.scanningHint")}</small>
        </div>
      )}
      {error && <p className="hex-rounds-error" role="alert">{
        error === "no-text-model" ? t("replay.noTextModel")
          : error === "text-reader-stuck" ? t("replay.textReaderStuck")
          : `${t("replay.scanError")} ${error}`
      }</p>}
      {editing && <p className="hex-rounds-hint">{t("replay.editHint", { time: now })}</p>}
      {!scanning && !error && !editing && rounds.length === 0 && (
        <p className="hex-rounds-hint">{t("replay.noRounds")}</p>
      )}

      {wins + losses > 0 && (
        <p className="hex-rounds-score">
          <span data-result="WIN">{t("round.wonCount", { count: wins })}</span>
          <span data-result="LOSS">{t("round.lostCount", { count: losses })}</span>
        </p>
      )}

      {groupByStage(rounds, editing).map(({ stage, names }) => (
        <section key={stage} aria-label={t("replay.stage", { stage })}>
          <h3>{t("replay.stage", { stage })}</h3>
          <div className="hex-rounds-grid">
            {names.map((name) => {
              const round = rounds.find((r) => r.stage === name);
              const record = results[name];
              const result = record && normalizedResult(record);
              const time = round ? formatClock(round.at_ms / 1000) : "–";
              return (
                <div key={name} className="hex-round">
                  <button type="button" data-unset={!round || undefined} data-result={result}
                    aria-current={name === playing ? "true" : undefined}
                    title={editing ? t("replay.placeHere", { round: name, time: now })
                      : t(round?.manual ? "replay.jumpManual" : "replay.jump", { round: name, time }) + (record ? `\n${describe(record)}` : "")}
                    onClick={() => press(name)}>
                    <strong>
                      {name}
                      {(result === "WIN" || result === "LOSS") && <em>{resultShort(result)}</em>}
                    </strong>
                    <span>{time}</span>
                  </button>
                  {editing && round && (
                    <button type="button" className="hex-round-remove"
                      title={t("replay.removeRound", { round: name })} aria-label={t("replay.removeRound", { round: name })}
                      onClick={() => save(rounds.filter((r) => r !== round))}>
                      <IconClose size={10} strokeWidth={3} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </aside>
  );
}
