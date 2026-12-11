import { useEffect, useMemo, useState } from "react";
import { GameTooltip } from "../GameTooltip";
import { loadDDragonAssets } from "../meta-comps/metaCompsUtils";
import { META_TIER_COLORS } from "../../styles/colorTokens";
import {
  cleanAugmentToken,
  IconArrowDown,
  IconAugment,
  IconCheck,
  rarityClass,
  type ResolvedAugmentView,
  resolveAugmentIconUrl,
  type RoundAugmentOption,
  sourceLabelVi,
} from "./roundDetailUtils";

function AugmentIconBadge({
  iconUrl,
  rarity,
  size = "md",
  alt = "",
}: {
  iconUrl?: string | null;
  rarity?: string;
  size?: "sm" | "md";
  alt?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [iconUrl]);

  const fallbackSize = size === "sm" ? 11 : 13;

  return (
    <span className={`rh-aug-icon-frame rh-aug-icon-${size} ${rarityClass(rarity)}`}>
      {iconUrl && !failed ? (
        <img
          src={iconUrl}
          alt={alt}
          className="rh-aug-icon-img"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <IconAugment size={fallbackSize} />
      )}
    </span>
  );
}

interface MatchRoundAugmentOverviewProps {
  items: Array<{ stage: string; idx: number; aug: ResolvedAugmentView }>;
  safeIdx: number;
  onSelectIdx: (idx: number) => void;
}

export function MatchRoundAugmentOverview({
  items,
  safeIdx,
  onSelectIdx,
}: MatchRoundAugmentOverviewProps) {
  if (items.length === 0) return null;

  return (
    <div className="rh-aug-overview" role="group" aria-label="Các vòng chọn lõi công nghệ">
      <span className="rh-aug-overview-label">
        <IconAugment size={12} />
        <span>Lõi đã chọn:</span>
      </span>
      {items.map(({ stage, idx, aug }) => {
        const isSelected = idx === safeIdx;
        const totalSeen = aug.offered.length;
        return (
          <button
            key={stage}
            type="button"
            aria-pressed={isSelected}
            className={`rh-aug-jump-btn ${isSelected ? "rh-aug-jump-active" : ""}`}
            onClick={() => onSelectIdx(idx)}
            title={`Round ${stage}: ${
              aug.pickedDisplayName ? `Chọn ${aug.pickedDisplayName}` : "Chưa đánh dấu lõi chọn"
            }${totalSeen > 0 ? ` · Đã thấy ${totalSeen} lõi` : ""}${
              aug.rerollCount > 0 ? ` (${aug.rerollCount} lần roll lõi)` : ""
            }`}
          >
            <span className="rh-aug-jump-stage">{stage}</span>
            <AugmentIconBadge
              iconUrl={aug.pickedIcon}
              rarity={aug.rarity}
              size="sm"
              alt={aug.pickedDisplayName ?? ""}
            />
            <span className={aug.pickedDisplayName ? "rh-aug-jump-name" : "rh-aug-jump-unpicked"}>
              {aug.pickedDisplayName ?? `${totalSeen} lõi (chưa chọn)`}
            </span>
            {aug.rerollCount > 0 && <span className="rh-aug-jump-rolls">+{aug.rerollCount}R</span>}
          </button>
        );
      })}
    </div>
  );
}

interface MatchRoundAugmentPanelProps {
  stage: string;
  augment: ResolvedAugmentView;
  augmentIconMap?: Record<string, string>;
}

/** Augment descriptions (DDragon), loaded once for the tooltips. */
function useAugmentDescs(): Record<string, string> {
  const [descs, setDescs] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    loadDDragonAssets()
      .then((dd) => {
        if (alive) setDescs(dd.augmentDescs ?? {});
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return descs;
}

export function MatchRoundAugmentPanel({
  stage,
  augment,
  augmentIconMap,
}: MatchRoundAugmentPanelProps) {
  const augmentDescs = useAugmentDescs();
  const slotColumns = useMemo(() => {
    if (augment.offered.length === 0) return [];
    const cols: RoundAugmentOption[][] = [[], [], []];
    for (const opt of augment.offered) {
      const idx = Math.max(0, Math.min(2, opt.slot_index ?? 0));
      cols[idx].push(opt);
    }
    for (const col of cols) {
      col.sort((a, b) => (a.roll_step ?? 0) - (b.roll_step ?? 0));
    }
    return cols;
  }, [augment]);

  // The pick comes from the board / match history, never from a click here: options are
  // read-only, hovering one shows its details.
  const confirmed = augment.pickedSource === "riot_api" && Boolean(augment.pickedApiName);

  const pickedOutsideScan =
    Boolean(augment.pickedDisplayName) &&
    !augment.offered.some(
      (o) => augment.pickedApiName && o.api_name.toLowerCase() === augment.pickedApiName.toLowerCase()
    );

  return (
    <div className="rh-aug-panel">
      <div className="rh-aug-panel-head">
        <span className="rh-aug-panel-title">
          <span className={rarityClass(augment.rarity)}>
            <IconAugment size={13} />
          </span>
          <span>Lõi công nghệ — Round {stage}</span>
        </span>
        <span className="rh-aug-panel-meta">
          {augment.offered.length > 0 ? (
            <>
              {augment.offered.length} lõi xuất hiện
              {augment.rerollCount > 0 ? ` · ${augment.rerollCount} lần roll` : ""}
              {confirmed ? " · Đã xác nhận từ lịch sử trận" : " · Rê chuột vào lõi để xem chi tiết"}
            </>
          ) : (
            "Xác nhận từ lịch sử trận"
          )}
        </span>
      </div>

      {slotColumns.length > 0 ? (
        <div className="rh-aug-slots">
          {slotColumns.map((col, colIdx) => (
            <div key={colIdx} className="rh-aug-slot-col">
              <span className="rh-aug-slot-label">Ô {colIdx + 1}</span>
              {col.length === 0 ? (
                <span className="rh-empty-msg">—</span>
              ) : (
                col.map((opt, optIdx) => {
                  const isPicked =
                    Boolean(augment.pickedApiName) &&
                    augment.pickedApiName!.toLowerCase() === opt.api_name.toLowerCase();
                  const displayName = opt.name_vi || opt.name_en || cleanAugmentToken(opt.api_name);
                  const srcNote = isPicked ? sourceLabelVi(augment.pickedSource) : "";
                  const optIconUrl = resolveAugmentIconUrl(
                    opt.icon,
                    opt.api_name,
                    opt.name_en,
                    augmentIconMap
                  );
                  return (
                    <div key={`${opt.api_name}-${optIdx}`}>
                      {opt.rerolled && (
                        <span className="rh-aug-roll-arrow">
                          <IconArrowDown />
                          <span>Roll {opt.roll_step ?? optIdx}</span>
                        </span>
                      )}
                      <GameTooltip
                        data={{
                          title: displayName,
                          subtitle:
                            opt.name_en && opt.name_en !== displayName ? opt.name_en : undefined,
                          badge: opt.tier && opt.tier !== "?" ? `Tier ${opt.tier}` : undefined,
                          badgeColor: opt.tier ? META_TIER_COLORS[opt.tier] : undefined,
                          icon: optIconUrl,
                          tags: [
                            ...(opt.rarity && opt.rarity !== "Unknown" ? [opt.rarity] : []),
                            ...(isPicked ? [srcNote ? `Đã chọn (${srcNote})` : "Đã chọn"] : []),
                          ],
                          description: augmentDescs[opt.api_name] || undefined,
                        }}
                      >
                        <div
                          className={`rh-aug-option-btn rh-aug-option-locked ${isPicked ? "rh-aug-option-picked" : ""}`}
                          aria-label={isPicked ? `${displayName} (đã chọn)` : displayName}
                        >
                          <span className="rh-aug-option-main">
                            <AugmentIconBadge
                              iconUrl={optIconUrl}
                              rarity={opt.rarity}
                              size="md"
                              alt={displayName}
                            />
                            <span className="rh-aug-option-name">{displayName}</span>
                          </span>
                          <span className="rh-aug-option-right">
                            {opt.tier && opt.tier !== "?" && (
                              <span className={`rh-aug-tier-tag rh-aug-tier-${opt.tier}`}>
                                {opt.tier}
                              </span>
                            )}
                            {isPicked && (
                              <span className="rh-aug-picked-check" aria-label="Đã chọn">
                                <IconCheck />
                              </span>
                            )}
                          </span>
                        </div>
                      </GameTooltip>
                    </div>
                  );
                })
              )}
            </div>
          ))}
        </div>
      ) : null}

      {slotColumns.length > 0 && pickedOutsideScan && (
        <div className="rh-aug-confirmed-only">
          <span className="rh-aug-option-main">
            <span className="rh-aug-picked-check">
              <IconCheck />
            </span>
            <strong>{augment.pickedDisplayName}</strong>
          </span>
          <span className="rh-aug-panel-meta">
            Lõi đã chọn theo lịch sử trận — không có trong các lõi đã quét
          </span>
        </div>
      )}

      {slotColumns.length === 0 && (
        augment.pickedDisplayName && (
          <div className="rh-aug-confirmed-only">
            <span className="rh-aug-option-main">
              <AugmentIconBadge
                iconUrl={augment.pickedIcon}
                rarity={augment.rarity}
                size="md"
                alt={augment.pickedDisplayName}
              />
              <strong>{augment.pickedDisplayName}</strong>
              <span className="rh-aug-picked-check" aria-label="Đã chọn">
                <IconCheck />
              </span>
            </span>
            <span className="rh-aug-panel-meta">
              Chưa ghi được các lõi roll (bật Tự quét lõi khi đang chơi để ghi đủ 3 ô &amp; các lần roll)
            </span>
          </div>
        )
      )}
    </div>
  );
}
