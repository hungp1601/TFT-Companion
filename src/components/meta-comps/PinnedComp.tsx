import { useDraggable } from "../../hooks/useDraggable";
import { useI18n } from "../../i18n";
import { IconClose, IconPin } from "../icons";
import { CompLineup, compItems } from "./MetaCompRow";
import { compKey, setPinnedComp } from "./compPin";
import { compName, useDDragonAssets } from "./metaCompsUtils";
import { useMetaRows } from "./useMetaRows";

export function PinnedComp({ pin, hidden }: { pin: string; hidden: boolean }) {
  const { t } = useI18n();
  const { rows, loadState } = useMetaRows("comps", 100);
  const assets = useDDragonAssets();
  const drag = useDraggable(true, { x: 14, y: 58 });
  const comp = rows.find((row) => compKey(row) === pin);
  const title = comp ? compName(comp, assets) : t("comps.pinned");
  const unpin = comp ? t("comps.unpin", { name: title }) : t("comps.clearPin");

  if (hidden || loadState === "loading") return null;

  return (
    <aside
      className="hex-pinned-comp"
      aria-label={t("comps.pinned")}
      style={{
        left: drag.pos.x,
        top: drag.pos.y,
        transform: `translate(min(0px, calc(100vw - ${drag.pos.x}px - 100%)), min(0px, calc(100vh - ${drag.pos.y}px - 100%)))`,
      }}
    >
      {/* Only the grip and close button take input. The lineup passes clicks through to TFT. */}
      <header className="hex-hud-interactive hex-drag-handle" onPointerDown={drag.onPointerDown}>
        <IconPin />
        <strong title={title}>{title}</strong>
        <button type="button" title={unpin} aria-label={unpin} onClick={() => setPinnedComp(null)}>
          <IconClose />
        </button>
      </header>
      {comp ? (
        <CompLineup comp={comp} assets={assets} unitItems={compItems(comp)} />
      ) : (
        <p>{loadState === "error" ? t("meta.loadFailed") : t("comps.unavailable")}</p>
      )}
    </aside>
  );
}
