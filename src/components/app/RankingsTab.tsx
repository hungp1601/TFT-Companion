import { useState } from "react";
import { useI18n } from "../../i18n";
import { handleTabKeyDown } from "./handleTabKeyDown";
import { IconChampion, IconGrid, IconHexagon, IconSword, IconUsers } from "../icons";
import { MetaAugmentsPanel } from "../MetaAugmentsPanel";
import { MetaCompsPanel } from "../MetaCompsPanel";
import { MetaItemsPanel } from "../MetaItemsPanel";
import { MetaTraitsPanel } from "../MetaTraitsPanel";
import { MetaUnitsPanel } from "../MetaUnitsPanel";
import { useMetaSource } from "../meta-comps/metaSource";
import { BASE_PLATFORM, type PlatformSection } from "../../config/platforms";

const sections = [
  { id: "comps", Icon: IconUsers, Panel: MetaCompsPanel },
  { id: "items", Icon: IconSword, Panel: MetaItemsPanel },
  { id: "augments", Icon: IconHexagon, Panel: MetaAugmentsPanel },
  { id: "units", Icon: IconChampion, Panel: MetaUnitsPanel },
  { id: "traits", Icon: IconGrid, Panel: MetaTraitsPanel },
] as const;

// Survives switching to another top-level tab and back.
let savedId: PlatformSection = "comps";

export function RankingsTab() {
  const { t } = useI18n();
  const { platforms, selected } = useMetaSource();
  // A tab needs a platform that covers it (see config/platforms.json).
  const shown = sections.filter((s) => platforms.some((p) => p.sections[s.id].enabled));
  const [active, setActive] = useState(savedId);
  const { id, Panel } = shown.find((s) => s.id === active) ?? shown[0] ?? sections[0];
  const picked = platforms.find((p) => p.id === selected);
  const base = platforms.find((p) => p.id === BASE_PLATFORM);

  return (
    <div className="hex-tab-pane hex-rankings">
      <div className="hex-rankings-tabs" role="tablist" aria-label={t("nav.rankings")}>
        {shown.map(({ id: tab, Icon }) => {
          const label = t(`nav.${tab}`);
          return (
            <button
              key={tab}
              id={`rankings-${tab}`}
              type="button"
              role="tab"
              tabIndex={id === tab ? 0 : -1}
              aria-selected={id === tab}
              aria-controls="rankings-panel"
              title={label}
              onClick={() => {
                savedId = tab;
                setActive(tab);
              }}
              onKeyDown={handleTabKeyDown}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
      {picked && base && !picked.sections[id].enabled && (
        <p className="hex-rankings-note">{t("source.fallback", { name: picked.name, base: base.name })}</p>
      )}
      <div id="rankings-panel" role="tabpanel" aria-labelledby={`rankings-${id}`}>
        <Panel />
      </div>
    </div>
  );
}
