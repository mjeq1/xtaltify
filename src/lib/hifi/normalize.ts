"use client";

import type {
  RawAlbum,
  RawAlbumRef,
  RawArtist,
  RawArtistRef,
  RawPlaylist,
  RawSection,
  RawTrack,
} from "./types";
import type { Album, Artist, PlaylistSummary, Track } from "@/lib/types";

/* ─────────────────────── Utilidades de imágenes ─────────────────────── */

/**
 * Convierte un UUID de portada de Tidal (`4d9b…-a9a1-…`) en la URL del CDN
 * `resources.tidal.com`. Si ya es una URL absoluta (instancias modernas),
 * se devuelve tal cual.
 */
export function tidalCoverUrl(
  uuid: string | null | undefined,
  size: 80 | 160 | 320 | 640 | 1280 = 640
): string {
  if (!uuid) return "";
  if (/^https?:\/\//i.test(uuid)) return uuid;
  const slug = uuid.replace(/-/g, "");
  return `https://resources.tidal.com/images/${slug}/${size}x${size}.jpg`;
}

export function artistPictureUrl(uuid: string | null | undefined): string {
  if (!uuid) return "";
  if (/^https?:\/\//i.test(uuid)) return uuid;
  const slug = uuid.replace(/-/g, "");
  return `https://resources.tidal.com/images/${slug}/320x320.jpg`;
}

/* ─────────────────────── Normalizadores ─────────────────────── */

export function normalizeArtistName(
  artist?: RawArtistRef | null,
  artists?: RawArtistRef[] | null
): string {
  if (artist?.name) return artist.name;
  if (Array.isArray(artists) && artists.length > 0) {
    return artists.map((a) => a?.name).filter(Boolean).join(", ");
  }
  return "Artista desconocido";
}

export function kindFromTidalType(t?: string): string | undefined {
  if (!t) return undefined;
  const up = t.toUpperCase();
  if (up === "SINGLE") return "Single";
  if (up === "EP") return "EP";
  if (up === "COMPILATION") return "Compilación";
  if (up === "ALBUM") return "Álbum";
  return t;
}

export function normalizeTrack(t: RawTrack): Track {
  const album = t.album;
  return {
    id: String(t.id),
    title: t.title ?? "Sin título",
    artist: normalizeArtistName(t.artist, t.artists),
    artistId:
      t.artist?.id != null
        ? String(t.artist.id)
        : t.artists?.[0]?.id != null
          ? String(t.artists[0].id)
          : undefined,
    album: album?.title,
    albumId: album?.id != null ? String(album.id) : undefined,
    artwork: tidalCoverUrl(album?.cover ?? (t as { cover?: string }).cover),
    preview: undefined,
    durationMs: (t.duration ?? 0) * 1000,
    explicit: Boolean(t.explicit),
    trackNumber: t.trackNumber,
    quality: t.audioQuality,
    isrc: t.isrc,
    mixes: t.mixes,
  };
}

export function normalizeAlbum(a: RawAlbum): Album {
  return {
    id: String(a.id),
    title: a.title ?? "Sin título",
    artist: normalizeArtistName(a.artist, a.artists),
    artistId:
      a.artist?.id != null ? String(a.artist.id) : undefined,
    artwork: tidalCoverUrl(a.cover),
    trackCount: a.numberOfTracks,
    year: a.releaseDate?.slice(0, 4),
    kind: kindFromTidalType(a.type),
  };
}

export function normalizeArtist(a: RawArtist): Artist {
  return {
    id: String(a.id),
    name: a.name ?? "—",
    avatar: artistPictureUrl(a.picture),
    popularity: a.popularity,
  };
}

export function normalizePlaylist(p: RawPlaylist): PlaylistSummary {
  const img = p.image ?? p.squareImage;
  return {
    id: String(p.uuid ?? p.id ?? ""),
    title: p.title ?? "Playlist",
    subtitle:
      p.description?.replace(/<[^>]*>/g, "").trim() ||
      (p.numberOfTracks != null
        ? `${p.numberOfTracks} canciones`
        : "Playlist de Tidal"),
    artwork: tidalCoverUrl(img) || undefined,
  };
}

/* ─────────────── Utilidades de parsing tolerante ─────────────── */

/** Convierte una sección cruda (objeto con items | array | null) en array. */
export function sectionItems<T>(section: RawSection<T> | T[] | undefined | null): T[] {
  if (!section) return [];
  if (Array.isArray(section)) return section;
  return Array.isArray(section.items) ? section.items : [];
}

/**
 * Búsqueda tolerante de secciones dentro de respuestas de instancias.
 * Algunas devuelven { data: { tracks: { items } } }, otras { tracks: [...] }.
 */
export function findSection(
  source: unknown,
  keys: string[],
  visited = new Set<unknown>()
): { items: unknown[] } | null {
  if (!source || typeof source !== "object" || visited.has(source)) return null;
  visited.add(source);

  if (Array.isArray(source)) {
    for (const e of source) {
      const found = findSection(e, keys, visited);
      if (found) return found;
    }
    return null;
  }

  const obj = source as Record<string, unknown>;
  for (const k of keys) {
    const v = obj[k];
    if (Array.isArray(v)) return { items: v };
    if (v && typeof v === "object") {
      const vo = v as Record<string, unknown>;
      if (Array.isArray(vo.items)) return vo as { items: unknown[] };
    }
  }
  for (const v of Object.values(obj)) {
    const found = findSection(v, keys, visited);
    if (found) return found;
  }
  return null;
}
