import type { HTMLAttributes } from "react";

/** Clamp to 1–8: each placement has its own color token (--place-1 … --place-8). */
export function placementTone(placement: number): number {
  return Math.min(8, Math.max(1, Math.round(placement) || 8));
}

/**
 * Placement chip. `tile` is a square number (history grids), `pill` reads "#4" (match rows).
 */
export function PlacementBadge({
  placement,
  variant = "tile",
  highlighted = false,
  className = "",
  ...rest
}: {
  placement: number;
  variant?: "tile" | "pill";
  highlighted?: boolean;
} & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={`hex-place hex-place-${variant} hex-place-${placementTone(placement)} ${
        highlighted ? "hex-place-highlight" : ""
      } ${className}`}
      {...rest}
    >
      {variant === "pill" ? `#${placement}` : placement}
    </span>
  );
}
