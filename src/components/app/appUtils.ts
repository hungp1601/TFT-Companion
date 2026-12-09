import { isTauri } from "../../utils/tauri";
export { isTauri };

export type DashboardTab = "comps" | "builder" | "items" | "augments" | "profile" | "settings";

export interface PlayerInfo {
  puuid: string;
  game_name: string;
  tag_line: string;
  summoner_level: number;
  summoner_id: string;
  profile_icon_id?: number;
  platform?: string;
}

export interface RankInfo {
  tier?: string;
  rank?: string;
  league_points?: number;
  queue_type?: string;
}

export interface FollowedProfile {
  game_name: string;
  tag_line: string;
  platform: string;
  puuid: string;
  summoner_level: number;
  profile_icon_id: number;
}

export const FOLLOWED_LS_KEY = "hexforge_followed_profile";

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<T>(cmd, args);
    } catch (err) {
      console.error(`[HexForge] IPC error in ${cmd}:`, err);
      try {
        await invoke("log_error", { cmd, err: String(err) });
      } catch {}
      throw err;
    }
  }
  const res = await fetch(`${window.location.origin}/api/${cmd.replace(/_/g, "-")}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args || {}),
  });
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || contentType.includes("text/html")) {
    const text = await res.text();
    throw new Error(text.startsWith("<") ? `Server returned HTML (status ${res.status})` : text);
  }
  return res.json();
}
