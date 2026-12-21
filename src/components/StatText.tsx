import { Fragment, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { StatIcon } from "./icons";
import { hexAssetUrl, useDDragonAssets } from "./meta-comps/metaCompsUtils";
import { normalizeStatKey, TEXT_TOKEN_RE } from "../utils/statTokens";

/** Renders TFT text, turning `⟦stat:x⟧` / `⟦trait:x⟧` markers into inline icons. */
export function StatText({ text }: { text: string }) {
  if (!text.includes("⟦")) return <>{text}</>;
  return <RichStatText text={text} />;
}

function RichStatText({ text }: { text: string }) {
  const { t } = useI18n();
  const assets = useDDragonAssets();
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TEXT_TOKEN_RE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    last = at + m[0].length;
    if (m[1] === "stat") {
      const key = normalizeStatKey(m[2]);
      if (!key) continue;
      const label = t(`stat.${key}`);
      out.push(<StatIcon key={at} stat={key} title={label === `stat.${key}` ? key.toUpperCase() : label} />);
    } else {
      const trait = assets?.traits[m[2]];
      if (!trait?.image?.full || !assets) continue;
      out.push(
        <span key={at} className="hex-text-trait-icon" title={trait.name}>
          <img src={hexAssetUrl(assets.version, "tft-trait", trait.image.full)} alt={trait.name} />
        </span>
      );
    }
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out.map((p, i) => (typeof p === "string" ? <Fragment key={`s${i}`}>{p}</Fragment> : p))}</>;
}
