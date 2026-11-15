/**
 * Tipos crudos de las dos APIs que componen la fuente YouTube Music:
 *
 *  - Piped (api.piped.private.coffee, vía nuestro servidor) → búsqueda y
 *    canales. Formato NewPipe (items con url/title/uploaderName).
 *  - Invidious (yt.chocolatemoo53.com y demás, desde el navegador del
 *    usuario) → listas de reproducción (álbumes) y streams de audio.
 *
 * Esquema de IDs para distinguirlos en la app:
 *   ytm:{videoId}     pista
 *   ytma:{playlistId} álbum (OLAK5uy_… / MPREb_…)
 *   ytmpl:{playlistId} playlist pública (PL…)
 *   ytmc:{channelId}  artista (UC…)
 */

/* ───────────────────────── Piped ───────────────────────── */

export interface PipedSearchItem {
  /** "/watch?v=VIDEOID" | "/playlist?list=PL…|OLAK5uy_…" | "/channel/UC…" */
  url: string;
  type: "stream" | "playlist" | "channel";
  title?: string;
  name?: string;
  thumbnail?: string;
  uploaderName?: string;
  /** "/channel/UC…" */
  uploaderUrl?: string;
  uploaderAvatar?: string | null;
  duration?: number;
  /** nº de vídeos de una playlist (-1 si desconocido) */
  videos?: number;
  playlistType?: string;
  subscribers?: number;
  verified?: boolean;
}

export interface PipedSearchResponse {
  items?: PipedSearchItem[];
  nextpage?: string | null;
  suggestion?: string | null;
  corrected?: boolean;
}

/** GET /channel/{id} de Piped */
export interface PipedChannelResponse {
  id?: string;
  name?: string;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  description?: string | null;
  subscriberCount?: number;
  verified?: boolean;
}

/** Pista de audio de GET /streams/{id} de Piped (respaldo de audio). */
export interface PipedAudioStream {
  url?: string;
  quality?: string;
  mimeType?: string;
  format?: string;
  bitrate?: number;
  /** Idioma de la pista (null/absente = idioma original; evita doblajes) */
  audioTrackName?: string | null;
}

/** GET /streams/{id} de Piped — vía independiente de Invidious para audio. */
export interface PipedStreamsResponse {
  title?: string;
  duration?: number;
  audioStreams?: PipedAudioStream[];
  error?: string;
}

/* ─────────────────────── Invidious ─────────────────────── */

export interface InvidiousVideoThumbnail {
  quality?: string;
  url?: string;
  width?: number;
  height?: number;
}

export interface InvidiousPlaylistVideo {
  title?: string;
  videoId?: string;
  author?: string;
  authorId?: string;
  lengthSeconds?: number;
  videoThumbnails?: InvidiousVideoThumbnail[];
}

export interface InvidiousPlaylistResponse {
  title?: string;
  playlistThumbnail?: string | null;
  description?: string;
  videoCount?: number;
  videos?: InvidiousPlaylistVideo[];
}

export interface InvidiousFormat {
  itag?: string | number;
  type?: string;
  bitrate?: string | number;
  url?: string;
  clen?: string | number;
  audioQuality?: string;
  audioSampleRate?: string | number;
  container?: string;
  encoding?: string;
}

export interface InvidiousVideoResponse {
  title?: string;
  author?: string;
  authorId?: string;
  lengthSeconds?: number;
  adaptiveFormats?: InvidiousFormat[];
  error?: string;
}

/* ──────────────────────── IDs ──────────────────────── */

export type YtmKind = "track" | "album" | "playlist" | "artist";

export function makeYtmId(kind: YtmKind, raw: string): string {
  switch (kind) {
    case "track":
      return `ytm:${raw}`;
    case "album":
      return `ytma:${raw}`;
    case "playlist":
      return `ytmpl:${raw}`;
    case "artist":
      return `ytmc:${raw}`;
  }
}

export function parseYtmId(
  id: string
): { kind: YtmKind; raw: string } | null {
  const m = /^(ytm|ytma|ytmpl|ytmc):(.+)$/.exec(id);
  if (!m) return null;
  const kind =
    m[1] === "ytm"
      ? "track"
      : m[1] === "ytma"
        ? "album"
        : m[1] === "ytmpl"
          ? "playlist"
          : "artist";
  return { kind, raw: m[2] };
}

/** Extrae el videoId de "/watch?v=XXXX". */
export function videoIdFromPipedUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = /[?&]v=([A-Za-z0-9_-]{6,})/.exec(url);
  return m ? m[1] : null;
}

/** Extrae el id de playlist de "/playlist?list=XXXX". */
export function playlistIdFromPipedUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = /[?&]list=([A-Za-z0-9_-]{6,})/.exec(url);
  return m ? m[1] : null;
}

/** Extrae el id de canal de "/channel/XXXX". */
export function channelIdFromPipedUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = /\/channel\/([A-Za-z0-9_-]{6,})/.exec(url);
  return m ? m[1] : null;
}
