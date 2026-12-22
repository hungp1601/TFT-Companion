import { useEffect, useLayoutEffect, useState, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { StatText } from "./StatText";
import { hexAssetUrl, useDDragonAssets } from "./meta-comps/metaCompsUtils";

export interface TooltipItem {
  name: string;
  icon: string | null;
  /** Border colour, e.g. a champion's cost colour. */
  color?: string;
}

export interface TooltipAbility {
  name: string;
  desc: string;
  icon: string | null;
  mana?: number;
  initialMana?: number;
}

export interface TooltipData {
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  icon?: string | null;
  tags?: string[];
  items?: TooltipItem[];
  /** Label before the items row (e.g. "Top users:"); the row moves below the description. */
  itemsLabel?: string;
  description?: string;
  ability?: TooltipAbility;
}

/**
 * Tag chips; a tag that names a trait (display name or api name) gets its icon. Mounted only
 * while the tooltip is open, so the shared asset cache is read on hover, not per trigger.
 */
function TooltipTags({ tags }: { tags: string[] }) {
  const assets = useDDragonAssets();
  const iconFor = (tag: string): string | null => {
    if (!assets) return null;
    const direct = assets.traits[tag];
    const hit = direct ?? Object.values(assets.traits).find((tr) => tr?.name === tag);
    return hit?.image?.full ? hexAssetUrl(assets.version, "tft-trait", hit.image.full) : null;
  };
  return (
    <div className="hex-tooltip-tags">
      {tags.map((t, i) => {
        const icon = iconFor(t);
        return (
          <span key={i} className="hex-tooltip-tag">
            {icon && (
              <span className="hex-tooltip-tag-icon">
                <img src={icon} alt="" />
              </span>
            )}
            {assets?.traits[t]?.name ?? t}
          </span>
        );
      })}
    </div>
  );
}

export function GameTooltip({
  data,
  children,
}: {
  data: TooltipData;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ x: number; y: number; above: boolean } | null>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  // Its height is only known once drawn: before paint, move a card that would leave the window
  // to the other side, or slide it back in when neither side has room.
  useLayoutEffect(() => {
    if (!pos || !boxRef.current || !triggerRef.current) return;
    const height = boxRef.current.offsetHeight;
    const trigger = triggerRef.current.getBoundingClientRect();
    const roomAbove = trigger.top - 16;
    const roomBelow = window.innerHeight - trigger.bottom - 16;
    if (height <= (pos.above ? roomAbove : roomBelow)) return;
    const above = height <= roomAbove || (height > roomBelow && roomAbove > roomBelow);
    const y = above
      ? Math.max(trigger.top - 8, height + 8)
      : Math.max(8, Math.min(trigger.bottom + 8, window.innerHeight - height - 8));
    if (above !== pos.above || y !== pos.y) setPos({ ...pos, above, y });
  }, [pos]);

  useEffect(() => {
    if (!pos) return;
    const onScroll = () => setPos(null);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, [pos]);

  const handleEnter = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipW = data.ability ? 300 : 240;
    const halfW = tooltipW / 2;
    const centerX = Math.max(halfW + 10, Math.min(window.innerWidth - halfW - 10, rect.left + rect.width / 2));
    const above = rect.top > 200 || rect.top > window.innerHeight - rect.bottom;
    const y = above ? rect.top - 8 : rect.bottom + 8;
    setPos({ x: centerX, y, above });
  };

  const handleLeave = () => {
    setPos(null);
  };

  // A nested tooltip (e.g. a recipe component inside an item row) takes over: hide this one
  // while the pointer is inside it, and come back when the pointer returns to our own area.
  const handleOver = (e: MouseEvent) => {
    const owner = (e.target as Element).closest(".hex-tooltip-wrap");
    if (owner && owner !== triggerRef.current) {
      if (pos) setPos(null);
    } else if (!pos) {
      handleEnter();
    }
  };

  const itemsRow = data.items && data.items.length > 0 && (
    <div className="hex-tooltip-items-row">
      {data.itemsLabel && <span className="hex-tooltip-items-label">{data.itemsLabel}</span>}
      {data.items.map((it, i) =>
        it.icon ? (
          <img
            key={i}
            src={it.icon}
            alt={it.name}
            title={it.name}
            className="hex-tooltip-item-icon"
            style={it.color ? { borderColor: it.color } : undefined}
          />
        ) : (
          <span key={i} className="hex-tooltip-tag">
            {it.name}
          </span>
        )
      )}
    </div>
  );

  return (
    <div
      ref={triggerRef}
      className="hex-tooltip-wrap"
      onMouseEnter={handleEnter}
      onMouseOver={handleOver}
      onMouseLeave={handleLeave}
    >
      {children}
      {pos && createPortal(
        <div
          ref={boxRef}
          className={`hex-tooltip-box ${pos.above ? "hex-tooltip-above" : "hex-tooltip-below"} ${
            data.ability ? "hex-tooltip-wide" : ""
          }`}
          style={{ left: pos.x, top: pos.y }}
          role="tooltip"
        >
          <div className="hex-tooltip-head">
            {data.icon && (
              <img src={data.icon} alt="" className="hex-tooltip-icon" />
            )}
            <div className="hex-tooltip-titles">
              <div className="hex-tooltip-title">{data.title}</div>
              {data.subtitle && (
                <div className="hex-tooltip-sub">{data.subtitle}</div>
              )}
            </div>
            {data.badge && (
              <span
                className="hex-tooltip-badge"
                style={
                  data.badgeColor
                    ? { borderColor: data.badgeColor, color: `color-mix(in srgb, ${data.badgeColor} var(--tier-ink-mix), var(--text-primary))` }
                    : undefined
                }
              >
                {data.badge}
              </span>
            )}
          </div>

          {data.tags && data.tags.length > 0 && <TooltipTags tags={data.tags} />}

          {!data.itemsLabel && itemsRow}

          {data.ability && (
            <div className="hex-tooltip-ability">
              <div className="hex-tooltip-ability-head">
                {data.ability.icon && (
                  <img src={data.ability.icon} alt="" className="hex-tooltip-ability-icon" />
                )}
                <span className="hex-tooltip-ability-name">{data.ability.name}</span>
                {typeof data.ability.mana === "number" && data.ability.mana > 0 && (
                  <span className="hex-tooltip-ability-mana">
                    {data.ability.initialMana ?? 0}/{data.ability.mana}
                  </span>
                )}
              </div>
              <div className="hex-tooltip-ability-desc"><StatText text={data.ability.desc} /></div>
            </div>
          )}

          {data.description && (
            <div className="hex-tooltip-desc"><StatText text={data.description} /></div>
          )}

          {data.itemsLabel && itemsRow}
        </div>,
        // On the body: a fixed box inside a transformed ancestor (OverlayScroll) would be
        // placed and clipped by that ancestor instead of the viewport.
        document.body,
      )}
    </div>
  );
}
