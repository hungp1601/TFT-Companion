# HexForge Riot API Proxy (Cloudflare Worker)

Lightweight Cloudflare Worker that keeps your `RGAPI_KEY` secret on Cloudflare's edge and proxies HexForge Companion's `ApiMode::Proxy` requests (`RIOT_PROXY_URL`) to Riot Games API with edge caching for match details (24h) and leaderboards (5m).

## Access

- Only the endpoints the app calls are forwarded (`ALLOWED_PATHS` in `src/index.js`). Add new ones there when `src-tauri/src/api.rs` gains one.
- Requests that miss the cache are limited to 120 per minute per client IP (`[[ratelimits]]` in `wrangler.toml`, needs Wrangler 4.36 or newer). Over the limit the Worker answers 429 with `Retry-After`.
- Tests: `npm test` in the repository root.

## Deploy

```bash
cd worker
npx --yes wrangler login
npx --yes wrangler secret put RGAPI_KEY
npx --yes wrangler deploy
```

After deploying, Wrangler prints your Worker URL (e.g. `https://hexforge-riot-proxy.<your-subdomain>.workers.dev`).

Verify health:

```bash
curl https://hexforge-riot-proxy.<your-subdomain>.workers.dev/health
```

Then set `RIOT_PROXY_URL` in your local `.env` or CI build environment to that URL.
