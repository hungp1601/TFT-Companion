const ALLOWED_HOSTS = new Set([
  "americas.api.riotgames.com",
  "europe.api.riotgames.com",
  "asia.api.riotgames.com",
  "sea.api.riotgames.com",
  "br1.api.riotgames.com",
  "eun1.api.riotgames.com",
  "euw1.api.riotgames.com",
  "jp1.api.riotgames.com",
  "kr.api.riotgames.com",
  "la1.api.riotgames.com",
  "la2.api.riotgames.com",
  "me1.api.riotgames.com",
  "na1.api.riotgames.com",
  "oc1.api.riotgames.com",
  "ph2.api.riotgames.com",
  "ru.api.riotgames.com",
  "sg2.api.riotgames.com",
  "th2.api.riotgames.com",
  "tr1.api.riotgames.com",
  "tw2.api.riotgames.com",
  "vn2.api.riotgames.com",
]);

function getCacheTtl(pathname) {
  // Match details are immutable -> cache 24h
  if (/^\/tft\/match\/v1\/matches\/[^/]+$/.test(pathname)) {
    return 86400;
  }
  // Leaderboards & account lookups -> cache 5m
  if (
    pathname.startsWith("/tft/league/v1/challenger") ||
    pathname.startsWith("/tft/league/v1/grandmaster") ||
    pathname.startsWith("/tft/league/v1/master") ||
    pathname.startsWith("/riot/account/v1/")
  ) {
    return 300;
  }
  return 0;
}

// Exactly the endpoints the app calls (src-tauri/src/api.rs). Add new ones here too.
const ALLOWED_PATHS = [
  /^\/riot\/account\/v1\/accounts\/by-riot-id\/[^/]+\/[^/]+$/,
  /^\/riot\/account\/v1\/accounts\/by-puuid\/[^/]+$/,
  /^\/riot\/account\/v1\/active-shards\/by-game\/tft\/by-puuid\/[^/]+$/,
  /^\/riot\/account\/v1\/region\/by-game\/tft\/by-puuid\/[^/]+$/,
  /^\/tft\/summoner\/v1\/summoners\/by-puuid\/[^/]+$/,
  /^\/tft\/match\/v1\/matches\/by-puuid\/[^/]+\/ids$/,
  /^\/tft\/match\/v1\/matches\/[^/]+$/,
  /^\/tft\/league\/v1\/by-puuid\/[^/]+$/,
  /^\/tft\/league\/v1\/(challenger|grandmaster|master)$/,
  /^\/tft\/league\/v1\/entries\/[A-Z]+\/(I|II|III|IV)$/,
  /^\/tft\/league\/v1\/rated-ladders\/[A-Z_]+\/top$/,
  /^\/tft\/status\/v1\/platform-data$/,
  /^\/lol\/spectator\/tft\/v5\/active-games\/by-puuid\/[^/]+$/,
];

function isAllowedRiotPath(pathname) {
  return ALLOWED_PATHS.some((re) => re.test(pathname));
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function resolveTargetUrl(request) {
  const targetHeader = request.headers.get("X-Riot-Target");
  if (targetHeader) {
    let parsed;
    try {
      parsed = new URL(targetHeader);
    } catch {
      return null;
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.port !== "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      !ALLOWED_HOSTS.has(parsed.hostname) ||
      !isAllowedRiotPath(parsed.pathname)
    ) {
      return null;
    }
    return new URL(`https://${parsed.hostname}${parsed.pathname}${parsed.search}`);
  }

  // Fallback for direct curl/browser testing without X-Riot-Target header
  let reqUrl;
  try {
    reqUrl = new URL(request.url);
  } catch {
    return null;
  }
  const riotPath = reqUrl.pathname.replace(/^\/api\/riot\/v1/, "");
  if (!isAllowedRiotPath(riotPath)) return null;
  const host = riotPath.startsWith("/riot/account/")
    ? "asia.api.riotgames.com"
    : riotPath.startsWith("/tft/match/")
    ? "sea.api.riotgames.com"
    : "vn2.api.riotgames.com";
  try {
    return new URL(`https://${host}${riotPath}${reqUrl.search}`);
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed" }, { status: 405 });
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === "/health" || reqUrl.pathname === "/") {
      return Response.json({
        ok: true,
        service: "hexforge-riot-proxy",
        configured: Boolean(env.RGAPI_KEY),
      });
    }

    if (!reqUrl.pathname.startsWith("/api/riot/v1/")) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }

    if (!env.RGAPI_KEY) {
      return Response.json(
        { error: "RGAPI_KEY secret is not configured on Worker" },
        { status: 500 }
      );
    }

    // Require shared app token when PROXY_AUTH_TOKEN secret is configured on Worker
    if (env.PROXY_AUTH_TOKEN) {
      const provided = request.headers.get("X-HexForge-Token") || "";
      if (!timingSafeEqual(provided, env.PROXY_AUTH_TOKEN)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const targetUrl = resolveTargetUrl(request);
    if (!targetUrl) {
      return Response.json({ error: "Invalid Riot target URL" }, { status: 400 });
    }

    const ttl = getCacheTtl(targetUrl.pathname);
    const cache = caches.default;
    // Key cache on Worker's own origin so caches.default works on custom domains
    const cacheKey = new Request(
      `https://${reqUrl.host}/__cache/${targetUrl.hostname}${targetUrl.pathname}${targetUrl.search}`,
      { method: "GET" }
    );

    if (ttl > 0) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return cached;
      }
    }

    // Counted only here, so cached answers stay free. Without the binding there is no limit.
    if (env.RATE_LIMITER) {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      if (!success) {
        return Response.json(
          { error: "Too many requests" },
          { status: 429, headers: { "Retry-After": "10", "Cache-Control": "no-store" } }
        );
      }
    }

    let upstream;
    try {
      upstream = await fetch(targetUrl.toString(), {
        method: "GET",
        headers: {
          "X-Riot-Token": env.RGAPI_KEY,
          "User-Agent": "HexForge-Riot-Proxy/1.0",
        },
        cf:
          ttl > 0
            ? {
                cacheEverything: true,
                cacheTtlByStatus: { "200-299": ttl, "400-599": 0 },
              }
            : undefined,
      });
    } catch {
      return Response.json({ error: "Upstream Riot API unreachable" }, { status: 502 });
    }

    const body = await upstream.arrayBuffer();
    const headers = new Headers();
    headers.set(
      "Content-Type",
      upstream.headers.get("Content-Type") || "application/json; charset=utf-8"
    );
    const retryAfter = upstream.headers.get("Retry-After");
    if (retryAfter) {
      headers.set("Retry-After", retryAfter);
    }
    if (upstream.ok && ttl > 0) {
      headers.set("Cache-Control", `public, max-age=${ttl}`);
    } else {
      headers.set("Cache-Control", "no-store");
    }

    const response = new Response(body, {
      status: upstream.status,
      headers,
    });

    if (upstream.ok && ttl > 0) {
      ctx.waitUntil(cache.put(cacheKey, response.clone()));
    }

    return response;
  },
};
