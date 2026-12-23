import { useEffect, useMemo, type MouseEvent } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  BufferingIndicator, chaptersTrack, Container, Controls, FullscreenButton, Gesture, Hotkey, PlaybackRateButton,
  PlayButton, SeekButton, Time, TimeSlider, useCreateTextTrack, useHotkey,
} from "@videojs/react";
import { Video } from "@videojs/react/video";
import { useI18n } from "../../i18n";
import {
  IconBack10, IconExitFullscreen, IconExternal, IconForward10, IconFullscreen, IconNext, IconPause,
  IconPlay, IconPrevious,
} from "../icons";
import { tauriInvoke } from "../app/appUtils";
import type { MatchRoundRecord } from "../round-detail/roundDetailUtils";
import { Player, usePlayer } from "./replayPlayerStore";
import { ReplayRoundsPanel } from "./ReplayRoundsPanel";
import { nextStart, previousStart, roundIndexAt, trackedByStage, type ReplayFile, type ReplayRound } from "./replayUtils";
import { useReplayRounds } from "./useReplayRounds";

const RATES = [1, 1.5, 2, 4, 0.5];

/** Shows each round as a section of the seek bar. */
function RoundChapters({ rounds }: { rounds: ReplayRound[] }) {
  const duration = usePlayer((s) => s.duration);
  const cues = useMemo(
    () =>
      rounds
        .map((r, i) => ({
          startTime: r.at_ms / 1000,
          endTime: rounds[i + 1] ? rounds[i + 1].at_ms / 1000 : duration,
          text: r.stage,
        }))
        .filter((cue) => cue.endTime > cue.startTime),
    [rounds, duration]
  );
  useCreateTextTrack(chaptersTrack, { cues });
  return null;
}

function PlayerControls({ rounds }: { rounds: ReplayRound[] }) {
  const { t } = useI18n();
  const store = usePlayer();
  const playing = usePlayer((s) => rounds[roundIndexAt(rounds, s.currentTime)]?.stage);
  const hasNext = usePlayer((s) => nextStart(rounds, s.currentTime) !== null);

  const previous = () => void store.seek(previousStart(rounds, store.state.currentTime));
  const next = () => {
    const start = nextStart(rounds, store.state.currentTime);
    if (start !== null) void store.seek(start);
  };
  useHotkey({ keys: "p", target: "document", onActivate: previous });
  useHotkey({ keys: "n", target: "document", onActivate: next });

  return (
    <Controls.Root>
      <Controls.Content className="hex-player-controls">
        <TimeSlider.Root className="hex-player-slider" step={5} label={t("replay.seek")}>
          <TimeSlider.Chapters
            className="hex-player-chapters"
            renderChapter={(props) => (
              <div {...props} className="hex-player-chapter">
                <TimeSlider.Track className="hex-player-track">
                  <TimeSlider.Buffer className="hex-player-buffer" />
                  <TimeSlider.Fill className="hex-player-fill" />
                </TimeSlider.Track>
              </div>
            )}
          />
          <TimeSlider.Thumb className="hex-player-thumb" />
          <TimeSlider.Preview className="hex-player-preview">
            <TimeSlider.ChapterTitle className="hex-player-preview-round" />
            <TimeSlider.Value type="pointer" />
          </TimeSlider.Preview>
        </TimeSlider.Root>

        <div className="hex-player-bar">
          <button type="button" className="hex-player-icon" onClick={previous} disabled={rounds.length === 0}
            title={`${t("replay.previousRound")} (P)`} aria-label={t("replay.previousRound")}>
            <IconPrevious size={18} />
          </button>
          <PlayButton className="hex-player-icon hex-player-play" label={t("replay.playPause")} title={`${t("replay.playPause")} (Space)`}
            render={(props, state) => (
              <button {...props}>{state.paused ? <IconPlay size={22} /> : <IconPause size={22} />}</button>
            )} />
          <button type="button" className="hex-player-icon" onClick={next} disabled={!hasNext}
            title={`${t("replay.nextRound")} (N)`} aria-label={t("replay.nextRound")}>
            <IconNext size={18} />
          </button>
          <SeekButton seconds={-10} label={t("replay.back10")} title={`${t("replay.back10")} (J)`}
            className="hex-player-icon" render={(props) => <button {...props}><IconBack10 size={19} /></button>} />
          <SeekButton seconds={10} label={t("replay.forward10")} title={`${t("replay.forward10")} (L)`}
            className="hex-player-icon" render={(props) => <button {...props}><IconForward10 size={19} /></button>} />
          <Time.Group className="hex-player-time">
            <Time.Value type="current" /> <Time.Separator /> <Time.Value type="duration" />
          </Time.Group>
          {playing && <span className="hex-player-round">{playing}</span>}
          <span className="hex-player-spacer" />
          <PlaybackRateButton className="hex-player-icon hex-player-rate" label={(state) => `${t("replay.speed")} ${state.rate}×`}
            title={`${t("replay.speed")} (< >)`}
            render={(props, state) => <button {...props}>{state.rate}×</button>} />
          <FullscreenButton className="hex-player-icon" label={t("replay.fullscreen")} title={`${t("replay.fullscreen")} (F)`}
            render={(props, state) => (
              <button {...props}>
                {state.fullscreen ? <IconExitFullscreen size={18} /> : <IconFullscreen size={18} />}
              </button>
            )} />
        </div>
      </Controls.Content>
    </Controls.Root>
  );
}

/**
 * When the window was covered while the video was paused, WebKit keeps showing the old frame after
 * every seek until the video plays again. Playing for an instant wakes it up (replays have no sound).
 */
function WakeAfterHidden() {
  const store = usePlayer();
  useEffect(() => {
    let pausedBefore = false;
    const wake = () => {
      const { paused, currentTime: at } = store.state;
      if (document.visibilityState !== "visible") {
        // At 0 it is still about to start by itself
        pausedBefore = paused && at > 0;
        return;
      }
      if (!paused) return;
      store.play().then(() => {
        if (!pausedBefore) return;
        store.pause();
        return store.seek(at);
      }).catch(() => {});
    };
    document.addEventListener("visibilitychange", wake);
    return () => document.removeEventListener("visibilitychange", wake);
  }, [store]);
  return null;
}

function PlaybackError() {
  const { t } = useI18n();
  const error = usePlayer((s) => s.error);
  if (!error) return null;
  return <p className="hex-player-error" role="alert">{t("replay.playError")}</p>;
}

/** After a mouse click the keyboard goes back to the player: Space pauses instead of clicking again. */
function releaseFocus(event: MouseEvent) {
  if (event.detail > 0 && document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

export default function ReplayPlayer({ replay, tracked = [] }: { replay: ReplayFile; tracked?: MatchRoundRecord[] }) {
  const { t } = useI18n();
  const saved = useReplayRounds(replay.path);

  return (
    <Player defaultPlaybackRates={RATES}>
      <div className="hex-replay-watch" onClick={releaseFocus}>
        <Container className="hex-player">
          <Video src={convertFileSrc(replay.path)} playsInline autoPlay muted preload="auto" />
          <RoundChapters rounds={saved.rounds} />
          <BufferingIndicator className="hex-player-wait"
            render={(props, state) => <div {...props}>{state.visible && <span className="hex-spinner" />}</div>} />
          <WakeAfterHidden />
          <PlaybackError />
          <PlayerControls rounds={saved.rounds} />
          <Gesture type="tap" action="togglePaused" />
          <Gesture type="doubletap" action="toggleFullscreen" />
          <Hotkey target="document" keys="Space" action="togglePaused" />
          <Hotkey target="document" keys="k" action="togglePaused" />
          <Hotkey target="document" keys="ArrowLeft" action="seekStep" value={-5} />
          <Hotkey target="document" keys="ArrowRight" action="seekStep" value={5} />
          <Hotkey target="document" keys="j" action="seekStep" value={-10} />
          <Hotkey target="document" keys="l" action="seekStep" value={10} />
          <Hotkey target="document" keys="f" action="toggleFullscreen" />
          <Hotkey target="document" keys="Shift+<" action="speedDown" />
          <Hotkey target="document" keys="Shift+>" action="speedUp" />
        </Container>

        <ReplayRoundsPanel {...saved} results={trackedByStage(replay.name, saved.rounds, tracked)} />
        <p className="hex-replay-keys">
          <span>{t("replay.keys")}</span>
          <button type="button" className="hex-player-icon" title={t("replay.openExternal")}
            aria-label={t("replay.openExternal")}
            onClick={() => void tauriInvoke("open_replay", { path: replay.path }).catch(() => {})}>
            <IconExternal size={15} />
          </button>
        </p>
      </div>
    </Player>
  );
}
