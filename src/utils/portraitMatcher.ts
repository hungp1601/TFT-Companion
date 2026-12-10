import { BuilderChampion } from "../data/teamBuilderData";

interface ChampionFingerprint {
  id: string;
  rgb: Uint8Array; // 8 * 8 * 3 = 192 bytes
}

let cachedFingerprintsPromise: Promise<ChampionFingerprint[]> | null = null;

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
        ctx.drawImage(img, sx, sy, s, s, 0, 0, 8, 8);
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

function getChampionFingerprints(champions: BuilderChampion[]): Promise<ChampionFingerprint[]> {
  if (cachedFingerprintsPromise) return cachedFingerprintsPromise;
  cachedFingerprintsPromise = (async () => {
    const out: ChampionFingerprint[] = [];
    const CONCURRENCY = 10;
    let expected = 0;
    for (let i = 0; i < champions.length; i += CONCURRENCY) {
      const batch = champions.slice(i, i + CONCURRENCY);
      const res = await Promise.all(
        batch.map(async (u) => {
          if (!u.imageUrl) return null;
          expected++;
          const rgb = await loadImageFingerprint(u.imageUrl);
          return rgb ? { id: u.id, rgb } : null;
        })
      );
      for (const item of res) {
        if (item) out.push(item);
      }
    }
    if (out.length === 0 || (expected > 0 && out.length < Math.ceil(expected * 0.5))) {
      // Allow retry if portrait loading failed or was heavily degraded (e.g. offline/flaky network)
      cachedFingerprintsPromise = null;
    }
    return out;
  })();
  return cachedFingerprintsPromise;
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
