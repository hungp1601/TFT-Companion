import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { isTauri } from "../../utils/tauri";
import type { MetaAugmentRow } from "../MetaAugmentsPanel";
import type { MetaItem } from "../MetaItemsPanel";
import { META_SOURCE_EVENT } from "./metaSource";
import { invokeCmd, setMetaGamePatch, type MetaComp, type SyncMetaResult } from "./metaCompsUtils";

type MetaRows = { comps: MetaComp; items: MetaItem; augments: MetaAugmentRow };
type SyncState =
  | { kind: "idle" | "syncing" }
  | { kind: "success" | "auto"; result: SyncMetaResult }
  | { kind: "error"; message: string };

// Last rows per query, so a panel opens at full height instead of growing once the cache is read.
const lastRows = new Map<string, unknown[]>();

// These rankings read the same local cache and share one sync command. Traits
// have their own remote stats endpoint and do not depend on the desktop app.
export function useMetaRows<K extends keyof MetaRows>(section: K, limit?: number, enabled = true) {
  const { t, tx } = useI18n();
  const rowsKey = `${section}:${limit ?? ""}`;
  const [rows, setRows] = useState<MetaRows[K][]>(() => (lastRows.get(rowsKey) as MetaRows[K][] | undefined) ?? []);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error" | "preview">("loading");
  const [sync, setSync] = useState<SyncState>({ kind: "idle" });
  const request = useRef(0);

  const readCache = useCallback(async () => {
    const id = ++request.current;
    try {
      const data = await invokeCmd<MetaRows[K][]>(`get_meta_${section}`, limit ? { limit } : undefined);
      if (id !== request.current) return;
      lastRows.set(rowsKey, data ?? []);
      setRows(data ?? []);
      setLoadState("ready");
    } catch {
      if (id === request.current) setLoadState(isTauri() ? "error" : "preview");
    }
  }, [section, limit, rowsKey]);

  useEffect(() => {
    if (!enabled) return;
    void readCache();
    let alive = true;
    const listeners = import("@tauri-apps/api/event")
      .then(({ listen }) => Promise.all([
        listen<SyncMetaResult>("meta-data-synced", ({ payload }) => {
          if (!alive) return;
          setSync((current) => current.kind === "syncing" ? current : { kind: "auto", result: payload });
          void readCache();
        }),
        listen(META_SOURCE_EVENT, () => {
          if (alive) void readCache();
        }),
      ]))
      .catch(() => []);
    return () => {
      alive = false;
      request.current++;
      void listeners.then((stops) => stops.forEach((stop) => stop()));
    };
  }, [readCache, enabled]);

  const refresh = async () => {
    setSync({ kind: "syncing" });
    try {
      const result = await invokeCmd<SyncMetaResult>("sync_meta_data");
      setMetaGamePatch(result.game_patch);
      await readCache();
      setSync({ kind: "success", result });
    } catch (e) {
      setSync({ kind: "error", message: String(e) });
    }
  };

  const syncing = sync.kind === "syncing";
  const result = "result" in sync ? sync.result : null;
  const status = () => {
    if (loadState === "error" && rows.length) {
      const text = section === "comps" ? t("comps.loadFailed", { action: t("action.syncMeta") }) : t("meta.loadFailed");
      return { error: true, text };
    }
    if (sync.kind === "error") return { error: true, text: t("meta.syncFailed", { err: sync.message }) };
    // The native command resolves even when a subset of sources failed.
    if (result?.errors?.length) {
      return {
        error: true,
        text: tx("Một số dữ liệu chưa được cập nhật.", "Some data could not be updated.", "일부 데이터를 업데이트하지 못했습니다."),
        detail: result.errors.join("\n"),
      };
    }
    if (result && section === "comps" && loadState === "ready") {
      return {
        text: t(sync.kind === "auto" ? "meta.autoSynced" : "meta.synced", {
          comps: result.comps_synced, augments: result.augments_synced, set: result.tft_set,
        }),
      };
    }
  };
  const state = rows.length ? "ready" : syncing ? "loading" : loadState;
  return { rows, loadState: state, refresh, syncing, status: status() };
}
