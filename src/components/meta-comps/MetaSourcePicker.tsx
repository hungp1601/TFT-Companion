import { useI18n } from "../../i18n";
import { isTauri } from "../../utils/tauri";
import { IconSelect } from "../IconSelect";
import { useMetaSource } from "./metaSource";

/**
 * The one platform choice for every ranking and the team builder: in the app header, and in the overlay builder, which has no header.
 * Hidden when there is no choice, and in the browser, which has no app cache to rank.
 */
export function MetaSourcePicker() {
  const { t } = useI18n();
  const { selected, platforms, setSource } = useMetaSource();
  if (!isTauri() || platforms.length < 2) return null;

  return (
    <IconSelect
      value={selected}
      onChange={setSource}
      ariaLabel={t("source.label")}
      title={t("source.hint")}
      options={platforms.map((p) => ({
        value: p.id,
        label: p.ready ? p.name : t("source.noData", { name: p.name }),
        icon: <img src={p.logo} alt="" width={16} height={16} className="hex-source-logo" />,
      }))}
    />
  );
}
