"use client";

/**
 * Cliente de la API tracks.monochrome.st (backend oficial de monochrome).
 *
 * Estrategia de red rápida (nov 2026 — la fuente puede estar lenta o caída):
 *  1. Dispara EN PARALELO el fetch directo del navegador y el proxy
 *     same-origin /api/tracks/… y se queda con el primero que responda
 *     (Promise.any). Timeouts cortos: 4 s directo, 8 s proxy.
 *  2. DISYUNTOR (circuit breaker): tras 2 fallos seguidos la fuente se
 *     marca "caída" durante 10 min y todas las peticiones van directo al
 *     respaldo (instancias) sin esperar nada. Se reinicia con el
 *     botón de Configuración o con un éxito posterior.
 *  3. Sin reintentos: cada milésima cuenta cuando el usuario espera.
 */

import { toast } from "sonner";
import type { Album, AlbumDetail, Artist, ArtistDetail, Track } from "@/lib/types";
import {
  normalizeTracksArtist,
  normalizeTracksRelease,
  normalizeTracksTrack,
  releaseCopyright,
  scoreTrackCandidate,
} from "./normalize";
import {
  TRACKS_DEFAULT_BASE,
  parseTracksId,
  type RawTracksArtistResponse,
  type RawTracksReleaseResponse,
  type RawTracksSearchResponse,
} from "./types";

export class TracksError extends Error {
  constructor(
    message: string,
    public readonly code: "down" | "not-found" | "bad-response" | "circuit-open" = "down"
  ) {
    super(message);
    this.name = "TracksError";
  }
}

const BASE = TRACKS_DEFAULT_BASE.replace(/\/+$/, "");
const PROXY = "/api/tracks";
const DIRECT_TIMEOUT_MS = 4_000;
const PROXY_TIMEOUT_MS = 8_000;

/* ───────────────────── Disyuntor ───────────────────── */

const BREAKER_KEY = "monocromo-tracks-breaker-v1";
const BREAKER_THRESHOLD = 2;
const BREAKER_COOLDOWN_MS = 10 * 60 * 1000;

interface BreakerState {
  failures: number;
  openUntil: number;
}

function loadBreaker(): BreakerState {
  if (typeof window === "undefined") return { failures: 0, openUntil: 0 };
  try {
    const raw = window.sessionStorage.getItem(BREAKER_KEY);
    if (raw) return JSON.parse(raw) as BreakerState;
  } catch {
    /* sin storage */
  }
  return { failures: 0, openUntil: 0 };
}

function saveBreaker(s: BreakerState) {
  try {
    window.sessionStorage.setItem(BREAKER_KEY, JSON.stringify(s));
  } catch {
    /* sin storage */
  }
}

let breaker: BreakerState = { failures: 0, openUntil: 0 };
let breakerLoaded = false;

function ensureBreakerLoaded() {
  if (!breakerLoaded) {
    breaker = loadBreaker();
    breakerLoaded = true;
  }
}

export function isTracksCircuitOpen(): boolean {
  ensureBreakerLoaded();
  return Date.now() < breaker.openUntil;
}

export interface TracksStatus {
  state: "ok" | "down" | "unknown";
  openUntil?: number;
}

export function getTracksStatus(): TracksStatus {
  ensureBreakerLoaded();
  if (Date.now() < breaker.openUntil) return { state: "down", openUntil: breaker.openUntil };
  if (breaker.failures > 0) return { state: "unknown" };
  return { state: "ok" };
}

/** Reinicia el disyuntor (botón de Configuración). */
export function resetTracksCircuit() {
  breaker = { failures: 0, openUntil: 0 };
  saveBreaker(breaker);
}

function recordTracksSuccess() {
  ensureBreakerLoaded();
  if (breaker.failures !== 0 || breaker.openUntil !== 0) {
    breaker = { failures: 0, openUntil: 0 };
    saveBreaker(breaker);
  }
}

function recordTracksFailure() {
  ensureBreakerLoaded();
  breaker.failures += 1;
  if (breaker.failures >= BREAKER_THRESHOLD && Date.now() >= breaker.openUntil) {
    breaker.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
    saveBreaker(breaker);
    toast.error("La fuente oficial no responde", {
      description:
        "Usaremos el catálogo de respaldo mientras tanto.",
      duration: 6000,
    });
  } else {
    saveBreaker(breaker);
  }
}

/* ───────────────────── Núcleo ───────────────────── */

async function rawFetch(url: string, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/** GET a la API tracks: directo y proxy en paralelo, primero que llegue. */
async function tracksGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  if (isTracksCircuitOpen()) {
    throw new TracksError("Fuente oficial en pausa (disyuntor abierto).", "circuit-open");
  }
  const p = path.startsWith("/") ? path : `/${path}`;

  let res: Response | null = null;
  try {
    res = await Promise.any([
      rawFetch(`${BASE}${p}`, DIRECT_TIMEOUT_MS, signal),
      rawFetch(`${PROXY}${p}`, PROXY_TIMEOUT_MS, signal),
    ]);
  } catch {
    recordTracksFailure();
    throw new TracksError(
      "No se pudo contactar la fuente oficial (tracks.monochrome.st).",
      "down"
    );
  }

  if (res.status === 404) {
    // Un 404 no es culpa de la red: la fuente funciona
    recordTracksSuccess();
    throw new TracksError("No encontramos ese contenido en la fuente oficial.", "not-found");
  }
  if (!res.ok) {
    recordTracksFailure();
    throw new TracksError(
      `La fuente oficial respondió con error (HTTP ${res.status}).`,
      "down"
    );
  }
  try {
    const data = (await res.json()) as T;
    recordTracksSuccess();
    return data;
  } catch {
    recordTracksFailure();
    throw new TracksError("Respuesta no válida de la fuente oficial.", "bad-response");
  }
}

/* ───────────────────── Búsqueda ───────────────────── */

export interface TracksSearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
}

export async function tracksSearch(
  q: string,
  signal?: AbortSignal
): Promise<TracksSearchResults> {
  const data = await tracksGet<RawTracksSearchResponse>(
    `/search?q=${encodeURIComponent(q.trim())}`,
    signal
  );
  return {
    tracks: (data.tracks ?? [])
      .map(normalizeTracksTrack)
      .filter((t): t is Track => !!t),
    albums: (data.releases ?? [])
      .map(normalizeTracksRelease)
      .filter((a): a is Album => !!a),
    artists: (data.artists ?? [])
      .map(normalizeTracksArtist)
      .filter((a): a is Artist => !!a),
  };
}

/* ───────────────────── Álbum / artista ───────────────────── */

export async function tracksGetAlbum(
  id: string,
  signal?: AbortSignal
): Promise<AlbumDetail> {
  const parsed = parseTracksId(id);
  if (!parsed || parsed.kind !== "album") {
    throw new TracksError("Identificador de álbum no válido.", "not-found");
  }
  const data = await tracksGet<RawTracksReleaseResponse>(
    `/releases/${encodeURIComponent(parsed.raw)}`,
    signal
  );
  const album = normalizeTracksRelease(data);
  if (!album) throw new TracksError("Respuesta de álbum vacía.", "bad-response");
  const tracks = (data.tracks ?? [])
    .map((t) =>
      normalizeTracksTrack({
        ...t,
        releaseId: t.releaseId ?? data.releaseId ?? parsed.raw,
        albumTitle: t.albumTitle ?? data.title,
        artwork: t.artwork ?? t.cover ?? data.artwork ?? data.cover,
        releaseDate: t.releaseDate ?? data.releaseDate,
      })
    )
    .filter((t): t is Track => !!t);
  return { album, tracks, copyright: releaseCopyright(data) };
}

export async function tracksGetArtist(
  id: string,
  signal?: AbortSignal
): Promise<ArtistDetail> {
  const parsed = parseTracksId(id);
  if (!parsed || parsed.kind !== "artist") {
    throw new TracksError("Identificador de artista no válido.", "not-found");
  }
  const data = await tracksGet<RawTracksArtistResponse>(
    `/artists/${encodeURIComponent(parsed.raw)}`,
    signal
  );
  const artist = normalizeTracksArtist(data);
  if (!artist) throw new TracksError("Respuesta de artista vacía.", "bad-response");

  const toAlbum = (r: RawTracksReleaseResponse) => normalizeTracksRelease(r);
  const albums = (data.albums ?? [])
    .map(toAlbum)
    .filter((a): a is NonNullable<ReturnType<typeof toAlbum>> => !!a);
  const eps = (data.singles ?? [])
    .map(toAlbum)
    .filter((a): a is NonNullable<ReturnType<typeof toAlbum>> => !!a);
  (data.compilations ?? [])
    .map(toAlbum)
    .filter((a): a is NonNullable<ReturnType<typeof toAlbum>> => !!a)
    .forEach((c) => albums.push(c));

  let songs = (data.topTracks ?? [])
    .map(normalizeTracksTrack)
    .filter((t): t is Track => !!t);

  // Sin topTracks: extraer hasta 10 pistas de álbums/singles (como el oficial)
  if (songs.length === 0) {
    const sample: Track[] = [];
    for (const rel of [...(data.albums ?? []), ...(data.singles ?? [])]) {
      for (const t of rel.tracks ?? []) {
        const norm = normalizeTracksTrack({
          ...t,
          releaseId: t.releaseId ?? rel.releaseId,
          albumTitle: t.albumTitle ?? rel.title,
          artwork: t.artwork ?? t.cover ?? rel.artwork ?? rel.cover,
          releaseDate: t.releaseDate ?? rel.releaseDate,
        });
        if (norm) sample.push(norm);
        if (sample.length >= 10) break;
      }
      if (sample.length >= 10) break;
    }
    songs = sample;
  }

  return {
    name: artist.name,
    avatar: artist.avatar,
    description: data.bio ?? data.biography ?? undefined,
    popularity: artist.popularity,
    songs,
    albums: [...albums, ...eps],
  };
}

/* ───────────────────── Streams ───────────────────── */

export interface TracksStream {
  url: string;
  quality: string;
  lossless: true;
}

/** URL directa del FLAC de una pista de tracks. */
export function tracksStreamUrl(trackId: string): string | null {
  const parsed = parseTracksId(trackId);
  if (parsed?.kind === "track") return `${BASE}/track/${parsed.raw}`;
  // Ids snowflake crudos (17-20 dígitos) también son de tracks
  if (/^\d{17,20}$/.test(trackId)) return `${BASE}/track/${trackId}`;
  return null;
}

/**
 * Versión same-origin (vía proxy del servidor) de una URL de tracks,
 * para reintentar el audio cuando el navegador no llega directo.
 */
export function tracksProxyStreamUrl(url: string): string | null {
  if (!url.startsWith(`${BASE}/`)) return null;
  return `${PROXY}${url.slice(BASE.length)}`;
}

const resolutionCache = new Map<string, Track | null>();

/**
 * Resuelve una pista externa (hifi) buscando su equivalente en la
 * fuente oficial por "artista título" con umbral de coincidencia ≥ 85
 * (puerto de resolveTrackStream del cliente oficial).
 */
export async function tracksResolveForeign(
  target: { title: string; artist: string; durationMs: number; isrc?: string; id: string },
  signal?: AbortSignal
): Promise<TracksStream | null> {
  if (isTracksCircuitOpen()) return null;

  const cacheKey = `${target.artist}::${target.title}::${target.id}`;
  if (resolutionCache.has(cacheKey)) {
    const hit = resolutionCache.get(cacheKey);
    if (!hit) return null;
    return { url: hit.streamUrl ?? "", quality: "FLAC · Lossless", lossless: true };
  }

  const query = `${target.artist} ${target.title}`.trim();
  if (!query) return null;

  const results = await tracksSearch(query, signal).catch(() => null);
  const candidates = results?.tracks ?? [];
  if (candidates.length === 0) {
    resolutionCache.set(cacheKey, null);
    return null;
  }

  let best: Track | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    const score = scoreTrackCandidate(cand, target);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  if (best && bestScore >= 85 && best.streamUrl) {
    resolutionCache.set(cacheKey, best);
    return { url: best.streamUrl, quality: "FLAC · Lossless", lossless: true };
  }
  resolutionCache.set(cacheKey, null);
  return null;
}

/* ───────────────────── Salud (Configuración) ───────────────────── */

export async function tracksPing(): Promise<{ ok: true; ms: number } | { ok: false; error: string }> {
  // El test manual siempre prueba la fuente fresca
  const wasOpen = isTracksCircuitOpen();
  resetTracksCircuit();
  const started = Date.now();
  try {
    const res = await Promise.any([
      rawFetch(`${BASE}/search?q=test&limit=1`, DIRECT_TIMEOUT_MS),
      rawFetch(`${PROXY}/search?q=test&limit=1`, PROXY_TIMEOUT_MS),
    ]);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();
    recordTracksSuccess();
    return { ok: true, ms: Date.now() - started };
  } catch (err) {
    if (!wasOpen) recordTracksFailure(); // no acumular doble castigo
    return {
      ok: false,
      error:
        (err as Error)?.name === "AbortError"
          ? "Sin respuesta (timeout)"
          : (err as Error)?.message || "Sin conexión",
    };
  }
}
