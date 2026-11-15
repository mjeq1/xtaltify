/**
 * Resolvedor de carátulas cuadradas en ALTA resolución (solo servidor).
 *
 * Problema: las pistas de YouTube Music suelen llegar con la miniatura
 * del VÍDEO (`i.ytimg.com/vi/…/hqdefault.jpg`) como "portada". Esas
 * imágenes son 16:9 (o 4:3) con columnas de relleno de color horneadas
 * a los lados — al mostrarlas en un contenedor cuadrado se ven bordes
 * amarillos/difuminados que no pertenecen a la portada real.
 *
 * Cadena de resolución (la primera coincidencia fiable gana):
 *  1. iTunes Search API — carátulas cuadradas oficiales hasta 1200 px
 *     (`…/1200x1200bb.jpg`), gratis y sin clave. Cobertura global
 *     excelente, con huecos en algunos catálogos latinos.
 *  2. Búsqueda de YouTube Music filtrada por canciones — devuelve
 *     miniaturas cuadradas (`yt3.googleusercontent…=w544-h544-p-l90-rj`)
 *     con la cobertura del propio catálogo de YTM (Bad Bunny incluido).
 *
 * El emparejamiento es difuso por tokens (título + artista, con bonus
 * de álbum): una carátula equivocada es peor que una miniatura de
 * vídeo, así que el umbral es exigente.
 */

import { parseTrackItem, searchItems, upscaleThumb } from "@/lib/ytm";

const ITUNES_SEARCH = "https://itunes.apple.com/search";
const COVER_SIZE = 1200;
const FETCH_TIMEOUT_MS = 3500;
const YTM_TIMEOUT_MS = 6000;

/* Caché de proceso: clave `normTitle|normArtist`. El null también se
   cachea para no repetir búsquedas fallidas. Tope para no crecer sin
   límite en despliegues de larga vida. */
const CACHE_MAX = 2000;
const coverCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

/* ------------------------------------------------------------------ */
/* Normalización y puntuación                                          */
/* ------------------------------------------------------------------ */

const NOISE_RE =
  /\((?:official\s+)?(?:music\s+)?(?:video|audio|lyric[s]?\s+video|visualizer|visualiser|hd|hq|4k)\)|\[(?:official\s+)?(?:music\s+)?(?:video|audio|lyric[s]?\s+video|visualizer|hd|hq)\]|\b(?:feat|ft|with|prod(?:uced)?\.?|prod by)\b[^)\]]*|[-–—]\s*(?:single|ep|album|official\s+\w+|audio\s+\w+|music\s+\w+)\s*$|\b(?:remaster(?:ed)?|radio\s+edit|extended|bonus\s+track)\b/gi;

/** minúsculas, sin diacríticos, sin ruido de vídeo/remix, tokens. */
function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(NOISE_RE, " ")
    .replace(/&/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(s: string): string[] {
  const t = norm(s).split(" ").filter(Boolean);
  return t.filter((w) => w.length > 1 || /^\d$/.test(w));
}

/** Ratio de tokens de `a` presentes en `b` (0..1), insensible al orden. */
function overlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let hits = 0;
  for (const t of a) if (setB.has(t)) hits++;
  return hits / a.length;
}

/** Los artistas de YTM llegan como "A, B" o "A x B": cualquiera vale. */
function splitArtists(s: string): string[][] {
  return s
    .split(/(?:,\s*|\s+x\s+|\s*&\s+)/i)
    .map((a) => tokens(a))
    .filter((a) => a.length > 0);
}

/**
 * Puntuación de un candidato (título/artista/álbum normalizados)
 * frente a la pista consultada. 0 si no es aceptable.
 */
function scoreMatch(
  rTitle: string,
  rArtist: string,
  rAlbum: string | undefined,
  title: string,
  artist: string,
  album?: string
): number {
  const qTitle = tokens(title);
  const qArtists = splitArtists(artist);
  const rTitleT = tokens(rTitle);
  const rArtistT = tokens(rArtist);

  const titleScore = overlap(qTitle, rTitleT);
  /* el artista del candidato puede listar varios: p. ej. "A & B" contra "A" */
  const artistScore = Math.max(
    0,
    ...qArtists.map((qa) => overlap(qa, rArtistT)),
    qArtists.length ? overlap(rArtistT, qArtists[0]) : 0
  );

  if (titleScore < 0.6 || artistScore < 0.5) return 0;

  let score = titleScore * 0.6 + artistScore * 0.4;
  if (album && norm(album) && rAlbum) {
    if (overlap(tokens(album), tokens(rAlbum)) >= 0.6) score += 0.15;
  }
  return score;
}

/* ------------------------------------------------------------------ */
/* Fuente 1: iTunes Search API                                         */
/* ------------------------------------------------------------------ */

interface ITunesResult {
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  artworkUrl100?: string;
}

function itunesHiRes(url: string, size = COVER_SIZE): string {
  return url.replace(/\/\d+x\d+bb\.(jpg|png)/, `/${size}x${size}bb.jpg`);
}

async function itunesSearch(
  term: string,
  limit: number
): Promise<ITunesResult[]> {
  const url = `${ITUNES_SEARCH}?term=${encodeURIComponent(term)}&entity=song&limit=${limit}`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ac.signal,
      headers: { "User-Agent": "MonocromoApp/1.0" },
      next: { revalidate: 86_400 },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: ITunesResult[] };
    return data.results ?? [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function itunesCover(
  title: string,
  artist: string,
  album?: string
): Promise<string | null> {
  const term = [title, artist, album && norm(album) ? album : ""]
    .filter(Boolean)
    .join(" ");
  const results = await itunesSearch(term, 12);
  let best: { url: string; score: number } | null = null;
  for (const r of results) {
    if (!r.artworkUrl100 || !r.trackName) continue;
    const score = scoreMatch(
      r.trackName,
      r.artistName ?? "",
      r.collectionName,
      title,
      artist,
      album
    );
    if (score >= 0.7 && (!best || score > best.score)) {
      best = { url: itunesHiRes(r.artworkUrl100), score };
    }
  }
  return best?.url ?? null;
}

/* ------------------------------------------------------------------ */
/* Fuente 2: búsqueda de canciones en YouTube Music                    */
/* ------------------------------------------------------------------ */

/** Miniatura de vídeo (16:9 con relleno): no sirve como portada. */
const VIDEO_THUMB_RE = /i\.ytimg\.com\/vi\//;

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms)),
  ]);
}

async function ytmCover(
  title: string,
  artist: string,
  album?: string
): Promise<string | null> {
  try {
    const term = [title, artist].filter(Boolean).join(" ");
    const items = await withTimeout(searchItems(term, "songs"), YTM_TIMEOUT_MS);
    let best: { url: string; score: number } | null = null;
    for (const item of items.slice(0, 12)) {
      const t = parseTrackItem(item);
      if (!t?.artwork || VIDEO_THUMB_RE.test(t.artwork)) continue;
      const score = scoreMatch(t.title, t.artist, t.album, title, artist, album);
      if (score >= 0.7 && (!best || score > best.score)) {
        best = { url: upscaleThumb(t.artwork), score };
      }
    }
    return best?.url ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* API pública                                                         */
/* ------------------------------------------------------------------ */

/**
 * Portada cuadrada hi-res para una pista.
 * Devuelve null si ninguna fuente da una coincidencia fiable (se
 * mantiene la portada original — la miniatura de vídeo o la del álbum).
 */
export async function resolveCover(opts: {
  title: string;
  artist: string;
  album?: string;
}): Promise<string | null> {
  const { title, artist, album } = opts;
  if (!title?.trim()) return null;
  const key = `${norm(title)}|${norm(artist)}`;
  if (coverCache.has(key)) return coverCache.get(key) ?? null;
  const running = inflight.get(key);
  if (running) return running;

  const p = (async () => {
    const itunes = await itunesCover(title, artist, album);
    if (itunes) return itunes;
    return ytmCover(title, artist, album);
  })()
    .catch(() => null)
    .finally(() => inflight.delete(key))
    .then((url) => {
      if (coverCache.size >= CACHE_MAX) coverCache.clear();
      coverCache.set(key, url);
      return url;
    });

  inflight.set(key, p);
  return p;
}
