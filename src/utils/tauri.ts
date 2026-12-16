/** Check if running inside a Tauri WebView. */
export function isTauri(): boolean {
  try {
    return typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);
  } catch {
    return false;
  }
}

/** True in the macOS in-game HUD window (label "overlay"), where the web view draws slowly over fullscreen TFT. */
export function isMacOverlayWindow(): boolean {
  if (!isTauri() || !/Mac/i.test(navigator.platform)) return false;
  const label = (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label;
  return label === "overlay";
}
