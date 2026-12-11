import { useState } from "react";
import { useI18n } from "../../i18n";
import { MetaAugmentsPanel } from "../MetaAugmentsPanel";
import { MetaCompsPanel } from "../MetaCompsPanel";
import { MetaItemsPanel } from "../MetaItemsPanel";
import { MetaTraitsPanel } from "../MetaTraitsPanel";

type RankingsSection = "comps" | "items" | "augments" | "traits";

// Survives switching to another top-level tab and back.
let savedSection: RankingsSection = "comps";

export function RankingsTab() {
  const { t } = useI18n();
  const [section, setSection] = useState<RankingsSection>(savedSection);

  const sections: { id: RankingsSection; label: string }[] = [
    { id: "comps", label: t("nav.comps") },
    { id: "items", label: t("nav.items") },
    { id: "augments", label: t("nav.augments") },
    { id: "traits", label: t("nav.traits") },
  ];

  return (
    <div className="hex-tab-pane hex-rankings">
      <div className="hex-item-type-tabs hex-rankings-tabs" role="tablist" aria-label={t("nav.rankings")}>
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            className={`hex-type-tab ${section === s.id ? "hex-type-tab-active" : ""}`}
            onClick={() => {
              savedSection = s.id;
              setSection(s.id);
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
      {section === "comps" && <MetaCompsPanel />}
      {section === "items" && <MetaItemsPanel />}
      {section === "augments" && <MetaAugmentsPanel />}
      {section === "traits" && <MetaTraitsPanel />}
    </div>
  );
}
