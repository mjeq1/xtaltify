"use client";

/**
 * Normalizadores de la API tracks.monochrome.st → tipos de la app
 * (Track / Album / Artist). Puerto tipado del oficial js/tracks-api.js.
 */

import type { Album, Artist, Track } from "@/lib/types";
import {
  makeTracksId,
  TRACKS_DEFAULT_BASE,
  type RawTracksArtist,
  type RawTracksArtistResponse,
  type RawTracksRelease,
  type RawTracksTrack,
} from "./types";

/** Limpia una cadena para comparación difusa título/artista. */
export function cleanString(str: unknown): string {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(feat|featuring|ft)\.?\s+.*$/i, "")
    .replace(/[\(\[\{].*?[\)\]\}]/g, "")
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

/** Convierte rutas de imagen relativas en absolutas contra la base. */
export function absolutizeImage(url: string | undefined | null): string {
  const u = String(url ?? "");
  if (!u) return "";
  if (u.startsWith("http://") || u.startsWith("https://") || u.startsWith("data:")) return u;
  if (u.startsWith("/")) return `${TRACKS_DEFAULT_BASE}${u}`;
  return u;
}

function firstArtistName(item: RawTracksTrack | RawTracksRelease): string {
  return (
    item.artistNames?.[0] ??
    item.artists?.[0]?.name ??
    item.artists?.[0]?.displayName ??
    "Artista desconocido"
  );
}

function firstArtistId(item: RawTracksTrack | RawTracksRelease): string {
  const raw =
    item.artistIds?.[0] ?? item.artists?.[0]?.artistId ?? item.artists?.[0]?.id ?? "";
  return raw ? String(raw) : "";
}

/** Duración en ms desde segundos o ms (la API puede devolver ambos). */
function durationMs(d: number | undefined): number {
  if (d == null) return 0;
  return d > 1000 ? Math.round(d) : Math.round(d * 1000);
}

export function normalizeTracksTrack(item: RawTracksTrack): Track | null {
  if (!item) return null;
  const rawId = String(item.trackId ?? item.id ?? "");
  if (!rawId) return null;

  const artwork = absolutizeImage(item.artwork ?? item.cover);
  const releaseId = item.releaseId ? String(item.releaseId) : "";
  const albumTitle =
    item.albumTitle ?? item.releaseTitle ?? item.release?.title ?? "";

  return {
    id: makeTracksId("track", rawId),
    title: item.title || "Título desconocido",
    artist: firstArtistName(item),
    artistId: firstArtistId(item) ? makeTracksId("artist", firstArtistId(item)) : undefined,
    album: albumTitle || undefined,
    albumId: releaseId ? makeTracksId("album", releaseId) : undefined,
    artwork,
    /** URL directa y estable del FLAC (no requiere resolución previa). */
    streamUrl: `${TRACKS_DEFAULT_BASE}/track/${rawId}`,
    durationMs: durationMs(item.duration),
    explicit: Boolean(item.explicit),
    trackNumber: item.trackNumber || 1,
    quality: "LOSSLESS",
    isrc: item.isrc || "",
  };
}

export function normalizeTracksRelease(item: RawTracksRelease): Album | null {
  if (!item) return null;
  const rawId = String(item.releaseId ?? item.id ?? "");
  if (!rawId) return null;

  const year = item.releaseDate ? String(item.releaseDate).slice(0, 4) : undefined;
  const type = String(item.releaseType ?? "ALBUM").toUpperCase();
  const kind =
    type.includes("SINGLE")
      ? "Single"
      : type.includes("EP")
        ? "EP"
        : type.includes("COMPILATION")
          ? "Compilación"
          : "Álbum";

  return {
    id: makeTracksId("album", rawId),
    title: item.title || "Álbum desconocido",
    artist: firstArtistName(item),
    artistId: firstArtistId(item) ? makeTracksId("artist", firstArtistId(item)) : undefined,
    artwork: absolutizeImage(item.artwork ?? item.cover),
    trackCount:
      item.trackCount ?? (Array.isArray(item.tracks) ? item.tracks.length : 0) ?? 0,
    year: year && /^\d{4}$/.test(year) ? year : undefined,
    kind,
  };
}

export function normalizeTracksArtist(item: RawTracksArtist): Artist | null {
  if (!item) return null;
  const rawId = String(item.artistId ?? item.id ?? "");
  if (!rawId) return null;
  return {
    id: makeTracksId("artist", rawId),
    name: item.displayName || item.name || "Artista desconocido",
    avatar: absolutizeImage(item.avatar ?? item.picture) || undefined,
    popularity: 0,
  };
}

export function releaseCopyright(item: RawTracksRelease): string | undefined {
  return item.copyrights?.[0]?.text || item.label || undefined;
}

/**
 * Puntúa un candidato de tracks contra una pista objetivo
 * (puerto de scoreTrackCandidate: ISRC exacto=200; título+artista+duración).
 */
export function scoreTrackCandidate(
  candidate: Track,
  target: { title: string; artist: string; durationMs: number; isrc?: string }
): number {
  if (!candidate) return 0;

  const targetIsrc = (target.isrc || "").trim().toLowerCase();
  const candIsrc = (candidate.isrc || "").trim().toLowerCase();
  if (targetIsrc && candIsrc && targetIsrc === candIsrc) return 200;

  let score = 0;
  const tTitle = cleanString(target.title);
  const cTitle = cleanString(candidate.title);
  if (tTitle && cTitle) {
    if (tTitle === cTitle) score += 100;
    else if (tTitle.includes(cTitle) || cTitle.includes(tTitle)) score += 65;
  }

  const tArtist = cleanString(target.artist);
  const cArtist = cleanString(candidate.artist);
  if (tArtist && cArtist) {
    if (tArtist === cArtist || tArtist.includes(cArtist) || cArtist.includes(tArtist)) {
      score += 50;
    }
  }

  const tDur = Math.round(target.durationMs / 1000);
  const cDur = Math.round(candidate.durationMs / 1000);
  if (tDur > 0 && cDur > 0) {
    const diff = Math.abs(tDur - cDur);
    if (diff <= 3) score += 25;
    else if (diff <= 7) score += 10;
  }
  return score;
}

/** Datos crudos mínimos de un artista para ArtistDetail. */
export interface NormalizedArtistData {
  artist: Artist;
  bio: string;
}
