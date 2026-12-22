/**
 * Switches the theme as one picture. Left alone, controls with a colour transition fade while
 * everything else snaps, and the switch looks patchy. The dashboard cross-fades where the webview
 * supports it; the overlay just switches, since a full-window fade over the game costs frames.
 */
export function applyTheme(theme: "light" | "dark") {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  const first = !root.dataset.theme;
  const swap = () => {
    root.dataset.themeSwitching = "";
    root.dataset.theme = theme;
    // Resolve the new colours while transitions are off, or they would start afterwards.
    void getComputedStyle(root).color;
    requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.themeSwitching));
  };
  const fade =
    !first &&
    "startViewTransition" in document &&
    document.querySelector(".dashboard-view") !== null &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!fade) return swap();
  // A second switch during the fade skips the first one, which rejects its `ready`.
  document.startViewTransition(swap).ready.catch(() => {});
}
