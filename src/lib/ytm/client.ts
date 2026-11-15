"use client";

/**
 * Cliente YouTube Music de Monocromo (nov 2026).
 *
 * El ecosistema cambió: hifi-api cerró y tracks.monochrome.st está caído
 * (523 desde el origen). La fuente viva es YouTube Music, servida por
 * dos vías complementarias:
 *
 *  - BÚSQUEDA Y CANALES → Piped (api.piped.private.coffee) a través de
 *    NUESTRO SERVIDOR (/api/ytm/…): rápido, cacheado y funciona desde
 *    el datacenter.
 *  - ÁLBUMES Y STREAMS → Invidious (yt.chocolatemoo53.com, …) desde el
 *    NAVEGADOR del usuario: las instancias bloquean IPs de datacenter,
 *    pero sirven a IPs residenciales como la del usuario, y firman las
 *    URLs de googlevideo para la IP del solicitante.
 *
 * Estrategia de instancias Invidious (verificadas una a una, nov 2026):
 * todas las vivas se compiten en carrera al resolver audio, se recuerda
 * la ganadora (localStorage) y las que fallan entran en cooldown de
 * 10 minutos. Si TODAS fallan, queda un respaldo independiente: la
 * API de Piped (/streams/{id}), con CORS abierto, resuelta en carrera
 * desde el navegador y vía nuestro servidor.
 */

import { toast } from "sonner";
import type {
  Album,
  AlbumDetail,
  Artist,
  ArtistDetail,
  PlaylistDetail,
  PlaylistSummary,
  Track,
} from "@/lib/types";
import {
  cleanArtistName,
  invPlaylistToAlbumDetail,
  invPlaylistVideoToTrack,
  looseEquals,
  pickAudioFormat,
  pipedAudioToFormats,
  pipedItemToAlbum,
  pipedItemToArtist,
  pipedItemToPlaylist,
  pipedSongToTrack,
  type PickedAudio,
} from "./normalize";
import {
  type InvidiousPlaylistResponse,
  type InvidiousVideoResponse,
  type PipedChannelResponse,
  type PipedSearchResponse,
  type PipedStreamsResponse,
} from "./types";

export class YtmError extends Error {
  constructor(
    message: string,
    public readonly code:
      | "down"
      | "no-instances"
      | "no-audio"
      | "not-found"
      | "bad-response" = "down"
  ) {
    super(message);
    this.name = "YtmError";
  }
}

/* ─────────────────── Instancias Invidious ─────────────────── */

/**
 * Instancias públicas vivas — investigadas y verificadas una a una
 * (nov 2026; docs.invidious.io, redirect.invidious.io y
 * api.invidious.io con histórico de uptime):
 *
 *  - yt.chocolatemoo53.com — lista oficial; única con api+cors
 *    habilitados en api.invidious.io (99.7 % uptime, versión más
 *    reciente). Va primera: es la más fiable.
 *  - invidious.nerdvpn.de — lista oficial, 99.94 % uptime.
 *  - invidious.tiekoetter.com — lista oficial, 98.2 % uptime.
 *  - yewtu.be — figura en el redirector oficial (redirect.invidious.io)
 *    y la monitoriza uptime.invidious.io (98.3 %, ~150 ms);
 *    access-control-allow-origin: * confirmado.
 *  - invidious.projectsegfau.lt — también en el redirector oficial.
 *
 * inv.nadeko.net se RETIRÓ (nov 2026): su API está deshabilitada —
 * /api/v1/videos y /api/v1/search responden «Endpoint disabled» y
 * /api/v1/playlists da 502. Antes encabezaba la lista y ganaba
 * carreras que luego no podía servir.
 *
 * Todas bloquean IPs de datacenter (403 desde el servidor de la app);
 * solo responden a IPs residenciales como la del usuario, de modo que
 * su disponibilidad real se decide en el navegador: carrera entre
 * todas las vivas + cooldown de 10 min para las que fallen.
 */
export const INVIDIOUS_BASES = [
  "https://yt.chocolatemoo53.com",
  "https://invidious.nerdvpn.de",
  "https://invidious.tiekoetter.com",
  "https://yewtu.be",
  "https://invidious.projectsegfau.lt",
];

const INV_PREF_KEY = "monocromo-ytm-inv-v1";
const COOLDOWN_MS = 10 * 60 * 1000;
const INV_TIMEOUT_MS = 5_000;
const SERVER_TIMEOUT_MS = 9_000;

let preferredBase: string | null = null;
let prefLoaded = false;
const cooldowns = new Map<string, number>();

function loadPreferred(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(INV_PREF_KEY);
    if (raw && INVIDIOUS_BASES.includes(raw)) return raw;
  } catch {
    /* sin storage */
  }
  return null;
}

function setPreferred(base: string) {
  preferredBase = base;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(INV_PREF_KEY, base);
    } catch {
      /* ignorar */
    }
  }
}

function coolBase(base: string) {
  cooldowns.set(base, Date.now() + COOLDOWN_MS);
}

function orderedBases(): string[] {
  if (!prefLoaded) {
    preferredBase = loadPreferred();
    prefLoaded = true;
  }
  const now = Date.now();
  const alive = INVIDIOUS_BASES.filter((b) => (cooldowns.get(b) ?? 0) <= now);
  const pool = alive.length > 0 ? alive : INVIDIOUS_BASES;
  if (preferredBase && pool.includes(preferredBase)) {
    return [preferredBase, ...pool.filter((b) => b !== preferredBase)];
  }
  return pool;
}

async function fetchJson(url: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * GET JSON a una instancia Invidious.
 *  - Modo normal (álbumes, playlists): si hay preferida se prueba sola;
 *    si falla (o no hay), carrera entre las demás.
 *  - Modo `race` (resolución de AUDIO, la vía crítica al pulsar play):
 *    carrera entre TODAS las instancias vivas a la vez — gana la más
 *    rápida, sin pagar antes el timeout de la preferida si va lenta.
 */
async function invJson<T>(
  path: string,
  opts?: { signal?: AbortSignal; fresh?: boolean; race?: boolean }
): Promise<{ base: string; data: T }> {
  const attempt = async (base: string): Promise<{ base: string; data: T }> => {
    try {
      const data = (await fetchJson(base + path, INV_TIMEOUT_MS, opts?.signal)) as T;
      const maybeErr = data as { error?: unknown };
      if (maybeErr && typeof maybeErr.error === "string" && maybeErr.error) {
        throw new Error(maybeErr.error.slice(0, 80));
      }
      setPreferred(base);
      return { base, data };
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && opts?.signal?.aborted) throw err;
      coolBase(base);
      throw err;
    }
  };

  const bases = orderedBases();
  if (bases.length === 0) {
    throw new YtmError("No quedan instancias Invidious disponibles.", "no-instances");
  }

  // Carrera total: compiten TODAS las instancias vivas (tope 6 para
  // no disparar una avalancha si la lista crece) — gana la primera.
  if (opts?.race) {
    try {
      return await Promise.any(bases.slice(0, 6).map(attempt));
    } catch {
      throw new YtmError(
        "Ninguna instancia Invidious responde desde tu red.",
        "down"
      );
    }
  }

  // Con preferida sana: probarla sola y caer al resto solo si falla.
  if (preferredBase && bases[0] === preferredBase) {
    try {
      return await attempt(preferredBase);
    } catch (err) {
      if ((err as Error)?.name === "AbortError" && opts?.signal?.aborted) throw err;
    }
  }

  const rest = bases.filter((b) => b !== preferredBase).slice(0, 3);
  if (rest.length === 0) {
    throw new YtmError(
      "La instancia Invidious preferida no responde. Reintenta en unos minutos.",
      "down"
    );
  }
  try {
    return await Promise.any(rest.map(attempt));
  } catch {
    throw new YtmError(
      "Ninguna instancia Invidious responde desde tu red.",
      "down"
    );
  }
}

/* ───────────────────── Servidor (Piped) ───────────────────── */

/**
 * Piped también permite CORS (access-control-allow-origin: *), así que
 * la búsqueda se sirve por dos caminos en carrera:
 *   1. /api/ytm/… — proxy same-origin con caché (rápido si el servidor
 *      tiene salida a internet).
 *   2. Fetch DIRECTO del navegador a Piped — salva la búsqueda cuando el
 *      servidor no puede salir (p. ej. sandbox sin egress) o cuando Piped
 *      limita la IP del servidor.
 * Gana el primero que devuelva una respuesta válida.
 */
const PIPED_DIRECT_BASE = "https://api.piped.private.coffee";
const DIRECT_TIMEOUT_MS = 7_000;

async function serverJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const attempt = async (url: string, timeoutMs: number): Promise<T> => {
    const d = (await fetchJson(url, timeoutMs, signal)) as T;
    const maybeErr = d as { error?: unknown };
    if (maybeErr && typeof maybeErr.error === "string" && maybeErr.error) {
      throw new Error(maybeErr.error.slice(0, 80));
    }
    return d;
  };

  let data: T;
  try {
    data = await Promise.any([
      attempt(`/api/ytm/${path}`, SERVER_TIMEOUT_MS),
      attempt(`${PIPED_DIRECT_BASE}/${path}`, DIRECT_TIMEOUT_MS),
    ]);
  } catch {
    if (signal?.aborted) {
      const ab = new Error("La petición se canceló.");
      ab.name = "AbortError";
      throw ab;
    }
    throw new YtmError(
      "El buscador de YouTube Music no respondió. Reintenta en unos instantes.",
      "down"
    );
  }
  return data;
}

export type YtmFilter =
  | "music_songs"
  | "music_albums"
  | "music_artists"
  | "music_playlists";

async function serverSearch(
  q: string,
  filter: YtmFilter,
  signal?: AbortSignal
): Promise<PipedSearchResponse> {
  return serverJson<PipedSearchResponse>(
    `search?q=${encodeURIComponent(q)}&filter=${filter}`,
    signal
  );
}

/* ──────────────────────── Cachés ──────────────────────── */

const streamCache = new Map<string, PickedAudio>();
const playlistCache = new Map<string, InvidiousPlaylistResponse>();
const albumCovers = new Map<string, string>();
const artistHints = new Map<string, { name: string; avatar?: string; popularity?: number }>();

/* ──────────────────────── Búsqueda ──────────────────────── */

/** Resultado normalizado de un solo filtro de búsqueda. */
export interface YtmOneResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: PlaylistSummary[];
}

const EMPTY_ONE: YtmOneResults = { tracks: [], albums: [], artists: [], playlists: [] };

/** Búsqueda de un solo filtro (music_songs, music_albums, …). */
export async function ytmSearchOne(
  q: string,
  filter: YtmFilter,
  signal?: AbortSignal
): Promise<YtmOneResults> {
  const query = q.trim();
  if (!query) return EMPTY_ONE;
  const res = await serverSearch(query, filter, signal);
  const items = res.items ?? [];

  switch (filter) {
    case "music_songs":
      return {
        ...EMPTY_ONE,
        tracks: items
          .map(pipedSongToTrack)
          .filter((t): t is Track => !!t)
          .slice(0, 30),
      };
    case "music_albums": {
      const albums = items
        .map(pipedItemToAlbum)
        .filter((a): a is NonNullable<ReturnType<typeof pipedItemToAlbum>> => !!a)
        .slice(0, 18);
      for (const a of albums) {
        if (a.artwork) albumCovers.set(a.id, a.artwork);
      }
      return { ...EMPTY_ONE, albums };
    }
    case "music_artists": {
      const artists = items
        .map(pipedItemToArtist)
        .filter((a): a is NonNullable<ReturnType<typeof pipedItemToArtist>> => !!a)
        .slice(0, 15);
      for (const a of artists) {
        artistHints.set(a.id, {
          name: a.name,
          avatar: a.avatar,
          popularity: a.popularity,
        });
      }
      return { ...EMPTY_ONE, artists };
    }
    case "music_playlists":
      return {
        ...EMPTY_ONE,
        playlists: items
          .map(pipedItemToPlaylist)
          .filter((p): p is NonNullable<ReturnType<typeof pipedItemToPlaylist>> => !!p)
          .slice(0, 15),
      };
  }
}

export async function ytmSearch(
  q: string,
  signal?: AbortSignal
): Promise<YtmOneResults> {
  const query = q.trim();
  if (!query) return EMPTY_ONE;

  const [songs, albums, artists, playlists] = await Promise.allSettled([
    ytmSearchOne(query, "music_songs", signal),
    ytmSearchOne(query, "music_albums", signal),
    ytmSearchOne(query, "music_artists", signal),
    ytmSearchOne(query, "music_playlists", signal),
  ]);

  const ok = [songs, albums, artists].find((r) => r.status === "fulfilled");
  if (!ok) {
    const firstReject = [songs, albums, artists].find((r) => r.status === "rejected");
    const reason = firstReject && firstReject.status === "rejected" ? firstReject.reason : null;
    if (reason instanceof YtmError) throw reason;
    throw new YtmError(
      "La búsqueda en YouTube Music falló. Revisa tu conexión.",
      "down"
    );
  }

  const val = <K extends keyof YtmOneResults>(
    r: PromiseSettledResult<YtmOneResults>,
    k: K
  ): YtmOneResults[K] => (r.status === "fulfilled" ? r.value[k] : []);

  return {
    tracks: val(songs, "tracks"),
    albums: val(albums, "albums"),
    artists: val(artists, "artists"),
    playlists: val(playlists, "playlists"),
  };
}

/* ────────────────── Álbum / playlist (Invidious) ────────────────── */

async function invPlaylist(
  plId: string,
  signal?: AbortSignal
): Promise<InvidiousPlaylistResponse> {
  const cached = playlistCache.get(plId);
  if (cached) return cached;
  const { data } = await invJson<InvidiousPlaylistResponse>(
    `/api/v1/playlists/${encodeURIComponent(plId)}`,
    { signal }
  );
  if (!data || !Array.isArray(data.videos)) {
    throw new YtmError("La lista no llegó bien desde Invidious.", "bad-response");
  }
  playlistCache.set(plId, data);
  return data;
}

export async function ytmGetAlbum(id: string, signal?: AbortSignal): Promise<AlbumDetail> {
  const { data } = await invJson<InvidiousPlaylistResponse>(
    `/api/v1/playlists/${encodeURIComponent(id)}`,
    { signal }
  );
  if (!data || !Array.isArray(data.videos)) {
    throw new YtmError("El álbum no llegó bien desde Invidious.", "bad-response");
  }
  playlistCache.set(id, data);
  const detail = invPlaylistToAlbumDetail(data, albumCovers.get(`ytma:${id}`));
  detail.album.id = `ytma:${id}`;
  if (detail.tracks.length === 0) {
    throw new YtmError("Este álbum no tiene pistas reproducibles.", "not-found");
  }
  return detail;
}

export async function ytmGetPlaylist(
  plId: string,
  signal?: AbortSignal
): Promise<PlaylistDetail> {
  const data = await invPlaylist(plId, signal);
  const title =
    (data.title ?? "Playlist").replace(/^Album\s*[-–—]\s*/i, "").trim() ||
    (data.title ?? "Playlist");
  const first = data.videos?.find((v) => v.author);
  const tracks = (data.videos ?? [])
    .map((v) => invPlaylistVideoToTrack(v))
    .filter((t): t is Track => !!t);
  return {
    playlist: {
      id: `ytmpl:${plId}`,
      title,
      subtitle: cleanArtistName(first?.author) || undefined,
      artwork: albumCovers.get(`ytmpl:${plId}`),
    },
    description: data.description?.trim() || undefined,
    tracks,
  };
}

/* ─────────────────────── Artista ─────────────────────── */

export async function ytmGetArtist(
  channelId: string,
  signal?: AbortSignal
): Promise<ArtistDetail> {
  const hint = artistHints.get(`ytmc:${channelId}`);

  let name = hint?.name;
  let avatar = hint?.avatar;
  let description: string | undefined;

  try {
    const ch = await serverJson<PipedChannelResponse>(`channel/${channelId}`, signal);
    name = cleanArtistName(ch.name) || name;
    avatar = ch.avatarUrl || avatar;
    description = ch.description ?? undefined;
  } catch (err) {
    if ((err as Error)?.name === "AbortError") throw err;
    /* sin canal: seguimos con el hint */
  }

  if (!name) {
    throw new YtmError(
      "No se pudo cargar este artista desde YouTube Music.",
      "not-found"
    );
  }

  const [songsRes, albumsRes] = await Promise.allSettled([
    serverSearch(name, "music_songs", signal),
    serverSearch(name, "music_albums", signal),
  ]);

  const songs = (songsRes.status === "fulfilled" ? songsRes.value.items ?? [] : [])
    .map(pipedSongToTrack)
    .filter((t): t is Track => !!t);

  // Prioriza las pistas del propio artista; si hay pocas, completa con la búsqueda.
  const own = songs.filter((t) => t.artistId === `ytmc:${channelId}`);
  const seen = new Set<string>();
  const top = (own.length >= 6 ? own : songs)
    .filter((t) => {
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    })
    .slice(0, 12);

  const albumItems = albumsRes.status === "fulfilled" ? albumsRes.value.items ?? [] : [];
  const albums = albumItems
    .map(pipedItemToAlbum)
    .filter((a): a is NonNullable<ReturnType<typeof pipedItemToAlbum>> => !!a)
    .filter((a) => looseEquals(a.artist, name) || a.artistId === `ytmc:${channelId}`)
    .slice(0, 15);
  for (const a of albums) {
    if (a.artwork) albumCovers.set(a.id, a.artwork);
  }

  return {
    name,
    avatar,
    description,
    popularity: hint?.popularity,
    songs: top,
    albums,
  };
}

/* ─────────────────── Streams de audio ─────────────────── */

export interface YtmStream {
  url: string;
  quality: string;
  base: string;
  local: boolean;
}

const PIPED_STREAMS_TIMEOUT_MS = 7_000;

/**
 * Respaldo de audio vía Piped (/streams/{id}) cuando TODAS las
 * instancias Invidious han fallado.
 *
 * Es una vía totalmente independiente (otro software, otros
 * servidores): cubre caídas/cooldowns masivos de Invidious. Piped
 * responde con CORS abierto (access-control-allow-origin: *), así
 * que se compiten dos caminos en carrera:
 *   1. Fetch directo del navegador a api.piped.private.coffee.
 *   2. Passthrough por nuestro servidor (/api/ytm/streams/…).
 * El que antes devuelva un audio válido gana. Si la extracción de
 * YouTube está bloqueada para la IP de Piped (pasa por rachas),
 * ambos fallan y se devuelve null sin ensuciar el error original.
 */
async function pipedStreamFallback(
  videoId: string,
  signal?: AbortSignal
): Promise<YtmStream | null> {
  const attempt = async (url: string): Promise<YtmStream> => {
    const d = (await fetchJson(
      url,
      PIPED_STREAMS_TIMEOUT_MS,
      signal
    )) as PipedStreamsResponse;
    if (d && typeof d.error === "string" && d.error) {
      throw new Error(d.error.slice(0, 80));
    }
    const picked = pickAudioFormat(pipedAudioToFormats(d?.audioStreams));
    if (!picked) throw new Error("sin audio");
    streamCache.set(videoId, picked);
    return { url: picked.url, quality: picked.quality, base: "piped", local: false };
  };

  try {
    return await Promise.any([
      attempt(`${PIPED_DIRECT_BASE}/streams/${encodeURIComponent(videoId)}`),
      attempt(`/api/ytm/streams/${encodeURIComponent(videoId)}`),
    ]);
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    return null;
  }
}

async function resolveAudio(
  videoId: string,
  opts?: { local?: boolean; signal?: AbortSignal }
): Promise<YtmStream> {
  /* race: la URL de audio es la vía crítica al dar play — se compiten
     todas las instancias vivas para minimizar la espera. */
  let invError: unknown = null;
  try {
    const { base, data } = await invJson<InvidiousVideoResponse>(
      `/api/v1/videos/${encodeURIComponent(videoId)}${opts?.local ? "?local=true" : ""}`,
      { signal: opts?.signal, race: !opts?.local }
    );
    const picked = pickAudioFormat(data.adaptiveFormats);
    if (!picked) {
      throw new YtmError(
        "Esta pista no tiene audio disponible en YouTube Music.",
        "no-audio"
      );
    }
    streamCache.set(videoId, picked);
    return { url: picked.url, quality: picked.quality, base, local: !!opts?.local };
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && opts?.signal?.aborted) throw err;
    invError = err;
  }

  /* Invidious falló por completo → respaldo Piped antes de rendirse.
     (Solo en la variante directa: la local=true ya ES un reintento.) */
  if (!opts?.local) {
    const alt = await pipedStreamFallback(videoId, opts?.signal).catch(
      () => null
    );
    if (alt) return alt;
  }

  if (invError instanceof YtmError) throw invError;
  throw new YtmError(
    "Ninguna instancia Invidious responde desde tu red.",
    "down"
  );
}

/** URL de audio de una pista ytm:{videoId} (caché de sesión incluida). */
export async function ytmResolveStream(
  videoId: string,
  signal?: AbortSignal
): Promise<YtmStream> {
  const cached = streamCache.get(videoId);
  if (cached) {
    return {
      url: cached.url,
      quality: cached.quality,
      base: preferredBase ?? INVIDIOUS_BASES[0],
      local: cached.url.includes("/videoplayback?") && !cached.url.includes("googlevideo.com"),
    };
  }
  return resolveAudio(videoId, { signal });
}

/**
 * Reintento cuando una URL de audio falla en el <audio>:
 *  1. Si era directa de googlevideo → pedir la variante proxied por la
 *     instancia (local=true), que funciona desde cualquier IP.
 *  2. Si ya era proxied → enfriar la instancia y resolver en otra.
 */
export async function ytmRetryStream(
  videoId: string,
  failedUrl: string
): Promise<YtmStream | null> {
  const wasDirect = !failedUrl.includes("/videoplayback?") || failedUrl.includes("googlevideo.com");
  streamCache.delete(videoId);

  if (wasDirect) {
    try {
      return await resolveAudio(videoId, { local: true });
    } catch {
      /* seguimos rotando */
    }
  } else {
    const base = new URL(failedUrl).origin;
    coolBase(base);
    preferredBase = null;
    try {
      return await resolveAudio(videoId, {});
    } catch {
      /* última opción abajo */
    }
  }

  try {
    return await resolveAudio(videoId, { local: true });
  } catch {
    return null;
  }
}

/** Precalienta la URL del stream (siguiente pista de la cola). */
export function ytmPrefetch(videoId: string): void {
  if (streamCache.has(videoId)) return;
  void resolveAudio(videoId, {}).catch(() => undefined);
}

/* ─────────────── Salud (Configuración) ─────────────── */

export async function ytmPing(): Promise<
  { ok: true; ms: number; base?: string; full: boolean } | { ok: false; error: string }
> {
  const started = Date.now();
  try {
    const data = (await fetchJson(
      "/api/ytm/search?q=bad%20bunny&filter=music_songs",
      SERVER_TIMEOUT_MS
    )) as PipedSearchResponse;
    if (!data.items || data.items.length === 0) {
      throw new Error("la búsqueda no devolvió resultados");
    }
  } catch (err) {
    return {
      ok: false,
      error:
        (err as Error)?.name === "AbortError"
          ? "Sin respuesta (timeout)"
          : (err as Error)?.message || "Sin conexión",
    };
  }

  const ms = Date.now() - started;
  // Prueba opcional de la vía de álbumes/audio (navegador → Invidious)
  let base: string | undefined;
  try {
    const inv = await invJson<InvidiousPlaylistResponse>(
      "/api/v1/playlists/OLAK5uy_lyHAnjFoQ3oA99xB_bjZRFiSu43NthCfY"
    );
    base = inv.base;
    if (!Array.isArray(inv.data.videos) || inv.data.videos.length === 0) {
      throw new Error("sin pistas");
    }
    return { ok: true, ms, base, full: true };
  } catch {
    toast.warning("Búsqueda OK, pero la instancia de audio no responde", {
      description:
        "La búsqueda y portadas funcionan; el audio usa instancias Invidious desde tu navegador. Reintenta más tarde si falla la reproducción.",
      duration: 6000,
    });
    return { ok: true, ms, full: false };
  }
}

/** Instancia preferida actual (para mostrarla en Configuración). */
export function currentInvidiousBase(): string | null {
  if (!prefLoaded) {
    preferredBase = loadPreferred();
    prefLoaded = true;
  }
  return preferredBase;
}
