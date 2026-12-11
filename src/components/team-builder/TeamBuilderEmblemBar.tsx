import type { BuilderEmblem, TeamBuilderDataset } from "../../data/teamBuilderData";
import { GameTooltip, type TooltipData } from "../GameTooltip";

function emblemTooltip(emb: BuilderEmblem, dataset: TeamBuilderDataset, count: number): TooltipData {
  const trait = dataset.traits[emb.traitId];
  const holders = dataset.champions
    // allTraits: tiers-less traits (e.g. Beach Pop) are left out of `traits`.
    .filter((u) => (u.allTraits ?? u.traits).includes(emb.traitId))
    .sort((a, b) => a.cost - b.cost)
    .map((u) => u.name);
  const hint = "Chuột trái: +1 · Chuột phải: −1";
  return {
    title: emb.name,
    subtitle: trait
      ? `${trait.name} · ${
          trait.breakpoints.length
            ? `Mốc ${[...new Set(trait.breakpoints)].join("/")}`
            : "Không có mốc, mạnh dần theo số tướng"
        }`
      : undefined,
    icon: emb.imageUrl || null,
    badge: count > 0 ? `×${count}` : undefined,
    tags: holders.length ? holders : undefined,
    description: emb.description ? `${emb.description}\n\n${hint}` : hint,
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
  return (
    <div className="tb-emblem-bar">
      <div className="tb-adv-group-title" style={{ marginBottom: 0 }}>
        <span>Ấn / Lõi tộc hệ đang cầm ({emblemTraitIds.length})</span>
        {emblemTraitIds.length > 0 && (
          <button type="button" className="tb-btn tb-btn-ghost tb-btn-sm" onClick={onClearEmblems}>
            Bỏ chọn
          </button>
        )}
      </div>
      <div className="tb-emblem-grid">
        {dataset.emblems.map((emb) => {
          const count = emblemTraitIds.filter((t) => t === emb.traitId).length;
          const active = count > 0;
          const tip = `${emb.name}${count > 0 ? ` (×${count})` : ""} — Chuột trái: +1 · Chuột phải: -1`;
          return (
            <GameTooltip key={emb.id} data={emblemTooltip(emb, dataset, count)}>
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
