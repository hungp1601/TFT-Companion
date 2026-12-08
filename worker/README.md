# HexForge Riot API Proxy (Cloudflare Worker)

Lightweight Cloudflare Worker that keeps your `RGAPI_KEY` secret on Cloudflare's edge and proxies HexForge Companion's `ApiMode::Proxy` requests (`RIOT_PROXY_URL`) to Riot Games API with edge caching for match details (24h) and leaderboards (5m).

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
