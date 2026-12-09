---
trigger: always_on
---

# Centralized Design Tokens, Colors & Icons

- **Single source of truth for colors ([tokens.css](file:///Users/eddypahm/Desktop/code/HexForge-Companion/src/styles/tokens.css))**:
  - Always use existing CSS custom properties (`--bg-*`, `--border-*`, `--accent*`, `--text-*`, `--status-*`, `--tier-*`) in both `.css` files and `.tsx` inline styles.
  - **No ad-hoc colors outside the token palette**: Do not hardcode raw hex/rgb/rgba colors (e.g. `#c8a84e`, `#4ade80`, `#f87171`, `#0b0e17`) in components or feature stylesheets when a semantic token covers it.
  - When a genuinely new semantic color role is needed, add it to `src/styles/tokens.css` for **both** `:root` (dark) and `:root[data-theme="light"]` (light) first, then reference `var(--...)`.
- **Centralize & reuse SVG icons**:
  - Before writing a new inline `<svg>`, search existing icon components (`src/components/icons.tsx`, `src/components/round-detail/roundDetailUtils.tsx`, `src/components/team-builder/teamBuilderControls.tsx`) and reuse them instead of duplicating SVG markup.
  - Any icon used in `>= 2` components (e.g. copy, check, heart, coin, roll, chevron, close, refresh) MUST live in a shared icon module (`src/components/icons.tsx`) using `viewBox="0 0 24 24"`, `stroke="currentColor"`, `strokeWidth="2"`, and `aria-hidden="true"`.
- **Reuse existing UI assets & utilities**:
  - Check existing shared components and helpers (`ChampionTile`, `GameTooltip`, `hexAssetUrl`, `loadDDragonAssets`, `copyTextToClipboard`) before creating new ones. Never duplicate assets, color maps, or utility functions across features.
