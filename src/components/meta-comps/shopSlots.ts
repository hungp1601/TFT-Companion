// Where TFT draws the five shop cards, for any window size.
//
// Measured at 2560x1440 (16:9): the cards are 252x195px, 269.3px apart, the first one 637px left of
// the horizontal centre, their top 200px above the window bottom. The HUD is centred and scaled
// by one length `u`; below we keep every size in units of `u` (= the height at 16:9).
//
// How `u` follows other aspect ratios is not something we could measure on every screen, so two
// models are kept and the shop's own OCR decides: each read of the names says where the cards
// really are, and the model that predicts those positions better wins.
const FIRST_LEFT = -0.4424; // first card's left edge, from the horizontal centre
const PITCH = 0.18701;
const CARD_W = 0.175;
const CARD_H = 0.1354;
const CARD_TOP_FROM_BOTTOM = 0.1389;
const NAME_INSET = 0.008; // a card's name starts this far right of its edge
const MAX_DRIFT = 0.06; // a name further than this from any slot is not on a card

export type HudModel = "height" | "fit";

/** The HUD unit in px: scaled with the height, or shrunk to fit a window narrower than 16:9. */
export function hudUnit(model: HudModel, width: number, height: number) {
  return model === "height" ? height : Math.min(height, (width * 9) / 16);
}

/** Which card (0..4) a name read at `x` (0..1 of the width) sits on, and how far off it is (in `u`). */
function nearestSlot(x: number, width: number, unit: number) {
  const fromFirst = ((x - 0.5) * width) / unit - FIRST_LEFT - NAME_INSET;
  const index = Math.round(fromFirst / PITCH) + 0; // + 0 turns -0 into 0
  return { index, drift: Math.abs(fromFirst - index * PITCH) };
}

export function shopSlotIndex(x: number, width: number, height: number, model: HudModel = "height") {
  const { index, drift } = nearestSlot(x, width, hudUnit(model, width, height));
  return index < 0 || index > 4 || drift > MAX_DRIFT ? null : index;
}

/** The model that puts these name positions closest to card slots; `current` on a tie. */
export function fitHudModel(xs: number[], width: number, height: number, current: HudModel): HudModel {
  if (!xs.length || width / height >= 16 / 9 - 0.01) return current;
  const error = (model: HudModel) => {
    const unit = hudUnit(model, width, height);
    return xs.reduce((sum, x) => sum + Math.min(nearestSlot(x, width, unit).drift, MAX_DRIFT), 0);
  };
  const other: HudModel = current === "height" ? "fit" : "height";
  // Switch only on a clear win, so OCR jitter cannot flip the marks back and forth.
  return error(other) + 0.01 * xs.length < error(current) ? other : current;
}

/** The px box of card `index` in a window of this size. */
export function shopCardBox(index: number, width: number, height: number, model: HudModel) {
  const unit = hudUnit(model, width, height);
  return {
    left: width / 2 + (FIRST_LEFT + index * PITCH) * unit,
    top: height - CARD_TOP_FROM_BOTTOM * unit,
    width: CARD_W * unit,
    height: CARD_H * unit,
  };
}
