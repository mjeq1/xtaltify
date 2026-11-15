import type { AudioQuality } from "@/lib/hifi/types";

export interface Track {
  /** ID numérico de Tidal que exponen las instancias hifi-api */
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  artwork: string;
  /**
   * URL de stream resuelta bajo demanda (no se conoce al listar).
   * El motor de audio la resuelve con la instancia y la cachea.
   */
  streamUrl?: string;
  /** Compatibilidad con el pipeline anterior */
  preview?: string;
  durationMs: number;
  explicit?: boolean;
  trackNumber?: number;
  quality?: string;
  isrc?: string;
  mixes?: Record<string, string>;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artistId?: string;
  artwork: string;
  trackCount?: number;
  year?: string;
  /** "Álbum" | "Single" | "EP" | "Compilación" */
  kind?: string;
}

export interface Artist {
  id: string;
  name: string;
  avatar?: string;
  /** Popularidad 0-100 de Tidal */
  popularity?: number;
}

/** Playlist pública del catálogo (Tidal vía instancia) */
export interface PlaylistSummary {
  id: string;
  title: string;
  subtitle?: string;
  artwork?: string;
}

/** Playlist local del usuario (creada por él) */
export interface Playlist {
  id: string;
  name: string;
  createdAt: number;
  tracks: Track[];
}

export interface AlbumDetail {
  album: Album;
  tracks: Track[];
  copyright?: string;
}

export interface ArtistDetail {
  name: string;
  avatar?: string;
  description?: string;
  popularity?: number;
  songs: Track[];
  albums: Album[];
}

export interface PlaylistDetail {
  playlist: PlaylistSummary;
  description?: string;
  tracks: Track[];
}

export interface HomeFeed {
  songs: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: PlaylistSummary[];
  /** Origen del feed: YouTube Music, oficial (tracks) o respaldo (instancias). */
  source?: "ytm" | "tracks" | "fallback";
}

export type RepeatMode = "off" | "all" | "one";
