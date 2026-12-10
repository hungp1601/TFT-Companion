import { useEffect, useMemo, useState } from "react";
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
  onTogglePicked: (stage: string, opt: RoundAugmentOption) => void;
}

export function MatchRoundAugmentPanel({
  stage,
  augment,
  augmentIconMap,
  onTogglePicked,
}: MatchRoundAugmentPanelProps) {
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

  // Pick confirmed by Riot match history is authoritative: lock the panel so it can't be changed.
  const locked = augment.pickedSource === "riot_api" && Boolean(augment.pickedApiName);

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
              {locked ? " · Đã xác nhận từ lịch sử trận" : " · Bấm lõi để đánh dấu đã chọn"}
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
                      <button
                        type="button"
                        aria-pressed={isPicked}
                        disabled={locked}
                        className={`rh-aug-option-btn ${isPicked ? "rh-aug-option-picked" : ""} ${locked ? "rh-aug-option-locked" : ""}`}
                        onClick={() => {
                          if (!locked) onTogglePicked(stage, opt);
                        }}
                        title={
                          locked
                            ? isPicked
                              ? `Đã chọn: ${displayName} (xác nhận từ lịch sử trận)`
                              : displayName
                            : isPicked
                            ? `Đã chọn: ${displayName}${srcNote ? ` (${srcNote})` : ""} — bấm lại để bỏ chọn`
                            : `${displayName}${opt.tier && opt.tier !== "?" ? ` · Tier ${opt.tier}` : ""} — bấm để đánh dấu là lõi đã chọn`
                        }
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
                      </button>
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
