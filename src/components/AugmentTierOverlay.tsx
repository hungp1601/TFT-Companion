import { useEffect, useState } from "react";
import { choiceMatch } from "./meta-comps/guideUtils";
import { cleanToken, hexAssetUrl, useDDragonAssets, type MetaComp } from "./meta-comps/metaCompsUtils";
import { IconPin } from "./icons";
import { useI18n, type Locale } from "../i18n";
import { CHAMPION_COST_COLORS, META_TIER_COLORS } from "../styles/colorTokens";

export interface DetectedAugmentSlot {
  index: number;
  raw_text: string;
  confidence: number;
  matched_api_name: string | null;
  name_vi: string;
  name_en: string;
  name_ko?: string;
  icon: string;
  rarity: string;
  tier: string;
  stage_2_1?: string | null;
  stage_3_2?: string | null;
  stage_4_2?: string | null;
  category: string;
  notes: string;
  related_comps: string[];
  popular_units?: string[];
  avg_placement?: number | null;
  match_score: number;
  anchor_x?: number | null;
  anchor_y?: number | null;
}

export interface AugmentScanPayload {
  ok: boolean;
  error?: string | null;
  kind?: "augment" | "item";
  is_augment_screen: boolean;
  header_text: string;
  slots: DetectedAugmentSlot[];
  elapsed_ms: number;
}

const TIER_COLORS: Record<string, { bg: string; text: string }> = {
  S: { bg: META_TIER_COLORS.S, text: "var(--ink-on-badge)" },
  A: { bg: META_TIER_COLORS.A, text: "var(--ink-on-badge)" },
  B: { bg: META_TIER_COLORS.B, text: "var(--ink-on-badge)" },
  C: { bg: META_TIER_COLORS.C, text: "var(--ink-on-badge)" },
  D: { bg: META_TIER_COLORS.D, text: "var(--ink-on-badge)" },
  "?": { bg: META_TIER_COLORS["?"], text: "var(--ink-on-dark)" },
};

function cardLabel(
  slot: DetectedAugmentSlot,
  t: (k: string) => string,
  locale: Locale,
  kind: AugmentScanPayload["kind"]
): { main: string; sub: string } {
  if (kind === "item") {
    const category = slot.category || t("items.colItem");
    if (typeof slot.avg_placement !== "number") return { main: category, sub: "" };
    return { main: `${t("items.colAvg")} ${slot.avg_placement.toFixed(2)}`, sub: category };
  }
  const sub = t("augment.playstyle");
  if (slot.stage_4_2 === "S" && slot.stage_2_1 !== "S") {
    return { main: t("augment.strongLate"), sub };
  }
  if (slot.stage_2_1 === "S" && slot.stage_4_2 !== "S") {
    return { main: t("augment.strongEarly"), sub };
  }
  if (slot.category === "Econ") return { main: t("augment.econ"), sub };
  if (slot.category === "Reroll") return { main: t("augment.reroll"), sub };
  if (slot.category === "Combat") return { main: t("augment.combat"), sub };
  if (slot.category === "Item") return { main: t("augment.item"), sub };
  if (slot.category === "Trait") return { main: t("augment.trait"), sub };
  if (slot.tier === "?" && (slot.name_ko || slot.name_vi || slot.name_en)) {
    const name =
      locale === "ko"
        ? slot.name_ko || slot.name_en || slot.name_vi
        : locale === "vi"
          ? slot.name_vi || slot.name_en
          : slot.name_en || slot.name_vi;
    return { main: name, sub: t("augment.detected") };
  }
  return { main: t("augment.flex"), sub };
}

export function AugmentTierOverlay({ comp }: { comp?: MetaComp }) {
  const { t, locale } = useI18n();
  const [scan, setScan] = useState<AugmentScanPayload | null>(null);
  const assets = useDDragonAssets();

  useEffect(() => {
    let alive = true;
    let unlistenDetect: (() => void) | undefined;
    let unlistenClear: (() => void) | undefined;

    async function setup() {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const fnDetect = await listen<AugmentScanPayload>("augments-detected", (e) => {
          if (alive) setScan(e.payload);
        });
        if (!alive) {
          fnDetect();
          return;
        }
        unlistenDetect = fnDetect;
        const fnClear = await listen("augments-cleared", () => {
          if (alive) setScan(null);
        });
        if (!alive) {
          fnClear();
          return;
        }
        unlistenClear = fnClear;
      } catch {
        // Browser preview mode
      }
    }
    setup();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScan(null);
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      alive = false;
      unlistenDetect?.();
      unlistenClear?.();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!scan || !scan.ok || scan.slots.length === 0) {
    return null;
  }

  const isFourCard = scan.slots.length === 4 || scan.kind === "item";
  const hasRealAnchors = scan.slots.some(
    (s) => typeof s.anchor_x === "number" && typeof s.anchor_y === "number"
  );

  const renderCard = (slot: DetectedAugmentSlot) => {
    const style = TIER_COLORS[slot.tier] ?? TIER_COLORS["?"];
    const play = cardLabel(slot, t, locale, scan.kind);
    const units = slot.popular_units ?? [];
    const id = slot.matched_api_name;
    const match = comp && id && choiceMatch(comp, id, scan.kind ?? "augment", assets?.augments[id]?.traits ?? []);
    const matchLabel = match && (scan.kind === "item"
      ? assets?.champions[match]?.name ?? cleanToken(match)
      : assets?.traits[match]?.name ?? cleanToken(match));

    return (
      <div
        className={`hex-augment-mini-card ${
          isFourCard ? "hex-augment-mini-card-compact" : ""
        }`}
      >
        <div className="hex-augment-mini-top">
          <span
            className="hex-augment-mini-tier"
            style={{ background: style.bg, color: style.text }}
          >
            {slot.tier}
          </span>
          <div className="hex-augment-mini-meta">
            <div className="hex-augment-mini-play" title={play.main}>{play.main}</div>
            {play.sub && <div className="hex-augment-mini-sub" title={play.sub}>{play.sub}</div>}
          </div>
        </div>

        {matchLabel && (
          <div className="hex-choice-match" title={t("guide.match", { name: matchLabel })}>
            <IconPin size={12} /><span>{matchLabel}</span>
          </div>
        )}
        {units.length > 0 && (
          <div className="hex-augment-mini-units-wrap">
            <div className="hex-augment-mini-units">
              {units.slice(0, 5).map((uId, idx) => {
                const cAsset = assets?.champions[uId];
                const cost = cAsset?.tier ?? 1;
                const borderColor = CHAMPION_COST_COLORS[cost] ?? CHAMPION_COST_COLORS[1];
                const portraitUrl =
                  assets && cAsset?.image?.full
                    ? hexAssetUrl(assets.version, "tft-champion", cAsset.image.full)
                    : null;
                return (
                  <div
                    key={idx}
                    className="hex-augment-unit-dot"
                    style={{ borderColor }}
                  >
                    {portraitUrl && (
                      <img
                        src={portraitUrl}
                        alt=""
                        className="hex-champ-img"
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="hex-augment-mini-caption" title={t("augment.popularWith")}>{t("augment.popularWith")}</div>
          </div>
        )}
      </div>
    );
  };

  if (hasRealAnchors) {
    return (
      <div className="hex-augment-anchored-layer">
        {scan.slots.map((slot) => {
          if (typeof slot.anchor_x !== "number" || typeof slot.anchor_y !== "number") {
            return null;
          }
          return (
            <div
              key={slot.index}
              className="hex-augment-anchored-slot"
              style={{
                left: `${(slot.anchor_x * 100).toFixed(2)}%`,
                top: `${(slot.anchor_y * 100).toFixed(2)}%`,
              }}
            >
              {renderCard(slot)}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="hex-augment-safe-frame">
      <div
        className={`hex-augment-bottom-layer ${
          isFourCard ? "hex-augment-bottom-layer-4" : ""
        }`}
      >
        <div
          className={`hex-augment-bottom-grid ${
            isFourCard ? "hex-augment-bottom-grid-4" : ""
          }`}
        >
          {scan.slots.map((slot) => (
            <div key={slot.index} className="hex-augment-slot-anchor">
              {renderCard(slot)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
