import type { TeamBuilderDataset } from "../../data/teamBuilderData";
import { useI18n } from "../../i18n";

/** Gains smaller than this read as "no difference" and get no line. */
const FIT_SHOWN = 0.05;

/**
 * Marks the champion that should hold an emblem: the free unit on the board that places best
 * with it (see emblemFit). Sits in the frame's bottom-right corner.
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
    const gain = Math.abs(h.fit).toFixed(2);
    const fit =
      h.fit >= FIT_SHOWN
        ? ` · ${t("tb.emblemHolderBetter", { gain })}`
        : h.fit <= -FIT_SHOWN
          ? ` · ${t("tb.emblemHolderWorse", { gain })}`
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
