import { test } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

// The Worker is an ES module in a package without "type": load its source as one.
const source = readFileSync(new URL("../worker/src/index.js", pathToFileURL(import.meta.filename)), "utf8");
const worker = (await import(`data:text/javascript,${encodeURIComponent(source)}`)).default;

const PUUID = "abc_DEF-123";
let upstreamCalls: string[] = [];
globalThis.fetch = (async (url: string) => {
  upstreamCalls.push(url);
  return Response.json({ ok: true });
}) as typeof fetch;
(globalThis as any).caches = { default: { match: async () => undefined, put: async () => {} } };

function call(target: string, env: Record<string, unknown> = {}) {
  upstreamCalls = [];
  const request = new Request("https://proxy.test/api/riot/v1/x", { headers: { "X-Riot-Target": target } });
  return worker.fetch(request, { RGAPI_KEY: "k", ...env }, { waitUntil() {} }) as Promise<Response>;
}

test("every endpoint the app calls is allowed", async () => {
  const vn = "https://vn2.api.riotgames.com";
  const asia = "https://asia.api.riotgames.com";
  for (const url of [
    `${asia}/riot/account/v1/accounts/by-riot-id/Ng%E1%BB%8Dc%20A/VN2`,
    `${asia}/riot/account/v1/accounts/by-puuid/${PUUID}`,
    `${asia}/riot/account/v1/active-shards/by-game/tft/by-puuid/${PUUID}`,
    `${asia}/riot/account/v1/region/by-game/tft/by-puuid/${PUUID}`,
    `${vn}/tft/summoner/v1/summoners/by-puuid/${PUUID}`,
    `https://sea.api.riotgames.com/tft/match/v1/matches/by-puuid/${PUUID}/ids?count=20`,
    `https://sea.api.riotgames.com/tft/match/v1/matches/VN2_1`,
    `${vn}/tft/league/v1/by-puuid/${PUUID}`,
    `${vn}/tft/league/v1/challenger`,
    `${vn}/tft/league/v1/grandmaster`,
    `${vn}/tft/league/v1/master`,
    `${vn}/tft/league/v1/entries/DIAMOND/II`,
    `${vn}/tft/league/v1/rated-ladders/RANKED_TFT_TURBO/top`,
    `${vn}/tft/status/v1/platform-data`,
    `${vn}/lol/spectator/tft/v5/active-games/by-puuid/${PUUID}`,
  ]) {
    assert.equal((await call(url)).status, 200, url);
    assert.deepEqual(upstreamCalls, [url]);
  }
});

test("other paths and hosts never reach Riot", async () => {
  for (const url of [
    "https://vn2.api.riotgames.com/lol/summoner/v4/summoners/me",
    "https://vn2.api.riotgames.com/tft/league/v1/challenger/extra",
    "https://evil.test/tft/league/v1/challenger",
  ]) {
    assert.equal((await call(url)).status, 400, url);
    assert.deepEqual(upstreamCalls, []);
  }
});

test("a client over its limit gets 429 with Retry-After", async () => {
  const keys: string[] = [];
  const RATE_LIMITER = { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) };
  const res = await call("https://vn2.api.riotgames.com/tft/league/v1/master", { RATE_LIMITER });
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "10");
  assert.deepEqual(upstreamCalls, []);
  assert.equal(keys.length, 1);
});
