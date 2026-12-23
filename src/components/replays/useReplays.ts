import { useCallback, useEffect, useState } from "react";
import { tauriInvoke } from "../app/appUtils";
import type { ReplayFile } from "./replayUtils";

/** The recorded videos (null while loading), refreshed when a recording starts or ends. */
export function useReplays() {
  const [replays, setReplays] = useState<ReplayFile[] | null>(null);
  const [recordingPath, setRecordingPath] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [status, list] = await Promise.all([
      tauriInvoke<{ is_recording: boolean; current_file: string | null }>("get_recording_status").catch(() => null),
      tauriInvoke<ReplayFile[]>("list_replays").catch(() => []),
    ]);
    setRecordingPath(status?.is_recording ? status.current_file : null);
    setReplays(Array.isArray(list) ? list : []);
  }, []);

  useEffect(() => {
    void refresh();
    const listener = import("@tauri-apps/api/event")
      .then(({ listen }) => listen("match-recording-changed", () => void refresh()))
      .catch(() => undefined);
    return () => {
      void listener.then((stop) => stop?.());
    };
  }, [refresh]);

  return { replays, recordingPath, refresh };
}
