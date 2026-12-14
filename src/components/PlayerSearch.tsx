import { useState, FormEvent } from "react";
import { useI18n } from "../i18n";
import { isTauri } from "../utils/tauri";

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
  const [riotId, setRiotId] = useState("");
  const [loading, setLoading] = useState(false);

  const handleDetectClient = async () => {
    if (!isTauri() || loading) return;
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
        onError(t("profile.noClient"));
        return;
      }
      const plat = detected.platform || "auto";
      setServer(plat);
      setRiotId(`${detected.game_name}#${detected.tag_line}`);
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
    if (loading) return;
    // Riot IDs are "Name#TAG"; the name may itself contain spaces, so split at the last "#".
    const id = riotId.trim();
    const hash = id.lastIndexOf("#");
    const gn = hash > 0 ? id.slice(0, hash).trim() : "";
    const tl = hash > 0 ? id.slice(hash + 1).trim() : "";
    if (!gn || !tl) {
      onError(t("profile.riotIdInvalid"));
      return;
    }
    setLoading(true);
    onError(null);
    try {
      const player = await invokePlayer(gn, tl, server);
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
      aria-busy={loading}
    >
      <select
        aria-label={t("profile.serverLabel")}
        value={server}
        onChange={(e) => setServer(e.target.value)}
        className="hex-search-select"
      >
        {SERVERS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      <input
        type="text"
        aria-label={t("profile.riotIdPlaceholder")}
        placeholder={t("profile.riotIdPlaceholder")}
        value={riotId}
        onChange={(e) => setRiotId(e.target.value)}
        required
        spellCheck={false}
        autoComplete="off"
        className="hex-search-input hex-search-name"
      />
      <button
        type="submit"
        disabled={loading}
        className="hex-primary-cta hex-btn-nowrap"
      >
        {loading && <span className="hex-spinner" />}
        {t("profile.linkAccount")}
      </button>
      {isTauri() && (
        <button
          type="button"
          onClick={handleDetectClient}
          disabled={loading}
          title={t("profile.detectTip")}
          className="hex-small-btn hex-btn-nowrap"
        >
          {t("profile.detect")}
        </button>
      )}
    </form>
  );
}