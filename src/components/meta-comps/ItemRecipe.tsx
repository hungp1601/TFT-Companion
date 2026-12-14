import { useI18n } from "../../i18n";
import { GameTooltip, type TooltipData } from "../GameTooltip";
import { IconReset } from "../icons";
import { cleanToken, hexAssetUrl, type DDragonAssets } from "./metaCompsUtils";

function itemTooltip(id: string, assets: DDragonAssets, extra?: string): TooltipData {
  const item = assets.items[id];
  const desc = assets.itemDescs[id];
  return {
    title: item?.name ?? cleanToken(id),
    icon: item?.image?.full ? hexAssetUrl(assets.version, "tft-item", item.image.full) : null,
    description: [desc, extra].filter(Boolean).join("\n\n") || undefined,
  };
}

function ItemImage({ id, assets, tooltip = true }: { id: string; assets: DDragonAssets; tooltip?: boolean }) {
  const item = assets.items[id];
  const name = item?.name ?? cleanToken(id);
  const image = item?.image?.full
    ? <img src={hexAssetUrl(assets.version, "tft-item", item.image.full)} alt={name} />
    : <span>{name.slice(0, 2)}</span>;
  return tooltip ? <GameTooltip data={itemTooltip(id, assets)}>{image}</GameTooltip> : image;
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
  const hint = t("guide.componentsHint");
  return (
    <div className="hex-component-filter" role="group" aria-label={t("guide.components")}>
      {components.map((id) => {
        const count = selected.filter((part) => part === id).length;
        const name = assets.items[id]?.name ?? cleanToken(id);
        return (
          <GameTooltip key={id} data={itemTooltip(id, assets, hint)}>
            <button type="button" aria-pressed={count > 0}
              aria-label={count ? `${name} ×${count}` : name}
              onClick={() => onChange(selected.length === 2 ? [id] : [...selected, id])}
              onContextMenu={(e) => {
                e.preventDefault();
                const at = selected.lastIndexOf(id);
                if (at >= 0) onChange(selected.filter((_, i) => i !== at));
              }}>
              <ItemImage id={id} assets={assets} tooltip={false} />
              {count === 2 && <b>2</b>}
            </button>
          </GameTooltip>
        );
      })}
      <button type="button" disabled={!selected.length} title={reset} aria-label={reset} onClick={() => onChange([])}>
        <IconReset />
      </button>
    </div>
  );
}
