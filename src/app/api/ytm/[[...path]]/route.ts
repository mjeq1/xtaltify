import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Proxy same-origin a la API Piped de YouTube Music.
 *
 * El sandbox/servidor SÍ puede hablar con Piped (a diferencia de las
 * instancias Invidious, que bloquean IPs de datacenter). Este endpoint
 * alimenta las búsquedas y las páginas de artista:
 *
 *   GET /api/ytm/search?q=…&filter=music_songs|music_albums|music_artists|music_playlists
 *   GET /api/ytm/channel/{channelId}
 *   GET /api/ytm/streams/{videoId}   ← respaldo de audio (sin caché:
 *                                       las URLs expiran y van ligadas
 *                                       a la IP/time de Piped)
 *
 * Con caché en memoria (búsquedas 10 min, canales 30 min) para que las
 * consultas repetidas (Inicio, artistas populares) sean instantáneas.
 */

const PIPED_BASES = ["https://api.piped.private.coffee"];
const TIMEOUT_MS = 12_000;

const FILTER_RE = /^(music_songs|music_albums|music_artists|music_playlists)$/;
const CHANNEL_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VIDEO_RE = /^[A-Za-z0-9_-]{6,20}$/;

interface CacheEntry {
  ts: number;
  body: string;
}

const cache = new Map<string, CacheEntry>();
const CACHE_MAX = 160;

function ttlFor(suffix: string): number {
  if (suffix.startsWith("search")) return 10 * 60 * 1000;
  if (suffix.startsWith("channel/")) return 30 * 60 * 1000;
  return 0;
}

function cacheGet(key: string, ttl: number): string | null {
  if (ttl <= 0) return null;
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttl) {
    cache.delete(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, hit);
  return hit.body;
}

function cacheSet(key: string, body: string) {
  cache.set(key, { ts: Date.now(), body });
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function pipedGet(target: string): Promise<{ status: number; body: string }> {
  let lastError = "Sin respuesta";
  for (const base of PIPED_BASES) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${base}${target}`, {
        signal: ctrl.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "Monocromo/1.0 (+ytm-search-client)",
        },
        cache: "no-store",
      });
      const body = await res.text();
      if (res.ok) return { status: res.status, body };
      // 4xx del upstream: no reintentar con otra base salvo 429
      if (res.status < 500 && res.status !== 429) return { status: res.status, body };
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError =
        (err as Error)?.name === "AbortError" ? "Timeout" : "Fallo de red";
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastError);
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ path?: string[] }> }
) {
  const { path } = await ctx.params;
  const segments = path ?? [];
  const route = segments[0] ?? "";
  const sp = req.nextUrl.searchParams;

  let target: string;
  if (route === "search") {
    const q = (sp.get("q") ?? "").trim();
    const filter = sp.get("filter") ?? "music_songs";
    if (!q) {
      return NextResponse.json({ error: "Falta el término de búsqueda." }, { status: 400 });
    }
    if (!FILTER_RE.test(filter)) {
      return NextResponse.json({ error: "Filtro no permitido." }, { status: 400 });
    }
    target = `/search?q=${encodeURIComponent(q)}&filter=${filter}`;
  } else if (route === "channel" && segments[1]) {
    const id = segments[1];
    if (!CHANNEL_RE.test(id)) {
      return NextResponse.json({ error: "Id de canal no válido." }, { status: 400 });
    }
    target = `/channel/${id}`;
  } else if (route === "streams" && segments[1]) {
    /* Respaldo de audio cuando Invidious cae: passthrough directo de
       /streams/{videoId}. NUNCA se cachea: la URL firmada que devuelve
       Piped expira pronto y está ligada a su IP en ese instante. */
    const id = segments[1];
    if (!VIDEO_RE.test(id)) {
      return NextResponse.json({ error: "Id de vídeo no válido." }, { status: 400 });
    }
    target = `/streams/${id}`;
  } else {
    return NextResponse.json(
      { error: "Ruta no soportada. Usa search, channel/{id} o streams/{id}." },
      { status: 404 }
    );
  }

  const suffix = segments.join("/");
  const cacheKey = `${suffix}${req.nextUrl.search}`;
  const ttl = ttlFor(suffix);

  const cached = cacheGet(cacheKey, ttl);
  if (cached) {
    return new NextResponse(cached, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Ytm-Cache": "hit",
      },
    });
  }

  try {
    const { status, body } = await pipedGet(target);
    const headers = new Headers({
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    if (status === 200) {
      /* Solo se cachean las rutas con TTL: las demás (streams) son
         perecederas y dejan de ser válidas en minutos. */
      if (ttl > 0) cacheSet(cacheKey, body);
      return new NextResponse(body, { status: 200, headers });
    }
    return new NextResponse(body, { status, headers });
  } catch (err) {
    return NextResponse.json(
      {
        error: `YouTube Music (Piped) no respondió: ${
          (err as Error)?.message ?? "error desconocido"
        }`,
      },
      { status: 502, headers: { "Access-Control-Allow-Origin": "*" } }
    );
  }
}
