import { useI18n } from "../i18n";
import { IconClose } from "./icons";

interface PinnedData {
  game_name: string;
  tag_line: string;
  summoner_level: number;
}

interface Props {
  data: PinnedData;
  rankLabel: string;
  inGame: boolean;
  onUnpin: () => void;
}

export function PinnedWidget({ data, rankLabel, inGame, onUnpin }: Props) {
  const { t, tx } = useI18n();
  const name = `${data.game_name}#${data.tag_line}`;
  const level = t("comps.detail.level", { n: data.summoner_level });
  const status = inGame ? tx("Trong trận", "In game", "게임 중") : tx("Phòng chờ", "Lobby", "대기 중");
  const unpin = tx("Bỏ ghim", "Unpin", "고정 해제");

  return (
    <div className="hex-pinned-widget hex-hud-interactive">
      <div className="hex-pinned-name" title={`${name} · ${level} · ${status}`}>
        <span className={`hex-pulse-dot ${inGame ? "hex-pulse-green" : "hex-pulse-off"}`} />
        <span>{name}</span>
      </div>
      {rankLabel && <div className="hex-pinned-rank" title={rankLabel}>{rankLabel}</div>}
      <div className="hex-pinned-status">{level} · {status}</div>
      <button type="button" className="hex-pin-close" onClick={onUnpin} title={unpin} aria-label={unpin}>
        <IconClose size={16} />
      </button>
    </div>
  );
}
