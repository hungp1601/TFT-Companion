import { useEffect, useState, useRef, type ReactNode } from "react";

export interface TooltipItem {
  name: string;
  icon: string | null;
}

export interface TooltipData {
  title: string;
  subtitle?: string;
  badge?: string;
  badgeColor?: string;
  icon?: string | null;
  tags?: string[];
  items?: TooltipItem[];
  description?: string;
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
    const tooltipW = 240;
    const halfW = tooltipW / 2;
    const centerX = Math.max(halfW + 10, Math.min(window.innerWidth - halfW - 10, rect.left + rect.width / 2));
    const above = rect.top > 200 || rect.top > window.innerHeight - rect.bottom;
    const y = above ? rect.top - 8 : rect.bottom + 8;
    setPos({ x: centerX, y, above });
  };

  const handleLeave = () => {
    setPos(null);
  };

  return (
    <div
      ref={triggerRef}
      className="hex-tooltip-wrap"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      {children}
      {pos && (
        <div
          className={`hex-tooltip-box ${pos.above ? "hex-tooltip-above" : "hex-tooltip-below"}`}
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
                    ? { borderColor: data.badgeColor, color: data.badgeColor }
                    : undefined
                }
              >
                {data.badge}
              </span>
            )}
          </div>

          {data.tags && data.tags.length > 0 && (
            <div className="hex-tooltip-tags">
              {data.tags.map((t, i) => (
                <span key={i} className="hex-tooltip-tag">
                  {t}
                </span>
              ))}
            </div>
          )}

          {data.items && data.items.length > 0 && (
            <div className="hex-tooltip-items-row">
              {data.items.map((it, i) =>
                it.icon ? (
                  <img
                    key={i}
                    src={it.icon}
                    alt={it.name}
                    title={it.name}
                    className="hex-tooltip-item-icon"
                  />
                ) : (
                  <span key={i} className="hex-tooltip-tag">
                    {it.name}
                  </span>
                )
              )}
            </div>
          )}

          {data.description && (
            <div className="hex-tooltip-desc">{data.description}</div>
          )}
        </div>
      )}
    </div>
  );
}
