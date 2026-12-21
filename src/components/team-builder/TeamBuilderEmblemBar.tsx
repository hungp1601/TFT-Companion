import type { BuilderEmblem, TeamBuilderDataset } from "../../data/teamBuilderData";
import { tNow, useI18n } from "../../i18n";
import { CHAMPION_COST_COLORS } from "../../styles/colorTokens";
import { GameTooltip, type TooltipData } from "../GameTooltip";
import { traitTooltipData, useTraitMeta } from "../TraitChip";
import type { TraitLookupMeta } from "../meta-comps/metaCompsUtils";

function emblemTooltip(
  emb: BuilderEmblem,
  dataset: TeamBuilderDataset,
  count: number,
  traitMeta: Record<string, TraitLookupMeta> | null,
): TooltipData {
  const trait = dataset.traits[emb.traitId];
  // The emblem item text only says which trait it grants: add what that trait does.
  const traitDesc = trait
    ? traitTooltipData({ name: trait.name, breakpoints: trait.breakpoints, meta: traitMeta?.[emb.traitId] }).description
    : undefined;
  const holders = dataset.champions
    // allTraits: tiers-less traits (e.g. Beach Pop) are left out of `traits`.
    .filter((u) => (u.allTraits ?? u.traits).includes(emb.traitId))
    .sort((a, b) => a.cost - b.cost)
    .map((u) => ({
      name: u.name,
      icon: u.imageUrl || null,
      color: CHAMPION_COST_COLORS[u.cost] ?? CHAMPION_COST_COLORS[1],
    }));
  const hint = tNow("tb.emblemHint");
  return {
    title: emb.name,
    subtitle: trait
      ? `${trait.name} · ${
          trait.breakpoints.length
            ? tNow("tb.emblemBreakpoints", { list: [...new Set(trait.breakpoints)].join("/") })
            : tNow("tb.emblemScaling")
        }`
      : undefined,
    icon: emb.imageUrl || null,
    badge: count > 0 ? `×${count}` : undefined,
    itemsLabel: holders.length ? tNow("tb.emblemUnits", { trait: trait?.name ?? "" }) : undefined,
    items: holders,
    description: [emb.description, traitDesc, hint].filter(Boolean).join("\n\n"),
  };
}

interface TeamBuilderEmblemBarProps {
  dataset: TeamBuilderDataset;
  emblemTraitIds: string[];
  onAddEmblem: (traitId: string) => void;
  onRemoveEmblem: (traitId: string) => void;
  onClearEmblems: () => void;
}

export function TeamBuilderEmblemBar({
  dataset,
  emblemTraitIds,
  onAddEmblem,
  onRemoveEmblem,
  onClearEmblems,
}: TeamBuilderEmblemBarProps) {
  const { t } = useI18n();
  const traitMeta = useTraitMeta();
  const heading = t("tb.emblemsHeld", { count: emblemTraitIds.length });
  return (
    <div className="tb-emblem-bar">
      <div className="tb-adv-group-title">
        <span title={heading}>{heading}</span>
        {emblemTraitIds.length > 0 && (
          <button type="button" className="tb-btn tb-btn-ghost tb-btn-sm" onClick={onClearEmblems}>
            {t("tb.clearSelection")}
          </button>
        )}
      </div>
      <div className="tb-emblem-grid">
        {dataset.emblems.map((emb) => {
          const count = emblemTraitIds.filter((t) => t === emb.traitId).length;
          const active = count > 0;
          const tip = t("tb.emblemChipTip", {
            name: emb.name,
            count: count > 0 ? ` (×${count})` : "",
          });
          return (
            <GameTooltip key={emb.id} data={emblemTooltip(emb, dataset, count, traitMeta)}>
            <button
              type="button"
              className={`tb-emblem-btn ${active ? "tb-emblem-btn-active" : ""}`}
              aria-pressed={active}
              aria-label={tip}
              onClick={() => onAddEmblem(emb.traitId)}
              onContextMenu={(e) => {
                e.preventDefault();
                onRemoveEmblem(emb.traitId);
              }}
            >
              {emb.imageUrl ? (
                <img src={emb.imageUrl} alt={emb.name} className="tb-emblem-img" loading="lazy" />
              ) : (
                <span style={{ fontSize: 10 }}>{emb.name.slice(0, 3)}</span>
              )}
              {count > 0 && <span className="tb-emblem-count">×{count}</span>}
            </button>
            </GameTooltip>
          );
        })}
      </div>
    </div>
  );
}
