import { GameTooltip } from "./GameTooltip";

export const CHAMPION_COST_COLORS: Record<number, string> = {
  1: "#6b7280",
  2: "#22c55e",
  3: "#3b82f6",
  4: "#a855f7",
  5: "#eab308",
  6: "#f97316",
};

export interface ChampionTileItem {
  name: string;
  icon: string | null;
}

export interface ChampionTileProps {
  name: string;
  cost?: number;
  imageUrl?: string | null;
  stars?: number;
  items?: ChampionTileItem[];
  subtitle?: string;
  tags?: string[];
  showName?: boolean;
  active?: boolean;
  size?: "sm" | "md";
  onRemove?: () => void;
  onClick?: () => void;
}

export function ChampionTile({
  name,
  cost = 1,
  imageUrl,
  stars,
  items,
  subtitle,
  tags,
  showName = false,
  active = false,
  size = "md",
  onRemove,
  onClick,
}: ChampionTileProps) {
  const borderColor = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
  const framePx = size === "sm" ? 30 : 36;
  const tileTitle = stars ? `${name} (${stars}★)` : name;

  const frame = (
    <div
      className={`hex-champ-frame ${active ? "hex-champ-frame-active" : ""}`}
      style={{
        borderColor,
        width: framePx,
        height: framePx,
        cursor: onClick ? "pointer" : undefined,
      }}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      {imageUrl ? (
        <img src={imageUrl} alt={name} className="hex-champ-img" loading="lazy" />
      ) : (
        <span className="hex-champ-fallback">{name.slice(0, 2)}</span>
      )}
    </div>
  );

  return (
    <div
      className="hex-champ-tile"
      style={{ width: size === "sm" ? 32 : 38 }}
    >
      {typeof stars === "number" && stars > 0 && (
        <div className="hex-match-stars" style={{ color: borderColor }}>
          {"★".repeat(Math.max(1, Math.min(3, stars)))}
        </div>
      )}

      <GameTooltip
        data={{
          title: tileTitle,
          subtitle,
          badge: `${cost}g`,
          badgeColor: borderColor,
          icon: imageUrl ?? null,
          tags,
          items: items && items.length > 0 ? items : undefined,
        }}
      >
        {frame}
      </GameTooltip>

      {onRemove && (
        <button
          type="button"
          className="hex-champ-remove-btn"
          aria-label={`Bỏ ${name}`}
          title={`Bỏ ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      )}

      {items && items.length > 0 && (
        <div className="hex-champ-items">
          {items.slice(0, 3).map((it, idx) =>
            it.icon ? (
              <img
                key={idx}
                src={it.icon}
                alt={it.name}
                className="hex-item-mini"
                loading="lazy"
              />
            ) : null
          )}
        </div>
      )}

      {showName && (
        <span className="hex-champ-name" title={name}>
          {name}
        </span>
      )}
    </div>
  );
}
