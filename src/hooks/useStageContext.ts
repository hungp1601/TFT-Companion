import { useEffect, useState } from "react";
import { invokeCmd } from "../components/meta-comps/metaCompsUtils";
import type { StageContext } from "../components/meta-comps/guideUtils";

export function useStageContext() {
  const [live, setLive] = useState<StageContext | null>(null);
  useEffect(() => {
    let active = true;
    let request = 0;
    const update = async () => {
      const id = ++request;
      const value = await invokeCmd<StageContext | null>("get_stage_context").catch(() => null);
      if (active && request === id) {
        setLive((last) => last?.stage === value?.stage && last?.level === value?.level && last?.hp === value?.hp &&
          last?.streak?.kind === value?.streak?.kind && last?.streak?.count === value?.streak?.count ? last : value);
      }
    };
    const listeners = import("@tauri-apps/api/event").then(({ listen }) => Promise.all([
      listen("round-tracker-updated", update).catch(() => undefined),
      listen("tft-detached", () => {
        request++;
        if (active) setLive(null);
      }).catch(() => undefined),
    ])).catch(() => []);
    void listeners.then(() => { if (active) void update(); });
    return () => {
      active = false;
      void listeners.then((stops) => stops.forEach((stop) => stop?.()));
    };
  }, []);
  return live;
}
