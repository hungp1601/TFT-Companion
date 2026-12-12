import { useI18n } from "../../i18n";
import { IconReset } from "../icons";
import { cleanToken, hexAssetUrl, type DDragonAssets } from "./metaCompsUtils";

function ItemImage({ id, assets }: { id: string; assets: DDragonAssets }) {
  const item = assets.items[id];
  const name = item?.name ?? cleanToken(id);
  return item?.image?.full
    ? <img src={hexAssetUrl(assets.version, "tft-item", item.image.full)} alt={name} title={name} />
    : <span title={name}>{name.slice(0, 2)}</span>;
}

export function ItemRecipe({ item, assets }: { item: string; assets: DDragonAssets }) {
  const parts = assets.recipes[item];
  if (!parts) return null;
  return (
    <span className="hex-recipe">
      <ItemImage id={parts[0]} assets={assets} />
      <span aria-hidden="true">+</span>
      <ItemImage id={parts[1]} assets={assets} />
    </span>
  );
}

interface FilterProps {
  assets: DDragonAssets;
  components: string[];
  selected: string[];
  onChange: (ids: string[]) => void;
}

export function ComponentFilter({ assets, components, selected, onChange }: FilterProps) {
  const { t } = useI18n();
  const reset = t("comps.resetFilters");
  return (
    <div className="hex-component-filter" role="group" aria-label={t("guide.components")}>
      {components.map((id) => {
        const count = selected.filter((part) => part === id).length;
        const name = assets.items[id]?.name ?? cleanToken(id);
        return (
          <button key={id} type="button" aria-pressed={count > 0}
            title={name} aria-label={count ? `${name} ×${count}` : name}
            onClick={() => onChange(selected.length === 2 ? [id] : [...selected, id])}>
            <ItemImage id={id} assets={assets} />
            {count === 2 && <b>2</b>}
          </button>
        );
      })}
      <button type="button" disabled={!selected.length} title={reset} aria-label={reset} onClick={() => onChange([])}>
        <IconReset />
      </button>
    </div>
  );
}
