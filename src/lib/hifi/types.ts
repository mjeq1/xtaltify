/**
 * Tipos del ecosistema "hifi-api" (compatibles con monochrome / Lucida / Kinoplus).
 * Estas instancias exponen rutas estilo:
 *   /search/?q=…  /track/?id=…  /album/?id=…  /artist/?id=…
 *   /playlist/?id=…  /lyrics/?id=…  /info/?id=…
 * y devuelven sobres JSON { version: "2.x", … }.
 */

export type AudioQuality =
  | "HI_RES_LOSSLESS"
  | "LOSSLESS"
  | "HIGH"
  | "LOW"
  | "DOLBY_ATMOS_EAC3_HIGH"
  | "DOLBY_ATMOS_EAC3_LOW";

export const QUALITY_ORDER: AudioQuality[] = [
  "HI_RES_LOSSLESS",
  "LOSSLESS",
  "HIGH",
  "LOW",
];

export const QUALITY_LABELS: Record<AudioQuality, string> = {
  HI_RES_LOSSLESS: "Hi-Res sin pérdida (FLAC 24-bit)",
  LOSSLESS: "Sin pérdida (FLAC 16-bit)",
  HIGH: "Alta (320 kbps)",
  LOW: "Baja (96 kbps)",
  DOLBY_ATMOS_EAC3_HIGH: "Dolby Atmos (alto)",
  DOLBY_ATMOS_EAC3_LOW: "Dolby Atmos (bajo)",
};

/** Cadena de compensación si la calidad pedida no está disponible. */
export function qualityFallbackChain(preferred: AudioQuality): AudioQuality[] {
  const chain = [preferred];
  for (const q of QUALITY_ORDER) if (q !== preferred) chain.push(q);
  return chain;
}

/* ─────────────── Objetos crudos de Tidal/hifi-api ─────────────── */

export interface RawArtistRef {
  id: number | string;
  name: string;
  type?: string;
  picture?: string | null;
}

export interface RawAlbumRef {
  id: number | string;
  title: string;
  cover?: string | null;
  releaseDate?: string;
  vibrantColor?: string;
}

export interface RawTrack {
  id: number | string;
  title: string;
  duration?: number;
  explicit?: boolean;
  isrc?: string;
  trackNumber?: number;
  volumeNumber?: number;
  audioQuality?: string;
  audioModes?: string[];
  mediaMetadata?: { tags?: string[] };
  artist?: RawArtistRef;
  artists?: RawArtistRef[];
  album?: RawAlbumRef;
  version?: string | null;
  type?: string;
  mixes?: Record<string, string>;
  streamReady?: boolean;
  allowStreaming?: boolean;
}

export interface RawAlbum {
  id: number | string;
  title: string;
  cover?: string | null;
  releaseDate?: string;
  numberOfTracks?: number;
  numberOfVolumes?: number;
  type?: string; // ALBUM | SINGLE | EP | COMPILATION
  artist?: RawArtistRef;
  artists?: RawArtistRef[];
  copyright?: string;
}

export interface RawArtist {
  id: number | string;
  name: string;
  picture?: string | null;
  popularity?: number;
  type?: string;
}

export interface RawPlaylist {
  uuid?: string;
  id?: number | string;
  title: string;
  description?: string;
  image?: string;
  numberOfTracks?: number;
  squareImage?: string;
}

export interface RawSection<T> {
  items?: T[];
  limit?: number;
  offset?: number;
  totalNumberOfItems?: number;
}

export interface RawSearchResponse {
  version?: string;
  data?: {
    artists?: RawSection<RawArtist> | RawArtist[];
    albums?: RawSection<RawAlbum> | RawAlbum[];
    tracks?: RawSection<RawTrack> | RawTrack[];
    playlists?: RawSection<RawPlaylist> | RawPlaylist[];
    videos?: RawSection<unknown> | unknown[];
  };
  /** Algunas instancias devuelven el formato Tidal v1 directo */
  artists?: RawSection<RawArtist> | RawArtist[];
  albums?: RawSection<RawAlbum> | RawAlbum[];
  tracks?: RawSection<RawTrack> | RawTrack[];
  playlists?: RawSection<RawPlaylist> | RawPlaylist[];
  [k: string]: unknown;
}

export interface RawAlbumResponse {
  version?: string;
  data?: RawAlbum;
  album?: RawAlbum;
  items?: RawSection<RawTrack> | RawTrack[];
  tracks?: RawSection<RawTrack> | RawTrack[];
}

export interface RawArtistResponse {
  version?: string;
  data?: RawArtist;
  artist?: RawArtist;
  name?: string;
  picture?: string | null;
  bio?: string;
  albums?: RawSection<RawAlbum> | RawAlbum[];
  topTracks?: RawSection<RawTrack> | RawTrack[];
  eps?: RawSection<RawAlbum> | RawAlbum[];
  singles?: RawSection<RawAlbum> | RawAlbum[];
}

export interface RawPlaylistResponse {
  version?: string;
  data?: RawPlaylist;
  playlist?: RawPlaylist;
  title?: string;
  description?: string;
  squareImage?: string;
  image?: string;
  items?: RawSection<RawTrack> | RawTrack[];
  tracks?: RawSection<RawTrack> | RawTrack[];
}

export interface RawLyricsResponse {
  version?: string;
  data?: { lyrics?: string };
  lyrics?: { lyrics?: string } | string;
}

/** Repuesta de /track/ — información de reproducción. */
export interface RawPlaybackInfo {
  trackId?: number | string;
  audioQuality?: string;
  audioMode?: string;
  manifestMimeType?: string;
  manifest?: string;
  bitDepth?: number;
  sampleRate?: number;
  replayGain?: number;
  peak?: number;
  albumPeak?: number;
  albumReplayGain?: number;
}

export interface RawTrackResponse {
  version?: string;
  data?: RawPlaybackInfo;
  info?: RawPlaybackInfo;
  /** Algunas instancias aplana los campos */
  manifest?: string;
  manifestMimeType?: string;
  audioQuality?: string;
  bitDepth?: number;
  sampleRate?: number;
}

/** Manifiesto BTS decodificado (JSON en base64). */
export interface BtsManifest {
  mimeType?: string;
  codecs?: string;
  urls?: string[];
  trackId?: number | string;
}
