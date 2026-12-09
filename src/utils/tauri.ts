/** Check if running inside a Tauri WebView. */
export function isTauri(): boolean {
  try {
    return typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__);
  } catch {
    return false;
  }
}
