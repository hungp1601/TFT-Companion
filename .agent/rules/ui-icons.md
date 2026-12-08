---
trigger: always_on
---

# UI Icon & Tooltip Convention

- **Prefer icons with tooltips over text-only controls**: For compact UI actions, toggles, badges, and metadata (e.g. expand/collapse, details/hide, copy, refresh, detect, delete, traits), render a crisp icon button or icon chip paired with a clear tooltip (`title`, `aria-label`, or `GameTooltip`) rather than text-only labels.
- **Always create an inline SVG if no icon exists**: Do not fall back to plain text just because an icon asset or icon library entry is missing. Author a clean, minimal inline SVG (matching the existing `14x14` / `24x24` `stroke="currentColor"` `strokeWidth="2"` style) right in the component.
