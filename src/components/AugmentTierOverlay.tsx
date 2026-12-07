import { useEffect, useState } from "react";
import { hexAssetUrl, loadDDragonAssets, type DDragonAssets } from "./MetaCompsPanel";
import { useI18n } from "../i18n";

export interface DetectedAugmentSlot {
  index: number;
  raw_text: string;
  confidence: number;
  matched_api_name: string | null;
  name_vi: string;
  name_en: string;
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
  S: { bg: "#f06565", text: "#0c101c" },
  A: { bg: "#f2a65a", text: "#0c101c" },
  B: { bg: "#e8d68a", text: "#0c101c" },
  C: { bg: "#74c97e", text: "#0c101c" },
  D: { bg: "#94a3b8", text: "#0c101c" },
  "?": { bg: "#475569", text: "#f1f5f9" },
};

const COST_COLORS: Record<number, string> = {
  1: "#6b7280",
  2: "#22c55e",
  3: "#3b82f6",
  4: "#a855f7",
  5: "#eab308",
  6: "#f97316",
};

function cardLabel(
  slot: DetectedAugmentSlot,
  t: (k: string) => string,
  kind?: string
): { main: string; sub: string } {
  if (kind === "item") {
    const avg =
      typeof slot.avg_placement === "number"
        ? `${t("items.colAvg")} ${slot.avg_placement.toFixed(2)}`
        : slot.category || t("items.colItem");
    return { main: avg, sub: slot.category || t("items.colItem") };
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
  if (slot.tier === "?" && (slot.name_vi || slot.name_en)) {
    return { main: slot.name_vi || slot.name_en, sub: t("augment.detected") };
  }
  return { main: t("augment.flex"), sub };
}

export function AugmentTierOverlay() {
  const { t } = useI18n();
  const [scan, setScan] = useState<AugmentScanPayload | null>(null);
  const [assets, setAssets] = useState<DDragonAssets | null>(null);

  useEffect(() => {
    loadDDragonAssets().then(setAssets).catch(() => {});

    let unlistenDetect: (() => void) | undefined;
    let unlistenClear: (() => void) | undefined;

    async function setup() {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        unlistenDetect = await listen<AugmentScanPayload>("augments-detected", (e) => {
          setScan(e.payload);
        });
        unlistenClear = await listen("augments-cleared", () => {
          setScan(null);
        });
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
    const play = cardLabel(slot, t, scan.kind);
    const units = slot.popular_units ?? [];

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
            <div className="hex-augment-mini-play">{play.main}</div>
            <div className="hex-augment-mini-sub">{play.sub}</div>
          </div>
        </div>

        {units.length > 0 && (
          <div className="hex-augment-mini-units-wrap">
            <div className="hex-augment-mini-units">
              {units.slice(0, 5).map((uId, idx) => {
                const cAsset = assets?.champions[uId];
                const cost = cAsset?.tier ?? 1;
                const borderColor = COST_COLORS[cost] ?? COST_COLORS[1];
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
            <div className="hex-augment-mini-caption">{t("augment.popularWith")}</div>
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
