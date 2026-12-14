import { useEffect, useState, type ReactNode } from "react";
import { tNow } from "../i18n";
import { GameTooltip, type TooltipData } from "./GameTooltip";
import { loadDDragonAssets, stripTags, type TraitLookupMeta } from "./meta-comps/metaCompsUtils";
import "../styles/team-builder.scss";

/**
 * Trait badge following the Team Builder trait guideline: `tb-trait-chip` tinted by the
 * MetaTFT effect style (1 bronze, 3 silver, 4 gold, 5 prismatic, 6 unique).
 * `style` 0 renders the inactive look.
 */
export function traitStyleSuffix(style: number): string {
  if (style <= 0) return "off";
  if (style >= 6) return "6";
  if (style >= 5) return "5";
  if (style === 4) return "4";
  if (style >= 2) return "3";
  return "1";
}

/** MetaTFT trait descriptions (already cleaned up), loaded once and shared through the asset cache. */
export function useTraitMeta(): Record<string, TraitLookupMeta> | null {
  const [meta, setMeta] = useState<Record<string, TraitLookupMeta> | null>(null);
  useEffect(() => {
    let alive = true;
    loadDDragonAssets()
      .then((a) => {
        if (alive) setMeta(a.traitMeta);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return meta;
}

/** Keep the DDragon text when the MetaTFT trait lookup has nothing for this trait. */
export function withFallbackDesc(data: TooltipData, html?: string): TooltipData {
  return data.description || !html ? data : { ...data, description: stripTags(html) || undefined };
}

/**
 * Tooltip for a trait: breakpoints, base description and every tier's effect, with the tier
 * reached at `count` marked. Works without `meta` (name and breakpoints only).
 */
export function traitTooltipData({
  name,
  iconUrl,
  count,
  breakpoints,
  meta,
  extra,
}: {
  name: string;
  iconUrl?: string | null;
  /** Champions (plus emblems) counted for the trait; omit to mark no tier. */
  count?: number;
  breakpoints?: number[];
  meta?: TraitLookupMeta | null;
  /** Extra line appended at the end (e.g. emblem usage). */
  extra?: string;
}): TooltipData {
  const effects = (meta?.effects ?? []).filter((e) => e.minUnits > 0);
  const bps = breakpoints?.length ? breakpoints : effects.map((e) => e.minUnits);
  let reached = -1;
  if (count !== undefined) for (let i = 0; i < bps.length; i++) if (count >= bps[i]) reached = i;

  const parts: string[] = [];
  if (meta?.desc) parts.push(meta.desc);
  const tierLines = effects
    .map((e, i) => {
      const text = e.desc?.replace(/^\(?\d+\)\s*/, "").trim();
      return text ? `${i === reached ? "▶ " : ""}(${e.minUnits}) ${text}` : "";
    })
    .filter(Boolean);
  if (tierLines.length) parts.push(tierLines.join("\n"));
  if (meta?.scaling) {
    parts.push(tNow("trait.scalingNote"));
  }
  if (extra) parts.push(extra);

  return {
    title: name,
    subtitle: bps.length
      ? tNow("trait.breakpoints", { list: bps.map((b, i) => (i === reached ? `[${b}]` : String(b))).join(" / ") })
      : undefined,
    icon: iconUrl ?? null,
    badge: count !== undefined ? String(count) : undefined,
    description: parts.join("\n\n") || undefined,
  };
}

export function TraitChip({
  iconUrl,
  count,
  name,
  style,
  title,
  tooltip,
  children,
}: {
  iconUrl?: string | null;
  count?: number | string;
  name?: string;
  style: number;
  title?: string;
  /** Rich hover card; replaces the plain `title` when given. */
  tooltip?: TooltipData;
  children?: ReactNode;
}) {
  const chip = (
    <span
      className={`tb-trait-chip tb-trait-style-${traitStyleSuffix(style)}`}
      title={tooltip ? undefined : title}
    >
      {iconUrl && <img src={iconUrl} alt="" className="tb-trait-icon" loading="lazy" />}
      {count !== undefined && <span className="tb-trait-count">{count}</span>}
      {name && <span>{name}</span>}
      {children}
    </span>
  );
  return tooltip ? <GameTooltip data={tooltip}>{chip}</GameTooltip> : chip;
}
