import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Letras sincronizadas vía LRCLIB (lrclib.net, API pública sin clave).
 *
 *   GET /api/lyrics?artist=…&title=…[&album=…][&duration=segundos]
 *
 * Estrategia:
 *  1. GET /api/get con artista + título (+ álbum y duración si llegan)
 *     para un emparejamiento exacto.
 *  2. Si no hay coincidencia, /api/search y se elige la pista cuya
 *     duración quede más cerca de la pedida.
 *
 * Caché en memoria (24 h) para no repetir peticiones.
 */

const LRCLIB = "https://lrclib.net";
const UA = "Monocromo/1.0 (reproductor de musica)";
const TIMEOUT_MS = 8_000;

interface LrcHit {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

interface CacheEntry {
  ts: number;
  payload: unknown;
}

const CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_MAX = 300;
const cache = new Map<string, CacheEntry>();

function cacheGet(key: string): unknown | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return hit.payload;
}

function cacheSet(key: string, payload: unknown) {
  cache.set(key, { ts: Date.now(), payload });
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function lrcFetch(path: string): Promise<{ status: number; data: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${LRCLIB}${path}`, {
      signal: ctrl.signal,
      headers: { Accept: "application/json", "User-Agent": UA },
      cache: "no-store",
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function pickFromSearch(hits: LrcHit[], duration: number | null): LrcHit | null {
  const playable = hits.filter((h) => h.syncedLyrics || h.plainLyrics);
  if (playable.length === 0) return null;
  if (duration == null) return playable[0] ?? null;
  let best: LrcHit | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const h of playable) {
    const d = h.duration ?? 0;
    const delta = d > 0 ? Math.abs(d - duration) : Number.POSITIVE_INFINITY;
    if (delta < bestDelta) {
      bestDelta = delta;
      best = h;
    }
  }
  return best ?? playable[0] ?? null;
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const artist = (sp.get("artist") ?? "").trim().slice(0, 120);
  const title = (sp.get("title") ?? "").trim().slice(0, 160);
  const album = (sp.get("album") ?? "").trim().slice(0, 160);
  const durationRaw = Number(sp.get("duration"));
  const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : null;

  if (!artist || !title) {
    return NextResponse.json(
      { error: "Faltan el artista o el título." },
      { status: 400 }
    );
  }

  const key = `${artist.toLowerCase()}¦${title.toLowerCase()}¦${duration ?? ""}`;
  const cached = cacheGet(key);
  if (cached !== null) {
    return NextResponse.json(cached, { headers: { "X-Lyrics-Cache": "hit" } });
  }

  try {
    // 1) Emparejamiento exacto
    const params = new URLSearchParams({
      artist_name: artist,
      track_name: title,
    });
    if (album) params.set("album_name", album);
    if (duration != null) params.set("duration", String(duration));

    const exact = await lrcFetch(`/api/get?${params.toString()}`);
    let hit: LrcHit | null = null;
    if (exact.status === 200 && exact.data && typeof exact.data === "object") {
      hit = exact.data as LrcHit;
    }

    // 2) Búsqueda difusa con la duración como guía
    if (!hit || !(hit.syncedLyrics || hit.plainLyrics)) {
      const searchParams = new URLSearchParams({
        track_name: title,
        artist_name: artist,
      });
      const search = await lrcFetch(`/api/search?${searchParams.toString()}`);
      if (search.status === 200 && Array.isArray(search.data)) {
        hit = pickFromSearch(search.data as LrcHit[], duration) ?? hit;
      }
    }

    const payload =
      hit && (hit.syncedLyrics || hit.plainLyrics)
        ? {
            found: true,
            synced: hit.syncedLyrics ?? null,
            plain: hit.plainLyrics ?? null,
            trackName: hit.trackName,
            artistName: hit.artistName,
            albumName: hit.albumName ?? null,
          }
        : { found: false, synced: null, plain: null };

    cacheSet(key, payload);
    return NextResponse.json(payload);
  } catch {
    return NextResponse.json(
      { found: false, synced: null, plain: null, error: "No se pudo contactar el servicio de letras." },
      { status: 200 }
    );
  }
}
