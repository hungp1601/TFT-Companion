import { useState, FormEvent } from "react";
import { useI18n } from "../i18n";

interface PlayerInfo {
  puuid: string;
  game_name: string;
  tag_line: string;
  summoner_level: number;
  summoner_id: string;
  platform?: string;
}

interface Props {
  onPlayerResolved: (player: PlayerInfo, platform: string) => void;
  onError: (error: string | null) => void;
}

/** Check if running inside Tauri WebView */
function isTauri(): boolean {
  try {
    return !!(window as any).__TAURI_INTERNALS__;
  } catch {
    return false;
  }
}

/** Proxy URL for browser mode — uses current host */
const PROXY_URL = window.location.origin;

/** Tauri invoke wrapper — gracefully falls back to HTTP proxy in browser */
async function invokePlayer(
  gameName: string,
  tagLine: string,
  platform: string
): Promise<PlayerInfo> {
  if (isTauri()) {
    // Running inside Tauri — use native IPC
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<PlayerInfo>("resolve_player", {
      gameName,
      tagLine: tagLine.replace(/^#/, ""),
      platform,
    });
  }

  // Running in browser — use HTTP proxy
  const res = await fetch(`${PROXY_URL}/api/resolve-player`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ gameName, tagLine: tagLine.replace(/^#/, ""), platform }),
  });
  const contentType = res.headers.get("content-type") || "";
  if (!res.ok || contentType.includes("text/html")) {
    const text = await res.text();
    throw new Error(text.startsWith("<") ? `Server error (status ${res.status})` : text);
  }
  return res.json();
}

const SERVERS = [
  { id: "auto", label: "Auto" },
  { id: "vn2", label: "VN2" },
  { id: "kr", label: "KR" },
  { id: "sg2", label: "SG2" },
  { id: "tw2", label: "TW2" },
  { id: "na1", label: "NA1" },
  { id: "euw1", label: "EUW1" },
  { id: "eun1", label: "EUN1" },
  { id: "jp1", label: "JP1" },
  { id: "oc1", label: "OC1" },
  { id: "br1", label: "BR1" },
];

export function PlayerSearch({ onPlayerResolved, onError }: Props) {
  const { t } = useI18n();
  const [server, setServer] = useState("auto");
  const [gameName, setGameName] = useState("");
  const [tagLine, setTagLine] = useState("");
  const [loading, setLoading] = useState(false);

  const handleDetectClient = async () => {
    if (!isTauri()) return;
    setLoading(true);
    onError(null);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const detected = await invoke<{
        game_name: string;
        tag_line: string;
        platform?: string | null;
      } | null>("detect_client_player");
      if (!detected) {
        onError("League/TFT Client not detected. Open the game client first.");
        return;
      }
      const plat = detected.platform || "auto";
      setServer(plat);
      setGameName(detected.game_name);
      setTagLine(detected.tag_line);
      const player = await invokePlayer(detected.game_name, detected.tag_line, plat);
      onPlayerResolved(player, player.platform || plat);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    onError(null);
    try {
      const player = await invokePlayer(
        gameName.trim(),
        tagLine.trim(),
        server
      );
      onPlayerResolved(player, player.platform || server);
    } catch (err) {
      onError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="hex-hud-interactive hex-player-search-form"
    >
      <select
        aria-label={t("profile.serverLabel")}
        value={server}
        onChange={(e) => setServer(e.target.value)}
        className="hex-search-select"
      >
        {SERVERS.map((s) => (
          <option key={s.id} value={s.id} style={{ background: "#111624", color: "#f1f5f9" }}>
            {s.label}
          </option>
        ))}
      </select>
      <input
        type="text"
        aria-label={t("profile.gameNamePlaceholder")}
        placeholder={t("profile.gameNamePlaceholder")}
        value={gameName}
        onChange={(e) => setGameName(e.target.value)}
        required
        className="hex-search-input hex-search-name"
      />
      <input
        type="text"
        aria-label={t("profile.tagPlaceholder")}
        placeholder={t("profile.tagPlaceholder")}
        value={tagLine}
        onChange={(e) => setTagLine(e.target.value)}
        required
        className="hex-search-input hex-search-tag"
      />
      <button
        type="submit"
        disabled={loading}
        className="hex-primary-cta hex-btn-nowrap"
        style={{ cursor: loading ? "wait" : "pointer" }}
      >
        {loading ? "..." : t("profile.linkAccount")}
      </button>
      {isTauri() && (
        <button
          type="button"
          onClick={handleDetectClient}
          disabled={loading}
          title="Auto-detect from running LoL/TFT Client"
          className="hex-small-btn hex-btn-nowrap"
          style={{ cursor: loading ? "wait" : "pointer" }}
        >
          Detect
        </button>
      )}
    </form>
  );
}