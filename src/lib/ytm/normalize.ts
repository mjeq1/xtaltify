/**
 * Normalización Piped/Invidious → tipos internos de la app
 * (Track / Album / Artist / PlaylistSummary / AlbumDetail).
 */

import type {
  Album,
  AlbumDetail,
  Artist,
  PlaylistSummary,
  Track,
} from "@/lib/types";
import type {
  InvidiousFormat,
  InvidiousPlaylistResponse,
  InvidiousPlaylistVideo,
  InvidiousVideoThumbnail,
  PipedAudioStream,
  PipedSearchItem,
} from "./types";
import {
  channelIdFromPipedUrl,
  makeYtmId,
  playlistIdFromPipedUrl,
  videoIdFromPipedUrl,
} from "./types";

/** "Bad Bunny - Topic" → "Bad Bunny" (los canales automáticos de YTM). */
export function cleanArtistName(name: string | undefined): string {
  if (!name) return "";
  return name.replace(/\s*[-–—]\s*Topic\s*$/i, "").trim();
}

function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Item music_songs → Track */
export function pipedSongToTrack(item: PipedSearchItem): Track | null {
  const videoId = videoIdFromPipedUrl(item.url);
  if (!videoId || !item.title) return null;
  const channelId = channelIdFromPipedUrl(item.uploaderUrl) ?? undefined;
  return {
    id: makeYtmId("track", videoId),
    title: item.title,
    artist: cleanArtistName(item.uploaderName) || "YouTube Music",
    artistId: channelId ? makeYtmId("artist", channelId) : undefined,
    artwork: item.thumbnail ?? "",
    durationMs: Math.max(0, (item.duration ?? 0) * 1000),
    quality: "AAC",
  };
}

/** Item music_albums → Album (también sirve para playlists públicas) */
export function pipedItemToAlbum(item: PipedSearchItem): Album | null {
  const plId = playlistIdFromPipedUrl(item.url);
  const title = item.name ?? item.title;
  if (!plId || !title) return null;
  const isUserPlaylist = plId.startsWith("PL");
  const channelId = channelIdFromPipedUrl(item.uploaderUrl) ?? undefined;
  return {
    id: makeYtmId(isUserPlaylist ? "playlist" : "album", plId),
    title,
    artist: cleanArtistName(item.uploaderName) || "YouTube Music",
    artistId: channelId ? makeYtmId("artist", channelId) : undefined,
    artwork: item.thumbnail ?? "",
    trackCount: item.videos && item.videos > 0 ? item.videos : undefined,
    kind: isUserPlaylist ? "Compilación" : "Álbum",
  };
}

/** Item music_artists → Artist */
export function pipedItemToArtist(item: PipedSearchItem): Artist | null {
  const channelId = channelIdFromPipedUrl(item.url);
  const name = cleanArtistName(item.name ?? item.title);
  if (!channelId || !name) return null;
  // Popularidad aproximada a partir de suscriptores (log, 0-100)
  const subs = item.subscribers ?? 0;
  const popularity = Math.min(
    100,
    Math.max(1, Math.round(Math.log10(Math.max(10, subs)) * 18))
  );
  return {
    id: makeYtmId("artist", channelId),
    name,
    avatar: item.thumbnail,
    popularity,
  };
}

/** Item music_playlists → PlaylistSummary */
export function pipedItemToPlaylist(item: PipedSearchItem): PlaylistSummary | null {
  const plId = playlistIdFromPipedUrl(item.url);
  const title = item.name ?? item.title;
  if (!plId || !title) return null;
  return {
    id: makeYtmId("playlist", plId),
    title,
    subtitle: cleanArtistName(item.uploaderName) || undefined,
    artwork: item.thumbnail,
  };
}

function bestThumbnail(
  thumbs: InvidiousVideoThumbnail[] | undefined
): string {
  if (!thumbs || thumbs.length === 0) return "";
  const order = ["maxresdefault", "maxres", "sddefault", "high", "medium", "default"];
  for (const q of order) {
    const hit = thumbs.find((t) => t.quality === q && t.url);
    if (hit) return hit.url as string;
  }
  return thumbs[0]?.url ?? "";
}

/** Vídeo de una playlist Invidious → Track */
export function invPlaylistVideoToTrack(
  v: InvidiousPlaylistVideo,
  fallbackAlbum?: string
): Track | null {
  if (!v.videoId || !v.title) return null;
  return {
    id: makeYtmId("track", v.videoId),
    title: v.title,
    artist: cleanArtistName(v.author) || "YouTube Music",
    artistId: v.authorId ? makeYtmId("artist", v.authorId) : undefined,
    album: fallbackAlbum,
    artwork: bestThumbnail(v.videoThumbnails),
    durationMs: Math.max(0, (v.lengthSeconds ?? 0) * 1000),
    quality: "AAC",
  };
}

/**
 * Respuesta de playlist Invidious → AlbumDetail.
 * Invidious titula los álbumes "Album – Título"; lo limpiamos.
 */
export function invPlaylistToAlbumDetail(
  data: InvidiousPlaylistResponse,
  coverHint?: string
): AlbumDetail {
  const rawTitle = data.title ?? "Álbum";
  const title = rawTitle.replace(/^Album\s*[-–—]\s*/i, "").trim() || rawTitle;
  const videos = data.videos ?? [];
  const first = videos.find((v) => v.authorId);
  const artist = cleanArtistName(first?.author) || "YouTube Music";
  const artistId = first?.authorId
    ? makeYtmId("artist", first.authorId)
    : undefined;
  const artwork =
    coverHint || data.playlistThumbnail || bestThumbnail(videos[0]?.videoThumbnails);
  const album: Album = {
    id: "", // lo rellena el llamador (necesita el playlistId)
    title,
    artist,
    artistId,
    artwork,
    trackCount: data.videoCount ?? videos.length,
    kind: "Álbum",
  };
  const tracks = videos
    .map((v) => invPlaylistVideoToTrack(v, title))
    .filter((t): t is Track => !!t);
  return {
    album,
    tracks,
    copyright: data.description?.trim() || undefined,
  };
}

/* ───────────────────── Streams de audio ───────────────────── */

/** Orden de preferencia de itags de solo-audio (compatibilidad + calidad). */
const ITAG_PRIORITY = [140, 251, 250, 249, 139, 599, 600];

/* Capacidad REAL del navegador: Safari/iOS (y algunos WebKit) no
   decodifican WebM/Opus — si se elige un stream opus allí, el
   <audio> falla al cargar (cola muerta + bucles de reintento).
   La sonda solo existe en el navegador; en SSR se deja pasar. */
const CAN_WEBM_OPUS = (() => {
  if (typeof document === "undefined") return true;
  try {
    const probe = document.createElement("audio");
    return probe.canPlayType('audio/webm; codecs="opus"') !== "";
  } catch {
    return true;
  }
})();

const isWebmFormat = (f: InvidiousFormat): boolean => {
  const t = typeof f.type === "string" ? f.type : "";
  return t.includes("webm") || t.includes("opus");
};

export interface PickedAudio {
  url: string;
  itag: number;
  quality: string;
  mimeType: string;
  bitrateKbps: number;
  sampleRate?: number;
}

/** Elige la mejor pista de audio de los adaptiveFormats de Invidious.
 *  En navegadores sin WebM/Opus (Safari/iOS) los streams webm se
 *  descartan: antes se elegía opus, el <audio> reventaba y la cola
 *  quedaba muerta aunque hubiera un AAC disponible. */
export function pickAudioFormat(
  formats: InvidiousFormat[] | undefined
): PickedAudio | null {
  if (!formats || formats.length === 0) return null;
  const all = formats.filter(
    (f) =>
      typeof f.type === "string" &&
      f.type.startsWith("audio") &&
      typeof f.url === "string" &&
      f.url.length > 0
  );
  if (all.length === 0) return null;
  const audio = CAN_WEBM_OPUS ? all : all.filter((f) => !isWebmFormat(f));
  /* Si la pista SOLO existe en webm y el navegador no lo soporta, se
     entrega igualmente (último recurso): el motor la reintentará por
     otra vía antes de rendirse. */
  const pool = audio.length > 0 ? audio : all;

  const byItag = new Map<number, InvidiousFormat>();
  for (const f of pool) {
    const itag = Number(f.itag);
    if (!Number.isNaN(itag)) byItag.set(itag, f);
  }

  let chosen: InvidiousFormat | undefined;
  for (const it of ITAG_PRIORITY) {
    chosen = byItag.get(it);
    if (chosen) break;
  }
  if (!chosen) chosen = pool[0];

  const itag = Number(chosen.itag) || 0;
  const bitrate = Number(chosen.bitrate) || 0;
  const kbps = Math.round(bitrate / 1000);
  const isOpus = (chosen.type ?? "").includes("opus");
  const sampleRate = Number(chosen.audioSampleRate) || undefined;

  return {
    url: chosen.url as string,
    itag,
    mimeType: isOpus ? "audio/webm; codecs=opus" : "audio/mp4; codecs=mp4a.40.2",
    bitrateKbps: kbps || (itag === 140 ? 128 : isOpus ? 130 : 64),
    quality: isOpus
      ? `Opus · ${kbps || 130} kbps`
      : `AAC · ${kbps || 128} kbps`,
    sampleRate,
  };
}

/** ¿Dos títulos/artistas hablan de lo mismo? (para filtrar resultados) */
export function looseEquals(a: string, b: string): boolean {
  return normalizeText(a) === normalizeText(b);
}

/* ─────────── Respaldo de audio vía Piped ─────────── */

/**
 * audioStreams de Piped → adaptiveFormats "estilo Invidious" para
 * reutilizar pickAudioFormat (mismas reglas de compatibilidad
 * Safari/iOS con WebM/Opus).
 *
 * Piped no expone itag: se deriva del códec (140 = AAC m4a,
 * 251 = Opus webm) para que la prioridad de ITAG_PRIORITY siga
 * eligiendo bien. Si hay varias pistas de idioma, se prefieren las
 * originales (audioTrackName nulo) y se descartan los doblajes.
 */
export function pipedAudioToFormats(
  streams: PipedAudioStream[] | undefined
): InvidiousFormat[] {
  const usable = (streams ?? []).filter(
    (s) => typeof s.url === "string" && s.url.length > 0
  );
  const original = usable.filter(
    (s) => !s.audioTrackName || s.audioTrackName === "original"
  );
  const pool = original.length > 0 ? original : usable;
  return pool.map((s) => {
    const opus =
      (s.mimeType ?? "").includes("opus") || s.format === "WEBMA_OPUS";
    return {
      url: s.url as string,
      type:
        s.mimeType ??
        (opus ? "audio/webm; codecs=opus" : "audio/mp4; codecs=mp4a.40.2"),
      bitrate: s.bitrate,
      itag: opus ? 251 : 140,
    };
  });
}
