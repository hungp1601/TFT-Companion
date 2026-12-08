/**
 * Seasonal / Set-specific Feature Flags
 *
 * When TFT rotates to a new Set, flip `enabled` to `false` (or set
 * `VITE_ENABLE_TEAM_BUILDER=false` in `.env`) to cleanly hide the
 * Team Builder menu tab in both Dashboard and Overlay.
 *
 * You can also disable individual seasonal modes (e.g. Smeech or Collab)
 * while keeping others active.
 */

export type BuilderModeKey = "smeech" | "ladder" | "collab";

const envFlag = import.meta.env.VITE_ENABLE_TEAM_BUILDER;

export const FEATURES = {
  teamBuilder: {
    /** Master switch for Dashboard tab + Overlay quick-bar tab */
    enabled: envFlag !== "false",
    /** Target TFT Set this builder data is built for */
    tftSet: "TFTSet19",
    /** Per-mode switches (only used when `enabled` is true) */
    modes: {
      smeech: true,
      ladder: true,
      collab: true,
    } as Record<BuilderModeKey, boolean>,
  },
} as const;

export function getEnabledBuilderModes(): BuilderModeKey[] {
  if (!FEATURES.teamBuilder.enabled) return [];
  return (["smeech", "ladder", "collab"] as const).filter(
    (m) => FEATURES.teamBuilder.modes[m]
  );
}

export function isTeamBuilderEnabled(): boolean {
  return getEnabledBuilderModes().length > 0;
}
