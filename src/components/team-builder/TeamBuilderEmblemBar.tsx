import type { TeamBuilderDataset } from "../../data/teamBuilderData";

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
            <button
              key={emb.id}
              type="button"
              className={`tb-emblem-btn ${active ? "tb-emblem-btn-active" : ""}`}
              aria-pressed={active}
              aria-label={tip}
              title={tip}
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
              {count > 1 && <span className="tb-emblem-count">×{count}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
