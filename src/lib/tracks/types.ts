/**
 * Tipos crudos de la API tracks.monochrome.st
 * ("Music API Proxy & Track Streamer", el backend oficial de monochrome
 * tras abandonar hifi-api). Puertos del cliente oficial js/tracks-api.js.
 */

export interface RawTracksArtist {
  artistId?: string | number;
  id?: string | number;
  name?: string;
  displayName?: string;
  avatar?: string;
  picture?: string;
  banner?: string;
  bio?: string;
  biography?: string;
}

export interface RawTracksTrack {
  trackId?: string | number;
  id?: string | number;
  recordingId?: string | number;
  title?: string;
  duration?: number;
  explicit?: boolean;
  isrc?: string;
  playable?: boolean;
  artwork?: string;
  cover?: string;
  albumTitle?: string;
  releaseTitle?: string;
  release?: { title?: string };
  releaseId?: string | number;
  releaseDate?: string;
  trackNumber?: number;
  discNumber?: number;
  artistIds?: Array<string | number>;
  artistNames?: string[];
  artists?: Array<{
    artistId?: string | number;
    id?: string | number;
    name?: string;
    displayName?: string;
    avatar?: string;
  }>;
}

export interface RawTracksRelease {
  releaseId?: string | number;
  id?: string | number;
  title?: string;
  releaseType?: string;
  releaseDate?: string;
  artwork?: string;
  cover?: string;
  explicit?: boolean;
  label?: string;
  trackCount?: number;
  tracks?: RawTracksTrack[];
  copyrights?: Array<{ text?: string }>;
  artistIds?: Array<string | number>;
  artistNames?: string[];
  artists?: Array<{
    artistId?: string | number;
    id?: string | number;
    name?: string;
    displayName?: string;
  }>;
}

export interface RawTracksPlaylist {
  playlistId?: string | number;
  id?: string | number;
  title?: string;
  description?: string;
  thumbnail?: string;
  trackCount?: number;
}

/** Respuesta unificada de GET /search?q= */
export interface RawTracksSearchResponse {
  tracks?: RawTracksTrack[];
  releases?: RawTracksRelease[];
  artists?: RawTracksArtist[];
  playlists?: RawTracksPlaylist[];
}

/** Respuesta de GET /releases/:id */
export interface RawTracksReleaseResponse extends RawTracksRelease {
  tracks?: RawTracksTrack[];
}

/** Respuesta de GET /artists/:id */
export interface RawTracksArtistResponse extends RawTracksArtist {
  albums?: RawTracksRelease[];
  singles?: RawTracksRelease[];
  compilations?: RawTracksRelease[];
  topTracks?: RawTracksTrack[];
}

export const TRACKS_DEFAULT_BASE = "https://tracks.monochrome.st";

/** Prefijo de ID para distinguir contenido de tracks frente a hifi. */
export const TRACKS_PREFIX = "tracks:";

export function makeTracksId(kind: "track" | "album" | "artist", raw: string | number): string {
  return `${TRACKS_PREFIX}${kind}:${raw}`;
}

export function parseTracksId(
  id: string
): { kind: "track" | "album" | "artist"; raw: string } | null {
  const m = /^tracks:(track|album|artist):(.+)$/.exec(id);
  if (!m) return null;
  return { kind: m[1] as "track" | "album" | "artist", raw: m[2] };
}
