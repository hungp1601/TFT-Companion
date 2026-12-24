import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";

/** Fits closer to 0 than this say nothing worth showing: about 1.6 times the usual habit. */
const FIT_SHOWN = 0.1;

/**
 * Marks the champion that should hold an emblem: the one on the board players most often give
 * it to, and win with (see emblemFit). Sits in the frame's bottom-right corner.
 */
export function EmblemHolderBadge({
  dataset,
  holders,
}: {
  dataset: TeamBuilderDataset;
  holders: Array<{ traitId: string; fit: number }>;
}) {
  const { t } = useI18n();
  if (holders.length === 0) return null;
  const lines = holders.map((h) => {
    const emblem = dataset.emblems.find((e) => e.traitId === h.traitId);
    const name = emblem?.name ?? dataset.traits[h.traitId]?.name ?? h.traitId;
    const fit =
      h.fit >= FIT_SHOWN
        ? ` · ${t("tb.emblemHolderBetter")}`
        : h.fit <= -FIT_SHOWN
          ? ` · ${t("tb.emblemHolderWorse")}`
          : "";
    return { emblem, text: `${t("tb.emblemHolder", { emblem: name })}${fit}` };
  });
  const label = lines.map((l) => l.text).join("\n");
  const icon = lines[0].emblem?.imageUrl;
  return (
    <span className="tb-unit-emblem" title={label} aria-label={label}>
      {icon ? <img src={icon} alt="" /> : "◆"}
      {holders.length > 1 && <span className="tb-unit-emblem-n">{holders.length}</span>}
    </span>
  );
}
