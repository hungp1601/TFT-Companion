import type { useDraggable } from "../../hooks/useDraggable";
import { useI18n } from "../../i18n";
import { IconClose, IconGrid, IconMonitor, IconRefresh, IconReset } from "../icons";

interface HeaderProps {
  section: "comps" | "items" | "augments" | "traits";
  version?: string;
  count?: number;
  search: string;
  onSearch: (value: string) => void;
  onRefresh: () => void;
  syncing: boolean;
  status?: { text: string; error?: boolean; detail?: string };
  preview?: boolean;
  compact?: boolean;
  overlay?: { drag: ReturnType<typeof useDraggable>; onClose?: () => void };
}

function SearchIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="m15 15 6 6" />
    </svg>
  );
}

export function MetaPanelHeader({
  section, version, count, search, onSearch, onRefresh, syncing, status, preview, compact, overlay,
}: HeaderProps) {
  const { t, tx } = useI18n();
  const title = t(`${section}.title`);
  const placeholder = t(`${section}.searchPlaceholder`);
  const meta = version ? tx("Phiên bản ", "Patch ") + version : count;
  const action = syncing ? t("action.syncing") : t(section === "comps" ? "action.syncMeta" : "action.refresh");
  const input = (
    <input
      type={overlay ? "text" : "search"}
      aria-label={placeholder}
      title={search || placeholder}
      className="hex-meta-filter"
      placeholder={placeholder}
      value={search}
      onChange={(e) => onSearch(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      autoFocus={!!overlay && section !== "items"}
      style={overlay && section === "items" ? { width: 140 } : undefined}
    />
  );

  return (
    <>
      <div
        className={`hex-meta-header ${overlay ? "hex-drag-handle" : ""} ${overlay?.drag.dragging ? "hex-dragging" : ""}`}
        onPointerDown={overlay?.drag.onPointerDown}
      >
        <h3 className="hex-meta-title">
          <span title={title}>{title}</span>
          {meta != null && <small title={String(meta)}>{overlay ? ` (${meta})` : meta}</small>}
        </h3>
        {!preview && (
          <div className="hex-meta-actions">
            {overlay ? input : !compact && <label className="hex-meta-search"><SearchIcon />{input}</label>}
            {(!overlay || section === "comps") && (
              <button type="button" className="hex-small-btn" onClick={onRefresh} disabled={syncing}
                aria-label={action} title={action}>
                {!overlay && (syncing ? <span className="hex-spinner" /> : <IconRefresh />)}
                <span>{action}</span>
              </button>
            )}
            {overlay?.onClose && (
              <button type="button" className="hex-augment-close" onClick={overlay.onClose}
                aria-label={t("action.close")} title={t("action.close")}>
                <IconClose />
              </button>
            )}
          </div>
        )}
      </div>
      {status && !overlay && (
        <div className={`hex-meta-status ${status.error ? "hex-meta-status-error" : ""}`}
          role={status.error ? "alert" : "status"} title={status.detail ?? status.text}>
          {status.text}
        </div>
      )}
    </>
  );
}

interface MessageProps {
  state: "preview" | "loading" | "error" | "ready";
  error: string;
  empty: string;
  onReset?: () => void;
  overlay?: boolean;
}

export function MetaMessage({ state, error, empty, onReset, overlay }: MessageProps) {
  const { t, tx } = useI18n();
  const message = state === "preview"
    ? tx("Mở ứng dụng HexForge trên máy tính để đồng bộ và xem bảng xếp hạng này. Bạn có thể xem Tộc hệ trong trình duyệt.",
         "Open the HexForge desktop app to sync and view these rankings. Traits are available in the browser.")
    : state === "loading" ? t("meta.loading") : state === "error" ? error : empty;
  if (overlay) return <div className="hex-meta-empty" role="status">{message}</div>;

  return (
    <div className="hex-meta-empty" role={state === "error" ? "alert" : "status"}>
      {state === "loading" ? <span className="hex-spinner" /> :
        state === "preview" ? <IconMonitor size={22} /> : onReset ? <SearchIcon /> : <IconGrid size={20} />}
      <p>{message}</p>
      {onReset && (
        <button type="button" className="hex-filter-pill" onClick={onReset}>
          <IconReset /> {t("comps.resetFilters")}
        </button>
      )}
    </div>
  );
}
