import { useI18n } from "../../i18n";
import { IconSelect } from "../IconSelect";
import { IconClock, IconRankings } from "../icons";
import { useMetaSample } from "./metaSample";
import { RANK_FLOORS, UNIT_STAT_DAYS, type RankFloor } from "./unitStats";

export function useRankLabel() {
  const { t } = useI18n();
  return (r: RankFloor) => (r === "IRON" ? t("sample.rankAll") : `${t(`sample.rank.${r}`)}+`);
}

/** Ranked crest, as the profile rank card shows it. */
export function RankCrest({ rank, size = 18 }: { rank: RankFloor; size?: number }) {
  if (rank === "IRON") return <IconRankings size={size - 2} />;
  return (
    <img
      src={`https://cdn.metatft.com/file/metatft/ranks/${rank.toLowerCase()}.png`}
      alt=""
      width={size}
      height={size}
      className="hex-sample-crest"
      loading="lazy"
    />
  );
}

/** Rank + day-window pickers shared by the Rankings tabs (see metaSample.ts). */
export function MetaSampleFilter() {
  const { t } = useI18n();
  const { sample, syncing, setSample } = useMetaSample();
  const rankLabel = useRankLabel();
  const busy = syncing ? ` · ${t("sample.syncing")}` : "";

  return (
    <>
      <IconSelect
        value={sample.rank}
        onChange={(rank) => setSample({ ...sample, rank })}
        ariaLabel={t("sample.rankLabel")}
        title={t("sample.rankLabel") + busy}
        busy={syncing}
        options={RANK_FLOORS.map((r) => ({ value: r, label: rankLabel(r), icon: <RankCrest rank={r} /> }))}
      />
      <IconSelect
        value={sample.days}
        onChange={(days) => setSample({ ...sample, days })}
        ariaLabel={t("sample.daysLabel")}
        title={t("sample.daysLabel") + busy}
        busy={syncing}
        options={UNIT_STAT_DAYS.map((d) => ({ value: d, label: t("sample.daysN", { n: d }), icon: <IconClock size={14} /> }))}
      />
    </>
  );
}
