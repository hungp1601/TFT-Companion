import { useI18n } from "../i18n";
import { GameTooltip } from "./GameTooltip";
import { IconClose } from "./icons";
import { CHAMPION_COST_COLORS } from "../styles/colorTokens";
import { useDDragonAssets } from "./meta-comps/metaCompsUtils";

export { CHAMPION_COST_COLORS };

export interface ChampionTileItem {
  name: string;
  icon: string | null;
  /** Item effect text, shown in the item's own hover card. */
  description?: string;
}

export interface ChampionTileProps {
  name: string;
  /** MetaTFT/DDragon apiName (e.g. "DA_Jhin19"); enables the ability section of the tooltip. */
  apiName?: string;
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
  apiName,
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
  const { t } = useI18n();
  const assets = useDDragonAssets();
  const ability = apiName ? assets?.abilities[apiName] : undefined;
  const borderColor = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
  const framePx = size === "sm" ? 30 : 36;
  const tileTitle = stars ? `${name} (${stars}★)` : name;

  const frameContent = imageUrl ? (
    <img src={imageUrl} alt={name} className="hex-champ-img" loading="lazy" />
  ) : (
    <span className="hex-champ-fallback">{name.slice(0, 2)}</span>
  );

  const frame = onClick ? (
    <button
      type="button"
      className={`hex-champ-frame hex-champ-frame-btn ${active ? "hex-champ-frame-active" : ""}`}
      style={{
        borderColor,
        width: framePx,
        height: framePx,
      }}
      onClick={onClick}
      aria-label={tileTitle}
    >
      {frameContent}
    </button>
  ) : (
    <div
      className={`hex-champ-frame ${active ? "hex-champ-frame-active" : ""}`}
      style={{
        borderColor,
        width: framePx,
        height: framePx,
      }}
    >
      {frameContent}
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
          ability,
        }}
      >
        {frame}
      </GameTooltip>

      {onRemove && (
        <button
          type="button"
          className="hex-champ-remove-btn"
          aria-label={t("champ.remove", { name })}
          title={t("champ.remove", { name })}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <IconClose size={9} strokeWidth={3} />
        </button>
      )}

      {items && items.length > 0 && (
        <div className="hex-champ-items">
          {items.slice(0, 3).map((it, idx) =>
            it.icon ? (
              <GameTooltip key={idx} data={{ title: it.name, icon: it.icon, description: it.description }}>
                <img src={it.icon} alt={it.name} className="hex-item-mini" loading="lazy" />
              </GameTooltip>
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
