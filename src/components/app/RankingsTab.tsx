import { useState } from "react";
import { useI18n } from "../../i18n";
import { handleTabKeyDown } from "./handleTabKeyDown";
import { IconChampion, IconGrid, IconHexagon, IconSword, IconUsers } from "../icons";
import { MetaAugmentsPanel } from "../MetaAugmentsPanel";
import { MetaCompsPanel } from "../MetaCompsPanel";
import { MetaItemsPanel } from "../MetaItemsPanel";
import { MetaTraitsPanel } from "../MetaTraitsPanel";
import { MetaUnitsPanel } from "../MetaUnitsPanel";

const sections = [
  { id: "comps", Icon: IconUsers, Panel: MetaCompsPanel },
  { id: "items", Icon: IconSword, Panel: MetaItemsPanel },
  { id: "augments", Icon: IconHexagon, Panel: MetaAugmentsPanel },
  { id: "units", Icon: IconChampion, Panel: MetaUnitsPanel },
  { id: "traits", Icon: IconGrid, Panel: MetaTraitsPanel },
] as const;

// Survives switching to another top-level tab and back.
let savedIndex = 0;

export function RankingsTab() {
  const { t } = useI18n();
  const [active, setActive] = useState(savedIndex);
  const { id, Panel } = sections[active];

  return (
    <div className="hex-tab-pane hex-rankings">
      <div className="hex-rankings-tabs" role="tablist" aria-label={t("nav.rankings")}>
        {sections.map(({ id, Icon }, index) => {
          const label = t(`nav.${id}`);
          return (
            <button
              key={id}
              id={`rankings-${id}`}
              type="button"
              role="tab"
              tabIndex={active === index ? 0 : -1}
              aria-selected={active === index}
              aria-controls="rankings-panel"
              title={label}
              onClick={() => {
                savedIndex = index;
                setActive(index);
              }}
              onKeyDown={handleTabKeyDown}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
      <div id="rankings-panel" role="tabpanel" aria-labelledby={`rankings-${id}`}>
        <Panel />
      </div>
    </div>
  );
}
