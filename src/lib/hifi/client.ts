"use client";

/**
 * Fachada de catálogo de música.
 *
 * Prioridad de fuentes (nov 2026):
 *  1. YouTube Music — búsqueda vía Piped (nuestro servidor) y audio vía
 *     Invidious desde el navegador del usuario (src/lib/ytm).
 *  2. tracks.monochrome.st — backend oficial de monochrome (actualmente
 *     caído, 523), se mantiene por si revive.
 *  3. Instancias hifi-api del usuario — respaldo.
 *
 * Las funciones públicas (search, getAlbum, getArtist, resolveStream,
 * loadHome, loadRadio) despachan a la fuente adecuada; las internals
 * `hifi*` conservan la lógica original de instancias con failover:
 *  1. Fetch directo del navegador a cada instancia (modelo monochrome).
 *  2. Si falla por red/CORS, reintenta vía `/api/hifi/proxy?url=…`.
 *  3. Rota ante 429/5xx/timeout; un 404 también prueba la siguiente.
 */

import {
  tracksGetAlbum,
  tracksGetArtist,
  tracksResolveForeign,
  tracksSearch,
  tracksStreamUrl,
  TracksError,
} from "@/lib/tracks/client";
import { parseTracksId } from "@/lib/tracks/types";
import {
  ytmGetAlbum,
  ytmGetArtist,
  ytmGetPlaylist,
  ytmPrefetch,
  ytmResolveStream,
  ytmSearch,
  ytmSearchOne,
  type YtmOneResults,
} from "@/lib/ytm/client";
import { makeYtmId, parseYtmId } from "@/lib/ytm/types";
import { getAlbumHint } from "@/lib/hifi/album-hints";

import type {
  AudioQuality,
  BtsManifest,
  RawAlbumResponse,
  RawArtistResponse,
  RawLyricsResponse,
  RawPlaybackInfo,
  RawPlaylistResponse,
  RawSearchResponse,
  RawTrack,
  RawTrackResponse,
} from "./types";
import { qualityFallbackChain } from "./types";
import { instances } from "./instances";
import {
  findSection,
  normalizeAlbum,
  normalizeArtist,
  normalizePlaylist,
  normalizeTrack,
  sectionItems,
} from "./normalize";
import type {
  AlbumDetail,
  ArtistDetail,
  HomeFeed,
  PlaylistDetail,
  Track,
} from "@/lib/types";

export class HifiError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "no-instances"
      | "all-failed"
      | "not-found"
      | "unplayable"
      | "bad-response"
  ) {
    super(message);
    this.name = "HifiError";
  }
}

const TIMEOUT_MS = 12_000;
const PROXY = "/api/hifi/proxy?url=";

export interface ResolvedStream {
  url: string;
  quality: string;
  bitDepth?: number;
  sampleRate?: number;
  mimeType?: string;
  codecs?: string;
}

/* ───────────────────── Núcleo con failover ───────────────────── */

function joinUrl(base: string, path: string): string {
  const p = path.startsWith("/") ? path : `/${path}`;
  return base.endsWith("/") ? base + p.slice(1) : base + p;
}

async function fetchWithTimeout(url: string, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { Accept: "application/json" } });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/** Ejecuta `path` (ruta hifi-api) contra las instancias con failover. */
export async function hifiRequest<T = unknown>(
  path: string,
  opts: { signal?: AbortSignal } = {}
): Promise<{ data: T; instanceUrl: string }> {
  let list = instances.getOrdered();

  let lastError = "";
  let anyTimeoutOrRateLimit = false;

  for (const inst of list) {
    const target = joinUrl(inst.url, path);
    try {
      let res: Response;
      try {
        res = await fetchWithTimeout(target, opts.signal);
      } catch (directErr) {
        if (opts.signal?.aborted) throw directErr;
        // Fallo de red/CORS → probar vía proxy same-origin
        try {
          res = await fetchWithTimeout(PROXY + encodeURIComponent(target), opts.signal);
        } catch {
          throw directErr;
        }
      }

      if (res.status === 429 || res.status >= 500) {
        anyTimeoutOrRateLimit = true;
        lastError = `HTTP ${res.status} en ${inst.url}`;
        instances.recordFailure(inst.url, `HTTP ${res.status}`);
        continue;
      }
      if (res.status === 404) {
        lastError = `No encontrado en ${inst.url}`;
        continue; // otra instancia puede tenerlo
      }
      if (!res.ok) {
        lastError = `HTTP ${res.status} en ${inst.url}`;
        instances.recordFailure(inst.url, `HTTP ${res.status}`);
        continue;
      }

      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastError = `Respuesta no válida de ${inst.url}`;
        instances.recordFailure(inst.url, "JSON inválido");
        continue;
      }
      instances.recordSuccess(inst.url, undefined, undefined);
      return { data: json as T, instanceUrl: inst.url };
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && opts.signal?.aborted) throw err;
      lastError = `Error de red con ${inst.url}`;
      instances.recordFailure(inst.url, "sin conexión");
    }
  }

  if (lastError.includes("No encontrado")) {
    throw new HifiError("No encontramos ese contenido en ninguna instancia.", "not-found");
  }
  throw new HifiError(
    anyTimeoutOrRateLimit
      ? "Las instancias están saturadas o caídas. Prueba otra vez en un momento."
      : "Ninguna fuente respondió. Revisa tu conexión e inténtalo de nuevo.",
    "all-failed"
  );
}

/* ───────────────────── API pública ───────────────────── */

export interface SearchResults {
  tracks: Track[];
  albums: ReturnType<typeof normalizeAlbum>[];
  artists: ReturnType<typeof normalizeArtist>[];
  playlists: ReturnType<typeof normalizePlaylist>[];
}

async function hifiSearch(q: string, signal?: AbortSignal): Promise<SearchResults> {
  const { data } = await hifiRequest<RawSearchResponse>(
    `/search/?q=${encodeURIComponent(q)}&limit=24`,
    { signal }
  );

  const rawTracks = findSection(data, ["tracks"])?.items ?? [];
  const rawAlbums = findSection(data, ["albums"])?.items ?? [];
  const rawArtists = findSection(data, ["artists"])?.items ?? [];
  const rawPlaylists = findSection(data, ["playlists"])?.items ?? [];

  return {
    tracks: rawTracks
      .filter((t): t is RawTrack => !!t && typeof (t as RawTrack).title === "string")
      .map(normalizeTrack),
    albums: rawAlbums
      .filter((a) => !!a && typeof (a as { title?: string }).title === "string")
      .map((a) => normalizeAlbum(a as Parameters<typeof normalizeAlbum>[0])),
    artists: rawArtists
      .filter((a) => !!a && typeof (a as { name?: string }).name === "string")
      .map((a) => normalizeArtist(a as Parameters<typeof normalizeArtist>[0])),
    playlists: rawPlaylists
      .filter((p) => !!p && typeof (p as { title?: string }).title === "string")
      .map((p) => normalizePlaylist(p as Parameters<typeof normalizePlaylist>[0])),
  };
}

async function hifiGetAlbum(id: string, signal?: AbortSignal): Promise<AlbumDetail> {
  const { data } = await hifiRequest<RawAlbumResponse>(
    `/album/?id=${encodeURIComponent(id)}&limit=100`,
    { signal }
  );
  const rawAlbum = data.data ?? data.album ?? (data as unknown as { title?: string });
  if (!rawAlbum || !(rawAlbum as { title?: string }).title) {
    throw new HifiError("Respuesta de álbum vacía.", "bad-response");
  }
  const rawItems = sectionItems(data.items) ?? [];
  const rawTracks = sectionItems(data.tracks);
  const trackSource = rawItems.length > 0 ? rawItems : rawTracks;
  const tracks = trackSource
    .filter((t): t is RawTrack => !!t && typeof (t as RawTrack).title === "string")
    .map(normalizeTrack);
  return {
    album: normalizeAlbum(rawAlbum as Parameters<typeof normalizeAlbum>[0]),
    tracks,
    copyright: (rawAlbum as { copyright?: string }).copyright,
  };
}

async function hifiGetArtist(id: string, signal?: AbortSignal): Promise<ArtistDetail> {
  const { data } = await hifiRequest<RawArtistResponse>(
    `/artist/?id=${encodeURIComponent(id)}`,
    { signal }
  );
  const rawName =
    data.data?.name ?? data.artist?.name ?? data.name;
  if (!rawName) throw new HifiError("Respuesta de artista vacía.", "bad-response");

  const picture = data.data?.picture ?? data.artist?.picture ?? data.picture ?? null;
  const rawAlbums = sectionItems(data.albums);
  const rawSingles = sectionItems(data.singles ?? data.eps);
  const rawTop = sectionItems(data.topTracks);

  const albums = [...rawAlbums, ...rawSingles]
    .filter((a) => !!a && typeof (a as { title?: string }).title === "string")
    .map((a) => normalizeAlbum(a as Parameters<typeof normalizeAlbum>[0]));

  let songs = rawTop
    .filter((t): t is RawTrack => !!t && typeof (t as RawTrack).title === "string")
    .map(normalizeTrack);

  // Sin top tracks: si hay álbumes, no las cargamos aquí (la vista pedirá
  // el primer álbum como respaldo).
  return {
    name: rawName,
    avatar: picture ?? undefined,
    description: data.bio,
    popularity: data.data?.popularity ?? data.artist?.popularity,
    songs,
    albums,
  };
}

export async function getPlaylist(
  id: string,
  signal?: AbortSignal
): Promise<PlaylistDetail> {
  /* Las playlists de YouTube llegan de dos formas: "ytmpl:PL…" (búsqueda
     vía Piped) y "VL…" pelado (home). Ambas van PRIMERO al proxy
     same-origin (youtubei.js en el servidor): las instancias Invidious
     públicas están caídas o tras challenges anti-bot y desde el
     navegador tardan ~5 s en fallar; Invidious directo queda de
     respaldo. Las "pl-…" (Tidal) siguen su camino de instancia hifi. */
  const ytm = parseYtmId(id);
  const isYtPlaylist =
    (ytm && (ytm.kind === "playlist" || ytm.kind === "album")) ||
    id.startsWith("VL");
  if (isYtPlaylist) {
    const raw = ytm ? ytm.raw : id;
    /* La ruta del servidor espera el formato "VL…". */
    const browseId = raw.startsWith("VL")
      ? raw
      : /^[A-Za-z0-9_-]{10,}$/.test(raw)
        ? `VL${raw}`
        : null;
    if (browseId) {
      const detail = await fetch(
        `/api/playlist/${encodeURIComponent(browseId)}`,
        { signal }
      )
        .then(async (r) => (r.ok ? ((await r.json()) as PlaylistDetail) : null))
        .catch(() => null);
      if (detail && detail.tracks?.length) {
        const playlistId = ytm ? ytm.raw : raw;
        return {
          ...detail,
          playlist: {
            ...detail.playlist,
            id: makeYtmId("playlist", playlistId),
          },
          tracks: detail.tracks.map((t) => ({
            ...t,
            id: makeYtmId("track", t.id),
            artistId:
              t.artistId && t.artistId.startsWith("UC")
                ? makeYtmId("artist", t.artistId)
                : t.artistId,
            albumId: t.albumId ? makeYtmId("album", t.albumId) : t.albumId,
          })),
        };
      }
    }
    /* Respaldo: Invidious directo (usa el id pelado, sin "VL"). */
    const rawId = ytm ? ytm.raw : id.startsWith("VL") ? id.slice(2) : id;
    return ytmGetPlaylist(rawId, signal);
  }
  const { data } = await hifiRequest<RawPlaylistResponse>(
    `/playlist/?id=${encodeURIComponent(id)}&limit=100`,
    { signal }
  );
  const raw = data.data ?? data.playlist ?? data;
  if (!raw || !(raw as { title?: string }).title) {
    throw new HifiError("Respuesta de playlist vacía.", "bad-response");
  }
  const rawItems = sectionItems(data.items);
  const rawTracks = sectionItems(data.tracks);
  const trackSource = rawItems.length > 0 ? rawItems : rawTracks;
  const tracks = trackSource
    .filter((t): t is RawTrack => !!t && typeof (t as RawTrack).title === "string")
    .map(normalizeTrack);
  return {
    playlist: normalizePlaylist(raw as Parameters<typeof normalizePlaylist>[0]),
    description: (raw as { description?: string }).description,
    tracks,
  };
}

export async function getLyrics(
  trackId: string,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    const { data } = await hifiRequest<RawLyricsResponse>(
      `/lyrics/?id=${encodeURIComponent(trackId)}`,
      { signal }
    );
    const raw = data.data?.lyrics ?? data.lyrics;
    if (!raw) return null;
    if (typeof raw === "string") return raw;
    return null;
  } catch {
    return null;
  }
}

/* ───────────────────── Streams ───────────────────── */

function decodeManifest(manifest: string): BtsManifest | null {
  try {
    // Base64 → JSON (formato application/vnd.tidal.bts)
    const isPlainJson = manifest.trimStart().startsWith("{");
    const text = isPlainJson
      ? manifest
      : atob(manifest);
    const parsed = JSON.parse(text) as BtsManifest;
    if (Array.isArray(parsed.urls) && parsed.urls.length > 0) return parsed;
    return null;
  } catch {
    return null;
  }
}

/** Elige la mejor URL del manifiesto (prioriza FLAC/lossless). */
function pickBestUrl(manifest: BtsManifest): string | null {
  const urls = manifest.urls ?? [];
  if (urls.length === 0) return null;
  if (urls.length === 1) return urls[0];
  const priority = ["flac", "hi_res", "hires", "lossless", "high", "low"];
  const scored = urls.map((u) => {
    const low = String(u).toLowerCase();
    let score = priority.findIndex((k) => low.includes(k));
    if (score === -1) score = 999;
    return { u, score };
  });
  scored.sort((a, b) => a.score - b.score);
  return scored[0].u;
}

function extractPlaybackInfo(data: RawTrackResponse): RawPlaybackInfo | null {
  return data.data ?? data.info ?? (data.manifest ? (data as RawPlaybackInfo) : null);
}

const streamCache = new Map<string, ResolvedStream>();
const STREAM_TTL = 20 * 60 * 1000;
const streamCacheMeta = new Map<string, number>();

/**
 * Resuelve la URL de reproducción de una pista con la cadena de calidades:
 * preferida → Hi-Res → Lossless → Alta → Baja.
 */
async function hifiResolveStream(
  trackId: string,
  preferred: AudioQuality,
  signal?: AbortSignal
): Promise<ResolvedStream> {
  const cacheKey = `${trackId}:${preferred}`;
  const cached = streamCache.get(cacheKey);
  if (cached && Date.now() - (streamCacheMeta.get(cacheKey) ?? 0) < STREAM_TTL) {
    return cached;
  }

  const qualities = qualityFallbackChain(preferred);
  let lastReason = "";

  for (const quality of qualities) {
    try {
      const { data } = await hifiRequest<RawTrackResponse>(
        `/track/?id=${encodeURIComponent(trackId)}&quality=${quality}`,
        { signal }
      );
      const info = extractPlaybackInfo(data);
      if (!info?.manifest) {
        lastReason = "sin manifiesto";
        continue;
      }
      if (
        info.manifestMimeType?.includes("dash") ||
        info.manifestMimeType?.includes("xml")
      ) {
        lastReason = "solo DASH";
        continue;
      }
      const manifest = decodeManifest(info.manifest);
      if (!manifest) {
        lastReason = "manifiesto ilegible";
        continue;
      }
      const url = pickBestUrl(manifest);
      if (!url) {
        lastReason = "sin URLs";
        continue;
      }
      const resolved: ResolvedStream = {
        url,
        quality: info.audioQuality ?? quality,
        bitDepth: info.bitDepth,
        sampleRate: info.sampleRate,
        mimeType: manifest.mimeType,
        codecs: manifest.codecs,
      };
      streamCache.set(cacheKey, resolved);
      streamCacheMeta.set(cacheKey, Date.now());
      return resolved;
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      if (err instanceof HifiError && err.code === "not-found") throw err;
      lastReason = (err as Error)?.message ?? "error";
    }
  }

  throw new HifiError(
    `No se pudo obtener el audio de esta pista (${lastReason}).`,
    "unplayable"
  );
}

function hifiPrefetchStream(trackId: string, preferred: AudioQuality): void {
  const cacheKey = `${trackId}:${preferred}`;
  if (streamCache.has(cacheKey)) return;
  hifiResolveStream(trackId, preferred).catch(() => undefined);
}

/* ───────────────────── Home feed ───────────────────── */

const HOME_QUERIES = [
  "Bad Bunny",
  "Taylor Swift",
  "KAROL G",
  "The Weeknd",
  "Billie Eilish",
  "Feid",
];

const HOME_CACHE_KEY = "monocromo-home-feed-v3";
const HOME_TTL = 6 * 60 * 60 * 1000;
/** Los feeds de respaldo expiran antes para reintentar la fuente oficial. */
const HOME_FALLBACK_TTL = 30 * 60 * 1000;

export function readCachedHome(): HomeFeed | null {
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; feed: HomeFeed };
    const age = Date.now() - parsed.ts;
    if (age > HOME_TTL) return null;
    if (parsed.feed.source === "fallback" && age > HOME_FALLBACK_TTL) return null;
    return parsed.feed;
  } catch {
    return null;
  }
}

function cacheHome(feed: HomeFeed) {
  try {
    localStorage.setItem(HOME_CACHE_KEY, JSON.stringify({ ts: Date.now(), feed }));
  } catch {
    /* ignorar */
  }
}

export function clearHomeCache() {
  try {
    localStorage.removeItem(HOME_CACHE_KEY);
  } catch {
    /* ignorar */
  }
}

/**
 * Portada de Inicio: lanza 3 búsquedas en paralelo con artistas populares
 * y mezcla los resultados en secciones. El resultado se cachea 6 h.
 */
async function hifiLoadHome(signal?: AbortSignal): Promise<HomeFeed> {
  const cached = readCachedHome();
  if (cached) return cached;

  const queries = HOME_QUERIES.slice(0, 3);
  const settled = await Promise.allSettled(queries.map((q) => hifiSearch(q, signal)));
  if (signal?.aborted) throw new Error("AbortError");

  const tracks: Track[] = [];
  const albums: HomeFeed["albums"] = [];
  const artists: HomeFeed["artists"] = [];
  const playlists: HomeFeed["playlists"] = [];
  const seenTracks = new Set<string>();
  const seenAlbums = new Set<string>();
  const seenArtists = new Set<string>();

  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const t of s.value.tracks) {
      if (!seenTracks.has(t.id) && t.artwork) {
        seenTracks.add(t.id);
        tracks.push(t);
      }
    }
    for (const a of s.value.albums) {
      if (!seenAlbums.has(a.id) && a.artwork) {
        seenAlbums.add(a.id);
        albums.push(a);
      }
    }
    for (const a of s.value.artists) {
      if (!seenArtists.has(a.id) && a.avatar) {
        seenArtists.add(a.id);
        artists.push(a);
      }
    }
    for (const p of s.value.playlists) {
      playlists.push(p);
    }
  }

  if (tracks.length === 0 && albums.length === 0 && artists.length === 0) {
    const err = settled.find((s) => s.status === "rejected") as
      | PromiseRejectedResult
      | undefined;
    throw (
      err?.reason ??
      new HifiError("No se pudo cargar el contenido de Inicio.", "all-failed")
    );
  }

  const feed: HomeFeed = {
    songs: tracks.slice(0, 18),
    albums: albums.slice(0, 18),
    artists: artists.slice(0, 18),
    playlists: playlists.slice(0, 12),
  };
  cacheHome(feed);
  return feed;
}

/* ───────────────────── Radio (mixes de Tidal) ───────────────────── */

async function hifiLoadRadio(seed: Track, signal?: AbortSignal): Promise<Track[]> {
  // 1) Mix de Tidal si la pista trae mixes.TRACK_MIX
  const mixId = seed.mixes?.TRACK_MIX;
  if (mixId) {
    try {
      const { data } = await hifiRequest<RawPlaylistResponse>(
        `/mix/?id=${encodeURIComponent(mixId)}`,
        { signal }
      );
      const rawItems = sectionItems(data.items);
      const rawTracks = sectionItems(data.tracks);
      const source = rawItems.length > 0 ? rawItems : rawTracks;
      const tracks = source
        .filter((t): t is RawTrack => !!t && typeof (t as RawTrack).title === "string")
        .map(normalizeTrack);
      if (tracks.length > 0) return [seed, ...tracks.filter((t) => t.id !== seed.id)];
    } catch {
      /* continuar con el plan B */
    }
  }

  // 2) Plan B: top tracks del artista de la semilla
  if (seed.artistId) {
    try {
      const detail = await hifiGetArtist(seed.artistId, signal);
      if (detail.songs.length > 0) {
        return [seed, ...detail.songs.filter((t) => t.id !== seed.id)];
      }
      if (detail.albums.length > 0) {
        const first = await hifiGetAlbum(detail.albums[0].id, signal);
        if (first.tracks.length > 0) {
          return [seed, ...first.tracks.filter((t) => t.id !== seed.id)];
        }
      }
    } catch {
      /* sin datos */
    }
  }

  // 3) Plan C: búsqueda por artista
  if (seed.artist) {
    const results = await hifiSearch(seed.artist, signal);
    if (results.tracks.length > 0) {
      return [seed, ...results.tracks.filter((t) => t.id !== seed.id)];
    }
  }

  return [seed];
}

/* ═════════════════════ Fachada pública (ytm → tracks → hifi) ═════════════════════ */

function isTracksId(id: string): boolean {
  return parseTracksId(id) !== null || /^\d{17,20}$/.test(id);
}

function isYtmId(id: string): boolean {
  return parseYtmId(id) !== null;
}

/** Busca primero en YouTube Music; si falla, fuente oficial y luego instancias. */
export async function search(q: string, signal?: AbortSignal): Promise<SearchResults> {
  // 1) YouTube Music (Piped vía servidor): la fuente viva desde nov 2026
  try {
    const res: YtmOneResults = await ytmSearch(q, signal);
    if (res.tracks.length > 0 || res.albums.length > 0 || res.artists.length > 0) {
      return {
        tracks: res.tracks,
        albums: res.albums,
        artists: res.artists,
        playlists: res.playlists,
      };
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* YouTube Music caída → seguir con la fuente oficial */
  }

  try {
    const res = await tracksSearch(q, signal);
    if (res.tracks.length > 0 || res.albums.length > 0 || res.artists.length > 0) {
      return { tracks: res.tracks, albums: res.albums, artists: res.artists, playlists: [] };
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* fuente oficial caída → instancias */
  }
  return hifiSearch(q, signal);
}

/**
 * Sugerencias de títulos mientras se escribe (autocomplete ligero).
 *
 * Usa el filtro music_songs de YouTube Music: es la misma petición
 * (cacheada en el servidor) que hará luego la búsqueda completa, así
 * que el coste extra es cero y los títulos son reales. Devuelve solo
 * canciones; la vista se encarga de deduplicar y recortar.
 */
export async function suggest(q: string, signal?: AbortSignal): Promise<Track[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  try {
    const res = await ytmSearchOne(query, "music_songs", signal);
    return res.tracks;
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* Sin sugerencias no es un error: la búsqueda completa seguirá
       su propia cadena de fuentes. */
    return [];
  }
}

/**
 * Resuelve un álbum por la pista guardada al navegar desde su tarjeta
 * (título+artista) contra /api/album-lookup. Devuelve null si no hay
 * pista o la búsqueda no encaja.
 */
async function fetchAlbumByHint(
  id: string,
  signal?: AbortSignal
): Promise<AlbumDetail | null> {
  const hint = getAlbumHint(id);
  if (!hint) return null;
  const qs = new URLSearchParams({ name: hint.title });
  if (hint.artist) qs.set("artist", hint.artist);
  try {
    const res = await fetch(`/api/album-lookup?${qs.toString()}`, { signal });
    if (!res.ok) return null;
    const detail = (await res.json()) as AlbumDetail;
    if (!detail?.tracks?.length) return null;
    return {
      ...detail,
      album: {
        ...detail.album,
        id,
        /* El servidor devuelve el artistId CRUDO (UC…): sin el prefijo
           ytmc:, la navegación a la página del artista caía en la fuente
           equivocada y moría con "Ninguna fuente respondió". */
        artistId:
          detail.album.artistId && detail.album.artistId.startsWith("UC")
            ? makeYtmId("artist", detail.album.artistId)
            : detail.album.artistId,
      },
      tracks: detail.tracks.map((t) => ({
        ...t,
        id: parseYtmId(t.id) ? t.id : makeYtmId("track", t.id),
        artistId:
          t.artistId && t.artistId.startsWith("UC")
            ? makeYtmId("artist", t.artistId)
            : t.artistId,
        albumId: t.albumId
          ? parseYtmId(t.albumId)
            ? t.albumId
            : makeYtmId("album", t.albumId)
          : t.albumId,
      })),
    };
  } catch {
    return null;
  }
}

export async function getAlbum(id: string, signal?: AbortSignal): Promise<AlbumDetail> {
  const ytm = parseYtmId(id);
  if (ytm && (ytm.kind === "album" || ytm.kind === "playlist")) {
    /* Las instancias Invidious públicas (yewtu.be, nerdvpn, …) están
       caídas o tras challenges anti-bot que el navegador no pasa: esta
       vía tarda ~5 s en fallar. Los caminos same-origin (rápidos, con
       caché en el servidor) van PRIMERO; Invidious directo queda de
       último respaldo (salva cuando el servidor no tiene salida a
       internet pero el navegador sí):
         1) por PISTA — la tarjeta de origen sabía título+artista; se
            busca el álbum en YTM y llega con la carátula CUADRADA del
            álbum en cada pista (nada de miniaturas de vídeo 16:9);
         2) por ID — el servidor traduce OLAK5uy_→MPREb_ vía Piped. */
    const byHint = await fetchAlbumByHint(id, signal);
    if (byHint) return byHint;

    const detail = await fetch(`/api/album/${encodeURIComponent(ytm.raw)}`, {
      signal,
    })
      .then(async (r) => (r.ok ? ((await r.json()) as AlbumDetail) : null))
      .catch(() => null);
    if (detail && detail.tracks?.length) {
      return {
        ...detail,
        album: {
          ...detail.album,
          id: makeYtmId("album", ytm.raw),
          /* artistId crudo UC… → ytmc:UC… (misma razón que el hint). */
          artistId:
            detail.album.artistId && detail.album.artistId.startsWith("UC")
              ? makeYtmId("artist", detail.album.artistId)
              : detail.album.artistId,
        },
        tracks: detail.tracks.map((t) => ({
          ...t,
          id: makeYtmId("track", t.id),
          artistId:
            t.artistId && t.artistId.startsWith("UC")
              ? makeYtmId("artist", t.artistId)
              : t.artistId,
          albumId: t.albumId ? makeYtmId("album", t.albumId) : t.albumId,
        })),
      };
    }

    try {
      return await ytmGetAlbum(ytm.raw, signal);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      throw new HifiError(
        "No se pudo cargar el álbum desde YouTube Music (las instancias de audio no responden desde tu red).",
        "all-failed"
      );
    }
  }
  if (isTracksId(id)) {
    try {
      return await tracksGetAlbum(id, signal);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      if (err instanceof TracksError && err.code === "not-found") {
        throw new HifiError("No encontramos ese álbum en la fuente oficial.", "not-found");
      }
      throw new HifiError(
        "La fuente oficial no respondió al pedir el álbum.",
        "all-failed"
      );
    }
  }
  return hifiGetAlbum(id, signal);
}

export async function getArtist(id: string, signal?: AbortSignal): Promise<ArtistDetail> {
  const ytm = parseYtmId(id);
  if (ytm && ytm.kind === "artist") {
    try {
      return await ytmGetArtist(ytm.raw, signal);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      if (err instanceof Error) {
        throw new HifiError(err.message, "all-failed");
      }
      throw new HifiError(
        "No se pudo cargar el artista desde YouTube Music.",
        "all-failed"
      );
    }
  }
  if (isTracksId(id)) {
    try {
      return await tracksGetArtist(id, signal);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      if (err instanceof TracksError && err.code === "not-found") {
        throw new HifiError("No encontramos ese artista en la fuente oficial.", "not-found");
      }
      throw new HifiError(
        "La fuente oficial no respondió al pedir el artista.",
        "all-failed"
      );
    }
  }
  return hifiGetArtist(id, signal);
}

/**
 * Resuelve la URL de reproducción de una pista.
 * Acepta la pista completa (necesaria para la resolución difusa en tracks)
 * o solo su id (compatibilidad).
 */
export async function resolveStream(
  track: Track | string,
  preferred: AudioQuality,
  signal?: AbortSignal
): Promise<ResolvedStream> {
  const t: Track = typeof track === "string" ? ({ id: track, title: "", artist: "", durationMs: 0 } as Track) : track;

  // 0) Pista de YouTube Music → audio vía Invidious (desde el navegador)
  const ytm = parseYtmId(t.id);
  if (ytm && ytm.kind === "track") {
    const stream = await ytmResolveStream(ytm.raw, signal);
    return { url: stream.url, quality: `YouTube Music · ${stream.quality}` };
  }

  // 1) Pista de la fuente oficial → URL directa (FLAC lossless)
  const direct = t.streamUrl ?? tracksStreamUrl(t.id);
  if (direct) {
    return { url: direct, quality: "FLAC · Lossless" };
  }

  // 2) Instancias hifi del usuario
  try {
    return await hifiResolveStream(t.id, preferred, signal);
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* cualquier fallo → intentar resolución difusa en la fuente oficial */
  }

  // 3) Resolución difusa en la fuente oficial por artista + título
  if (t.title) {
    const resolved = await tracksResolveForeign(
      { title: t.title, artist: t.artist, durationMs: t.durationMs, isrc: t.isrc, id: t.id },
      signal
    ).catch(() => null);
    if (resolved) {
      return { url: resolved.url, quality: resolved.quality };
    }
  }

  throw new HifiError(
    "No se pudo obtener el audio de esta pista (YouTube Music y las instancias no responden).",
    "unplayable"
  );
}

/** Precalienta el stream de la siguiente pista. */
export function prefetchStream(track: Track | string, preferred: AudioQuality): void {
  const t: Track = typeof track === "string" ? ({ id: track } as Track) : track;
  const ytm = parseYtmId(t.id);
  if (ytm && ytm.kind === "track") {
    ytmPrefetch(ytm.raw);
    return;
  }
  if (t.streamUrl || tracksStreamUrl(t.id)) return;
  hifiPrefetchStream(t.id, preferred);
}

/** Portada de Inicio: YouTube Music → fuente oficial → instancias del usuario. */
export async function loadHome(signal?: AbortSignal): Promise<HomeFeed> {
  /* 1) YouTube Music: canciones de varios artistas + álbumes + artistas */
  try {
    const settled = await Promise.allSettled([
      ytmSearchOne(HOME_QUERIES[0] ?? "Bad Bunny", "music_songs", signal),
      ytmSearchOne(HOME_QUERIES[1] ?? "KAROL G", "music_songs", signal),
      ytmSearchOne(HOME_QUERIES[2] ?? "The Weeknd", "music_songs", signal),
      ytmSearchOne(HOME_QUERIES[3] ?? "Feid", "music_songs", signal),
      ytmSearchOne(HOME_QUERIES[0] ?? "Bad Bunny", "music_albums", signal),
      ytmSearchOne("reggaetón", "music_artists", signal),
    ]);
    if (signal?.aborted) throw new Error("AbortError");

    const songs: Track[] = [];
    const albums: HomeFeed["albums"] = [];
    const artists: HomeFeed["artists"] = [];
    const seenSongs = new Set<string>();
    const seenAlbums = new Set<string>();
    const seenArtists = new Set<string>();

    for (const s of settled) {
      if (s.status !== "fulfilled") continue;
      for (const t of s.value.tracks) {
        if (!seenSongs.has(t.id) && t.artwork) {
          seenSongs.add(t.id);
          songs.push(t);
        }
      }
      for (const a of s.value.albums) {
        if (!seenAlbums.has(a.id) && a.artwork) {
          seenAlbums.add(a.id);
          albums.push(a);
        }
      }
      for (const a of s.value.artists) {
        if (!seenArtists.has(a.id) && a.avatar) {
          seenArtists.add(a.id);
          artists.push(a);
        }
      }
    }

    if (songs.length > 0 || albums.length > 0) {
      const feed: HomeFeed = {
        songs: songs.slice(0, 18),
        albums: albums.slice(0, 18),
        artists: artists.slice(0, 18),
        playlists: [],
        source: "ytm",
      };
      cacheHome(feed);
      return feed;
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* YouTube Music caída → fuente oficial */
  }

  try {
    const settled = await Promise.allSettled(
      HOME_QUERIES.slice(0, 3).map((q) => tracksSearch(q, signal))
    );
    if (signal?.aborted) throw new Error("AbortError");

    const tracks: Track[] = [];
    const albums: HomeFeed["albums"] = [];
    const artists: HomeFeed["artists"] = [];
    const seenTracks = new Set<string>();
    const seenAlbums = new Set<string>();
    const seenArtists = new Set<string>();

    for (const s of settled) {
      if (s.status !== "fulfilled") continue;
      for (const t of s.value.tracks) {
        if (!seenTracks.has(t.id) && t.artwork) {
          seenTracks.add(t.id);
          tracks.push(t);
        }
      }
      for (const a of s.value.albums) {
        if (!seenAlbums.has(a.id) && a.artwork) {
          seenAlbums.add(a.id);
          albums.push(a);
        }
      }
      for (const a of s.value.artists) {
        if (!seenArtists.has(a.id) && a.avatar) {
          seenArtists.add(a.id);
          artists.push(a);
        }
      }
    }

    if (tracks.length > 0 || albums.length > 0 || artists.length > 0) {
      const feed: HomeFeed = {
        songs: tracks.slice(0, 18),
        albums: albums.slice(0, 18),
        artists: artists.slice(0, 18),
        playlists: [],
        source: "tracks",
      };
      cacheHome(feed);
      return feed;
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    /* fuente oficial caída → instancias */
  }
  return hifiLoadHome(signal).then((feed) =>
    feed.source ? feed : { ...feed, source: "fallback" as const }
  );
}

/** Radio: mezcla top tracks del artista + búsqueda relacionada. */
export async function loadRadio(seed: Track, signal?: AbortSignal): Promise<Track[]> {
  // Pista de YouTube Music → canciones del mismo artista + descubrimiento
  const ytm = parseYtmId(seed.id);
  if (ytm && ytm.kind === "track") {
    try {
      if (seed.artist) {
        const results = await ytmSearchOne(seed.artist, "music_songs", signal);
        const pool = results.tracks.filter((t) => t.id !== seed.id);
        if (pool.length >= 3) return [seed, ...pool];
      }
      if (seed.albumId) {
        const parsed = parseYtmId(seed.albumId);
        if (parsed && parsed.kind === "album") {
          const album = await ytmGetAlbum(parsed.raw, signal);
          const pool = album.tracks.filter((t) => t.id !== seed.id);
          if (pool.length > 0) return [seed, ...pool];
        }
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      /* caer al plan hifi */
    }
  }

  // Pista de la fuente oficial → radio basado en tracks
  if (isTracksId(seed.id)) {
    try {
      if (seed.artistId) {
        const detail = await tracksGetArtist(seed.artistId, signal);
        if (detail.songs.length > 0) {
          return [seed, ...detail.songs.filter((t) => t.id !== seed.id)];
        }
        if (detail.albums.length > 0) {
          const first = await tracksGetAlbum(detail.albums[0].id, signal);
          if (first.tracks.length > 0) {
            return [seed, ...first.tracks.filter((t) => t.id !== seed.id)];
          }
        }
      }
      if (seed.artist) {
        const results = await tracksSearch(seed.artist, signal);
        if (results.tracks.length > 0) {
          return [seed, ...results.tracks.filter((t) => t.id !== seed.id)];
        }
      }
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
      /* caer al plan hifi */
    }
  }

  try {
    return await hifiLoadRadio(seed, signal);
  } catch {
    /* último recurso: búsqueda por artista en la fuente oficial */
  }

  if (seed.artist) {
    try {
      const results = await tracksSearch(seed.artist, signal);
      if (results.tracks.length > 0) {
        return [seed, ...results.tracks.filter((t) => t.id !== seed.id)];
      }
    } catch {
      /* sin opciones */
    }
  }
  return [seed];
}
