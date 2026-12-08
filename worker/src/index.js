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

function resolveTargetUrl(request) {
  const targetHeader = request.headers.get("X-Riot-Target");
  if (targetHeader) {
    let parsed;
    try {
      parsed = new URL(targetHeader);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
      return null;
    }
    if (
      !parsed.pathname.startsWith("/riot/") &&
      !parsed.pathname.startsWith("/tft/") &&
      !parsed.pathname.startsWith("/lol/")
    ) {
      return null;
    }
    return parsed;
  }

  // Fallback for direct curl/browser testing without X-Riot-Target header
  const reqUrl = new URL(request.url);
  const riotPath = reqUrl.pathname.replace(/^\/api\/riot\/v1/, "");
  if (!riotPath.startsWith("/")) return null;
  const host = riotPath.startsWith("/riot/account/")
    ? "asia.api.riotgames.com"
    : riotPath.startsWith("/tft/match/")
    ? "sea.api.riotgames.com"
    : "vn2.api.riotgames.com";
  return new URL(`https://${host}${riotPath}${reqUrl.search}`);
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

    const targetUrl = resolveTargetUrl(request);
    if (!targetUrl) {
      return Response.json({ error: "Invalid Riot target URL" }, { status: 400 });
    }

    const ttl = getCacheTtl(targetUrl.pathname);
    const cache = caches.default;
    const cacheKey = new Request(targetUrl.toString(), { method: "GET" });

    if (ttl > 0) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return cached;
      }
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: "GET",
      headers: {
        "X-Riot-Token": env.RGAPI_KEY,
        "User-Agent": "HexForge-Riot-Proxy/1.0",
      },
    });

    const body = await upstream.arrayBuffer();
    const headers = new Headers();
    headers.set(
      "Content-Type",
      upstream.headers.get("Content-Type") || "application/json; charset=utf-8"
    );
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
