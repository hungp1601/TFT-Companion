import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../i18n";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import { GameTooltip } from "../GameTooltip";
import { fetchProAugments, type ProAugmentPick } from "./compDetails";
import { cleanToken, invokeCmd, type DDragonAssets, type MetaComp } from "./metaCompsUtils";

interface GlobalAugmentTier {
  api_name: string;
  tier: string;
}

const TIER_RANK: Record<string, number> = { S: 0, A: 1, B: 2, C: 3, D: 4 };
const RARITY_RANK: Record<string, number> = { Prismatic: 0, Gold: 1, Silver: 2 };
const GENERAL_TAGS = ["econ", "items", "combat"] as const;

let globalTiersPromise: Promise<Record<string, string>> | null = null;

/** Global augment tiers synced by the backend (same data as the Augments tab). */
function loadGlobalTiers(): Promise<Record<string, string>> {
  if (!globalTiersPromise) {
    globalTiersPromise = invokeCmd<GlobalAugmentTier[]>("get_meta_augments")
      .then((rows) => {
        const out: Record<string, string> = {};
        for (const r of rows ?? []) if (r?.api_name && r?.tier) out[r.api_name] = r.tier;
        return out;
      })
      .catch(() => {
        globalTiersPromise = null;
        return {};
      });
  }
  return globalTiersPromise;
}

function traitBase(raw: string): string {
  const i = raw.lastIndexOf("_");
  return i > 0 && /^\d+$/.test(raw.slice(i + 1)) ? raw.slice(0, i) : raw;
}

function AugmentIcon({
  id,
  tier,
  assets,
}: {
  id: string;
  tier?: string;
  assets: DDragonAssets | null;
}) {
  const info = assets?.augments[id];
  const name = info?.name ?? cleanToken(id);
  const tierColor = tier ? META_TIER_COLORS[tier] : undefined;
  return (
    <GameTooltip
      data={{
        title: name,
        subtitle: info?.rarity || undefined,
        badge: tier || undefined,
        badgeColor: tierColor,
        icon: info?.icon ?? null,
        description: assets?.augmentDescs[id],
      }}
    >
      <span className="hex-ca-aug">
        {info?.icon ? (
          <img
            src={info.icon}
            alt={name}
            loading="lazy"
            className={
              info.iconMasked ? `hex-ca-masked hex-ca-masked-${info.rarity.toLowerCase()}` : undefined
            }
          />
        ) : (
          <span>{name.slice(0, 3)}</span>
        )}
        {tier && (
          <span className="hex-ca-tier" style={{ background: tierColor }}>
            {tier}
          </span>
        )}
      </span>
    </GameTooltip>
  );
}

export function CompAugments({
  comp,
  assets,
  compact = false,
}: {
  comp: MetaComp;
  assets: DDragonAssets | null;
  /** Overlay: pro + trait picks only, at most 5 each, no generic list. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const [pro, setPro] = useState<ProAugmentPick[]>([]);
  const [tiers, setTiers] = useState<Record<string, string>>({});

  useEffect(() => {
    let alive = true;
    fetchProAugments(comp.cluster_id).then((p) => alive && setPro(p));
    loadGlobalTiers().then((m) => alive && setTiers(m));
    return () => {
      alive = false;
    };
  }, [comp.cluster_id]);

  const { traitAugs, generalByTag } = useMemo(() => {
    const all = assets?.augments ?? {};
    const proIds = new Set(pro.map((p) => p.id));
    const compTraits = new Set(comp.traits.map(traitBase));
    const rank = (id: string) =>
      (TIER_RANK[tiers[id]] ?? 5) * 10 + (RARITY_RANK[all[id]?.rarity] ?? 3);

    // Augments tied to a trait this comp actually runs, best global tier first.
    const traitAugs = Object.keys(all)
      .filter(
        (id) => !proIds.has(id) && all[id].traits.some((tr) => compTraits.has(tr)) && tiers[id]
      )
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, compact ? 5 : 6);

    // Strong generic augments (no trait requirement), split like MetaTFT: Econ → Items → Combat.
    const generalByTag: Record<string, string[]> = {};
    for (const tag of GENERAL_TAGS) {
      generalByTag[tag] = Object.keys(all)
        .filter(
          (id) =>
            !proIds.has(id) &&
            all[id].traits.length === 0 &&
            all[id].tags.includes(tag) &&
            (tiers[id] === "S" || tiers[id] === "A")
        )
        .sort((a, b) => rank(a) - rank(b))
        .slice(0, 4);
    }
    return { traitAugs, generalByTag };
  }, [assets, comp.traits, pro, tiers]);

  const hasGeneral = !compact && GENERAL_TAGS.some((tag) => generalByTag[tag].length > 0);
  const proShown = compact ? pro.slice(0, 5) : pro;
  if (proShown.length === 0 && traitAugs.length === 0 && !hasGeneral) return null;

  return (
    <div className={`hex-ca ${compact ? "hex-ca-compact" : ""}`}>
      <div className="hex-cd-section-title">{t("comps.augments.title")}</div>

      {proShown.length > 0 && (
        <div className="hex-ca-group">
          <span className="hex-ca-label">{t("comps.augments.pro")}</span>
          <div className="hex-ca-row">
            {proShown.map((p) => (
              <AugmentIcon key={p.id} id={p.id} tier={p.tier} assets={assets} />
            ))}
          </div>
        </div>
      )}

      {traitAugs.length > 0 && (
        <div className="hex-ca-group">
          <span className="hex-ca-label">{t("comps.augments.trait")}</span>
          <div className="hex-ca-row">
            {traitAugs.map((id) => (
              <AugmentIcon key={id} id={id} tier={tiers[id]} assets={assets} />
            ))}
          </div>
        </div>
      )}

      {hasGeneral && (
        <div className="hex-ca-group">
          <span className="hex-ca-label">{t("comps.augments.general")}</span>
          <div className="hex-ca-general">
            {GENERAL_TAGS.filter((tag) => generalByTag[tag].length > 0).map((tag) => (
              <div key={tag} className="hex-ca-tagcol">
                <span className="hex-ca-tag">{t(`comps.augments.tag.${tag}`)}</span>
                <div className="hex-ca-row">
                  {generalByTag[tag].map((id) => (
                    <AugmentIcon key={id} id={id} tier={tiers[id]} assets={assets} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
