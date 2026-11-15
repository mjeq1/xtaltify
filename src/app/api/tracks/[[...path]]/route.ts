import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Proxy same-origin para tracks.monochrome.st.
 *
 * El navegador normalmente llama a la fuente oficial directamente, pero si
 * su red no llega al dominio puede enrutarse por aquí. Transmite JSON y
 * rangos de audio (Accept-Ranges) para que el <audio> pueda hacer seek.
 *
 * Caché en memoria: la conectividad con la fuente puede ser lenta
 * (7-14 s), así que las respuestas JSON de metadatos se cachean
 * (búsquedas 10 min, álbumes/artistas 30 min) para que las consultas
 * repetidas (portada, artistas populares) sean instantáneas. Los
 * streams de audio NO se cachean (se transmiten tal cual).
 */

const UPSTREAM = "https://tracks.monochrome.st";
const TIMEOUT_MS = 9_000;

interface CacheEntry {
  ts: number;
  status: number;
  contentType: string;
  body: string;
}

const CACHE_MAX = 120;
const cache = new Map<string, CacheEntry>();

function ttlFor(suffix: string): number {
  if (suffix.startsWith("search")) return 10 * 60 * 1000;
  if (suffix.startsWith("releases/") || suffix.startsWith("artists/")) {
    return 30 * 60 * 1000;
  }
  return 0; // sin caché (audio y demás)
}

function cacheGet(key: string, ttl: number): CacheEntry | null {
  if (ttl <= 0) return null;
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > ttl) {
    cache.delete(key);
    return null;
  }
  // refresca posición (LRU aproximado)
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function cacheSet(key: string, entry: CacheEntry) {
  cache.set(key, entry);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  const { path } = await ctx.params;
  const suffix = (path ?? []).join("/");
  if (!suffix) {
    return NextResponse.json({ error: "Falta la ruta" }, { status: 400 });
  }

  const cacheKey = `${suffix}${req.nextUrl.search}`;
  const ttl = ttlFor(suffix);

  // 1) Caché (solo JSON, nunca con Range)
  if (ttl > 0 && !req.headers.get("range")) {
    const hit = cacheGet(cacheKey, ttl);
    if (hit) {
      return new NextResponse(hit.body, {
        status: hit.status,
        headers: {
          "Content-Type": hit.contentType,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "X-Tracks-Cache": "hit",
        },
      });
    }
  }

  const target = `${UPSTREAM}/${suffix}${req.nextUrl.search}`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const range = req.headers.get("range");
    const upstream = await fetch(target, {
      signal: ctrl.signal,
      headers: {
        Accept: req.headers.get("accept") ?? "application/json",
        ...(range ? { Range: range } : {}),
        "User-Agent": "Monocromo/1.0 (+tracks-api-client)",
      },
      cache: "no-store",
    });

    const headers = new Headers();
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", "no-store");

    // 2) Guardar en caché si es JSON de metadatos y sin errores
    if (ttl > 0 && !range && upstream.ok) {
      const ct = upstream.headers.get("content-type") ?? "application/json";
      if (ct.includes("json")) {
        const body = await upstream.text();
        cacheSet(cacheKey, {
          ts: Date.now(),
          status: upstream.status,
          contentType: ct,
          body,
        });
        return new NextResponse(body, { status: upstream.status, headers });
      }
    }

    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    const msg =
      (err as Error)?.name === "AbortError"
        ? "Timeout al contactar la fuente oficial"
        : "No se pudo contactar la fuente oficial";
    return NextResponse.json(
      { error: msg },
      { status: 502, headers: { "Access-Control-Allow-Origin": "*" } }
    );
  } finally {
    clearTimeout(timer);
  }
}
