import { BuilderChampion } from "../data/teamBuilderData";

interface ChampionFingerprint {
  id: string;
  rgb: Uint8Array; // 8 * 8 * 3 = 192 bytes
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out.length === 192 ? out : null;
  } catch {
    return null;
  }
}

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;

function getSharedCanvasCtx(): CanvasRenderingContext2D | null {
  if (!sharedCanvas) {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = 8;
    sharedCanvas.height = 8;
    sharedCtx = sharedCanvas.getContext("2d", { willReadFrequently: true });
  }
  return sharedCtx;
}

/**
 * Halve the square crop step by step down to 16px. A single drawImage straight to 8x8 samples only
 * a few source pixels (close to nearest-neighbor), while the Swift side averages the whole area:
 * on a real match that alone cut correct portrait picks from 164 to 63 out of 179.
 */
function downscaleToNear8(img: HTMLImageElement, sx: number, sy: number, s: number): CanvasImageSource {
  let size = Math.max(16, Math.round(s / 2));
  let canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return img;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
  while (size > 16) {
    const next = Math.max(16, Math.round(size / 2));
    const c2 = document.createElement("canvas");
    c2.width = next;
    c2.height = next;
    const x2 = c2.getContext("2d");
    if (!x2) break;
    x2.imageSmoothingQuality = "high";
    x2.drawImage(canvas, 0, 0, size, size, 0, 0, next, next);
    canvas = c2;
    size = next;
  }
  return canvas;
}

function loadImageFingerprint(url: string, timeoutMs = 6000): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: Uint8Array | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      finish(null);
    }, timeoutMs);
    img.onload = () => {
      try {
        const ctx = getSharedCanvasCtx();
        if (!ctx) {
          finish(null);
          return;
        }
        // Center-crop square to match TFT's square/circular Damage Meter portrait icon
        const s = Math.min(img.naturalWidth, img.naturalHeight);
        if (s <= 0) {
          finish(null);
          return;
        }
        const sx = (img.naturalWidth - s) * 0.5;
        const sy = (img.naturalHeight - s) * 0.5;
        ctx.clearRect(0, 0, 8, 8);
        ctx.drawImage(downscaleToNear8(img, sx, sy, s), 0, 0, 8, 8);
        const data = ctx.getImageData(0, 0, 8, 8).data;
        const rgb = new Uint8Array(192);
        for (let i = 0; i < 64; i++) {
          rgb[i * 3] = data[i * 4];
          rgb[i * 3 + 1] = data[i * 4 + 1];
          rgb[i * 3 + 2] = data[i * 4 + 2];
        }
        finish(rgb);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

const fingerprintCaches = new Map<string, Promise<ChampionFingerprint[]>>();

/** Anything with an id and portrait art: Team Builder champions, or plain DDragon entries. */
export interface PortraitRef {
  id: string;
  imageUrl?: string;
  iconUrl?: string;
}

function getFingerprints(
  cacheKey: string,
  champions: PortraitRef[],
  urlOf: (c: PortraitRef) => string | undefined
): Promise<ChampionFingerprint[]> {
  const cached = fingerprintCaches.get(cacheKey);
  if (cached) return cached;
  const promise = (async () => {
    const out: ChampionFingerprint[] = [];
    const CONCURRENCY = 10;
    let expected = 0;
    for (let i = 0; i < champions.length; i += CONCURRENCY) {
      const batch = champions.slice(i, i + CONCURRENCY);
      const res = await Promise.all(
        batch.map(async (u) => {
          const url = urlOf(u);
          if (!url) return null;
          expected++;
          const rgb = await loadImageFingerprint(url);
          return rgb ? { id: u.id, rgb } : null;
        })
      );
      for (const item of res) {
        if (item) out.push(item);
      }
    }
    if (out.length === 0 || (expected > 0 && out.length < Math.ceil(expected * 0.5))) {
      // Allow retry if portrait loading failed or was heavily degraded (e.g. offline/flaky network)
      fingerprintCaches.delete(cacheKey);
    }
    return out;
  })();
  fingerprintCaches.set(cacheKey, promise);
  return promise;
}

function getChampionFingerprints(champions: BuilderChampion[]): Promise<ChampionFingerprint[]> {
  return getFingerprints("splash", champions, (u) => u.imageUrl);
}

/** Lead over the runner-up a match needs: an empty slot is about as far from every portrait. */
const MIN_MATCH_MARGIN = 4;

/**
 * Match base64-encoded 8x8 RGB portrait patches from Swift's Damage Meter cropper
 * against all 90 Set 19 DDragon champion portraits (< 0.2ms after fingerprint cache warm-up).
 */
export async function matchPortraitPatches(
  patchesBase64: string[],
  champions: BuilderChampion[],
  maxMeanAbsDiff = 56
): Promise<string[]> {
  if (!patchesBase64 || patchesBase64.length === 0) return [];
  const fingerprints = await getChampionFingerprints(champions);
  if (fingerprints.length === 0) return [];

  const matched = new Set<string>();
  for (const b64 of patchesBase64) {
    const patch = decodeBase64ToBytes(b64);
    if (!patch) continue;

    let bestId: string | null = null;
    let bestMad = Infinity;
    let secondMad = Infinity;

    for (let f = 0; f < fingerprints.length; f++) {
      const ref = fingerprints[f].rgb;
      let sum = 0;
      for (let i = 0; i < 192; i++) {
        const d = patch[i] - ref[i];
        sum += d < 0 ? -d : d;
      }
      const mad = sum / 192;
      if (mad < bestMad) {
        secondMad = bestMad;
        bestMad = mad;
        bestId = fingerprints[f].id;
      } else if (mad < secondMad) {
        secondMad = mad;
      }
    }

    if (bestId && bestMad < maxMeanAbsDiff && secondMad - bestMad >= MIN_MATCH_MARGIN) {
      matched.add(bestId);
    }
  }

  return Array.from(matched);
}

/**
 * Only the inner 6x6 of a Damage Meter patch is compared: the Swift crop sits a few pixels off the
 * portrait, so its outer ring holds frame / background (and the bottom row the star badge).
 * Measured on a 2560x1440 match: 6x6 core 163/179 rows identified, the old 7x8 area 81/179.
 */
const METER_CORE_FROM = 1;
const METER_CORE_TO = 7;
const METER_COMPARED_PIXELS = (METER_CORE_TO - METER_CORE_FROM) ** 2;
const METER_MAX_MEAN_DIFF = 40;
const METER_MIN_MARGIN = 8;

function meterCoreDiff(patch: Uint8Array, ref: Uint8Array): number {
  let sum = 0;
  for (let y = METER_CORE_FROM; y < METER_CORE_TO; y++) {
    for (let x = METER_CORE_FROM; x < METER_CORE_TO; x++) {
      const i = (y * 8 + x) * 3;
      for (let c = 0; c < 3; c++) {
        const d = patch[i + c] - ref[i + c];
        sum += d < 0 ? -d : d;
      }
    }
  }
  return sum / (METER_COMPARED_PIXELS * 3);
}

/**
 * Identify each Round Tracker Damage Meter portrait (8x8 RGB, frame trimmed) against the square
 * champion icons. Returns one champion id per patch, in order; null when unsure or blank.
 * Rejects when no champion icon could be loaded.
 */
export async function matchDamageMeterPortraits(
  patchesBase64: string[],
  champions: PortraitRef[]
): Promise<(string | null)[]> {
  if (patchesBase64.length === 0) return [];
  const fingerprints = await getFingerprints("icon", champions, (u) => u.iconUrl);
  // No icon could be read (offline, asset protocol error): say so instead of "matched nothing",
  // or the caller would remember every unit as unrecognized for the rest of the session.
  if (fingerprints.length === 0) throw new Error("champion icons unavailable");

  return patchesBase64.map((b64) => {
    const patch = b64 ? decodeBase64ToBytes(b64) : null;
    if (!patch) return null;
    let bestId: string | null = null;
    let bestMad = Infinity;
    let secondMad = Infinity;
    for (const fp of fingerprints) {
      const mad = meterCoreDiff(patch, fp.rgb);
      if (mad < bestMad) {
        secondMad = bestMad;
        bestMad = mad;
        bestId = fp.id;
      } else if (mad < secondMad) {
        secondMad = mad;
      }
    }
    return bestId && bestMad < METER_MAX_MEAN_DIFF && secondMad - bestMad >= METER_MIN_MARGIN
      ? bestId
      : null;
  });
}
