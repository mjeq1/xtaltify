/**
 * Capa de datos de YouTube Music (solo servidor).
 *
 * - Metadatos (búsqueda, álbumes, playlists, artistas, home) vía youtubei.js
 * - Streaming: resolución de URL directa de audio con yt-dlp (cliente VISIONOS,
 *   sin PO token). Las URLs de googlevideo están ligadas a la IP del servidor,
 *   por eso /api/stream las proxya.
 */
import { execFile } from "child_process";
import { Innertube } from "youtubei.js";
import { getPoToken } from "@/lib/po-token";
import type {
  Album,
  AlbumDetail,
  Artist,
  ArtistDetail,
  HomeFeed,
  PlaylistDetail,
  PlaylistSummary,
  Track,
} from "@/lib/types";

/* ------------------------------------------------------------------ */
/* Cliente Innertube (singleton)                                       */
/* ------------------------------------------------------------------ */

let ytPromise: Promise<Innertube> | null = null;

async function getYt(): Promise<Innertube> {
  if (!ytPromise) {
    ytPromise = Innertube.create({
      /* El servidor está en HK; forzamos región US y textos en inglés
         para obtener catálogo internacional y badges consistentes. */
      lang: "en",
      location: "US",
    }).catch((err) => {
      ytPromise = null;
      throw err;
    });
  }
  return ytPromise;
}

/* ------------------------------------------------------------------ */
/* Utilidades de parseo                                                */
/* ------------------------------------------------------------------ */

const YEAR_RE = /\b(19|20)\d{2}\b/;

/** Pide una portada más grande a googleusercontent (w544 ≈ 544px). */
export function upscaleThumb(url?: string | null): string {
  if (!url) return "";
  if (/=w\d+-h\d+/.test(url)) return url.replace(/=w\d+-h\d+.*$/, "=w544-h544-p-l90-rj");
  if (/=s\d+/.test(url)) return url.replace(/=s\d+.*$/, "=s544");
  return url;
}

function textOf(v: unknown): string {
  if (typeof v === "string") return v;
  const t = v as { text?: string } | null;
  return t?.text ?? "";
}

/** Explora los flex_columns crudos buscando runs con endpoint de artista o álbum. */
function extractRuns(item: any): {
  artists: Array<{ name: string; id: string }>;
  album: { name: string; id: string } | null;
} {
  const artists: Array<{ name: string; id: string }> = [];
  let album: { name: string; id: string } | null = null;
  const cols: any[] = item?.flex_columns ?? item?.original_data?.flex_columns ?? [];
  for (const col of cols) {
    const runs: any[] =
      col?.title?.runs ?? col?.music_responsive_row_column?.text?.runs ?? [];
    for (const run of runs) {
      const ep = run?.endpoint ?? {};
      const cfg =
        ep?.payload?.browseEndpointContextSupportedConfigs
          ?.browseEndpointContextMusicConfig;
      const bid: string | undefined = ep?.payload?.browseId;
      const name = textOf(run);
      if (!name || !bid) continue;
      if (cfg?.pageType === "MUSIC_PAGE_TYPE_ARTIST" && bid.startsWith("UC")) {
        if (!artists.some((a) => a.id === bid)) artists.push({ name, id: bid });
      } else if (cfg?.pageType === "MUSIC_PAGE_TYPE_ALBUM" && bid.startsWith("MPRE")) {
        album = { name, id: bid };
      }
    }
  }
  return { artists, album };
}

function pickThumb(item: any): string {
  const url =
    item?.thumbnail?.contents?.at(-1)?.url ??
    item?.thumbnails?.at(-1)?.url ??
    item?.overlay?.contents?.[0]?.contents?.[0]?.thumbnail?.contents?.at(-1)?.url;
  return upscaleThumb(url);
}

function pickPlays(item: any): string | undefined {
  const cols: any[] = item?.flex_columns ?? [];
  for (const col of cols) {
    const t = textOf(col?.title);
    if (/(plays|views)$/i.test(t)) return t;
  }
  return undefined;
}

/** Texto de la primera columna secundaria (badge: Song, Video, Album…). */
function badgeOf(item: any): string {
  const cols: any[] = item?.flex_columns ?? [];
  const runs: any[] = cols?.[1]?.title?.runs ?? [];
  return textOf(runs[0]);
}

/** Badges que indican que el item NO es una pista reproducible. */
const NON_TRACK_BADGES = new Set([
  "Album",
  "Single",
  "EP",
  "Artist",
  "Playlist",
  "Profile",
  "Episode",
  "Podcast",
  "Show",
]);

/** Convierte un MusicResponsiveListItem de canción en Track. */
export function parseTrackItem(item: any): Track | null {
  if (!item) return null;
  const id: string | undefined = item.id;
  if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;
  const itemType: string | undefined = item.item_type;
  if (itemType && itemType !== "song" && itemType !== "video") return null;
  const badge = badgeOf(item);
  if (badge && NON_TRACK_BADGES.has(badge)) return null;

  const title =
    typeof item.title === "string" ? item.title : (textOf(item.title) || "");
  if (!title) return null;

  const { artists: runArtists, album: runAlbum } = extractRuns(item);

  let artistNames: string[] = (item.artists ?? [])
    .map((a: any) => textOf(a?.name) || textOf(a))
    .filter(Boolean);
  if (artistNames.length === 0 && runArtists.length > 0) {
    artistNames = runArtists.map((a) => a.name);
  }
  let artistId: string | undefined =
    item.artists?.[0]?.channel_id ??
    item.artists?.[0]?.id ??
    runArtists[0]?.id;
  if (artistId && !artistId.startsWith("UC")) artistId = undefined;

  if (artistNames.length === 0) {
    const author = textOf(item.author) || textOf(item.author?.name);
    if (author) artistNames = [author];
  }
  if (artistNames.length === 0) {
    /* Último recurso: segunda columna de texto ("Song • Artista") */
    const cols: any[] = item?.flex_columns ?? [];
    const col1 = textOf(cols?.[1]?.title);
    const parts = col1.split(" • ").filter(Boolean);
    const badges = new Set(["Song", "Video", "Single", "Album", "EP", "Playlist"]);
    const named = parts.filter(
      (p) =>
        !badges.has(p) &&
        !/^\d+:\d+$/.test(p) &&
        !/(views|plays|subscribers)$/i.test(p) &&
        !/^\d+([.,]\d+)?[KMB]?$/i.test(p) &&
        !/^(19|20)\d{2}$/.test(p) /* años: "Single • 2024" no trae artista */
    );
    if (named.length > 0) artistNames = [named.join(", ")];
  }

  if (artistNames.length === 0) {
    const cardArtist: string = item.__cardArtist ?? "";
    if (cardArtist) artistNames = [cardArtist];
  }

  const albumName =
    textOf(item.album?.name) || textOf(item.album) || runAlbum?.name || undefined;
  const albumId: string | undefined =
    item.album?.id ?? runAlbum?.id ?? undefined;

  const durSec: number = item.duration?.seconds ?? item.duration_seconds ?? 0;

  return {
    id,
    title,
    artist: artistNames.join(", "),
    artistId,
    album: albumName,
    albumId,
    artwork: pickThumb(item) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    preview: `/api/stream?id=${id}`,
    durationMs: Math.max(0, Math.round(durSec)) * 1000,
    plays: pickPlays(item),
  };
}

function dedupe<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    if (!it || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}

/**
 * Deduplica pistas fusionando campos (artista de las filas + duración de
 * la tarjeta destacada): cada versión trae datos distintos.
 */
function dedupeTracks(tracks: Track[]): Track[] {
  const best = new Map<string, Track>();
  for (const t of tracks) {
    if (!t) continue;
    const cur = best.get(t.id);
    if (!cur) {
      best.set(t.id, t);
      continue;
    }
    best.set(t.id, {
      ...cur,
      artist: cur.artist || t.artist,
      artistId: cur.artistId ?? t.artistId,
      album: cur.album ?? t.album,
      albumId: cur.albumId ?? t.albumId,
      artwork: cur.artwork || t.artwork,
      durationMs: cur.durationMs || t.durationMs,
      plays: cur.plays ?? t.plays,
    });
  }
  return [...best.values()];
}

/** Recoge los items de una respuesta de búsqueda (formato inmersivo mixto). */
export async function searchItems(
  q: string,
  filter: "songs" | "albums" | "artists" | "videos"
): Promise<any[]> {
  const yt = await getYt();
  const res: any = await yt.music.search(q, { filter });
  const out: any[] = [];
  for (const c of res?.contents ?? []) {
    const cn = c?.constructor?.name;
    if (
      cn === "MusicCardShelf" ||
      cn === "ItemSection" ||
      cn === "MusicShelf" ||
      cn === "MusicCarouselShelf"
    ) {
      if (cn === "MusicCardShelf") {
        /*
         * La tarjeta destacada puede ser el ÁLBUM buscado: al buscar un
         * álbum por su nombre, YTM lo pone SOLO aquí (los estantes de
         * abajo listan otros álbumes del artista; el exacto brilla por
         * su ausencia). Se sintetiza un item de álbum para que
         * parseAlbumItem lo encuentre.
         */
        const heroRun = c?.title?.runs?.[0];
        const heroId = heroRun?.endpoint?.payload?.browseId;
        if (typeof heroId === "string" && heroId.startsWith("MPRE")) {
          out.unshift({
            id: heroId,
            title: c?.title,
            subtitle: c?.subtitle,
            thumbnail: c?.thumbnail,
          });
        }
        /*
         * La tarjeta destacada viene sin artista. Si la tarjeta es sobre un
         * artista (título ≠ título de las canciones), se usa como fallback.
         */
        const cardTitle = textOf(c?.title) || textOf(c?.header?.title);
        const songTitles = new Set(
          (c.contents ?? [])
            .filter((i: any) => i?.item_type === "song" || i?.item_type === "video")
            .map((i: any) =>
              typeof i?.title === "string" ? i.title : textOf(i?.title)
            )
        );
        const cardArtist =
          cardTitle && !songTitles.has(cardTitle) ? cardTitle : "";
        for (const item of c.contents ?? []) {
          if (cardArtist) item.__cardArtist = cardArtist;
          out.push(item);
        }
      } else {
        out.push(...(c.contents ?? []));
      }
    }
  }
  return out;
}

/** Convierte un MusicTwoRowItem (carrusel de home/artist) en álbum o playlist. */
function parseTwoRow(item: any): { album?: Album; playlist?: PlaylistSummary } {
  const id: string | undefined =
    item?.id ?? item?.playlist_id ?? item?.browse_id;
  const title = textOf(item?.title) || "";
  const subtitle = textOf(item?.subtitle);
  const artwork = upscaleThumb(item?.thumbnails?.at(-1)?.url);
  if (!id || !title) return {};
  if (id.startsWith("MPRE")) {
    const parts = subtitle.split(" • ").filter(Boolean);
    return {
      album: {
        id,
        title,
        artist: parts.slice(1).find((p) => !YEAR_RE.test(p)) ?? parts[1] ?? "",
        artwork,
        kind: parts[0],
        year: parts.find((p) => YEAR_RE.test(p)),
      },
    };
  }
  if (id.startsWith("VL")) {
    return { playlist: { id, title, subtitle, artwork } };
  }
  return {};
}

/* ------------------------------------------------------------------ */
/* Búsqueda                                                            */
/* ------------------------------------------------------------------ */

export interface SearchResults {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists: PlaylistSummary[];
}

const searchCache = new Map<string, { at: number; data: SearchResults }>();
const SEARCH_TTL = 60_000;

/* Caché TTL para DETALLES (álbum/playlist/artista): la primera resolución
   cuesta 1-3 s (Innertube + búsquedas + discografía); pagarla en cada
   clic es inaceptable. Se guarda la PROMESA (deduplica peticiones
   concurrentes); las que rechazan o devuelven null (no encontrado,
   posiblemente transitorio) se expulsan para reintentar. */
const detailCache = new Map<string, { at: number; v: Promise<unknown> }>();
const DETAIL_TTL = 10 * 60_000;
const DETAIL_MAX = 300;

function cached<T>(key: string, make: () => Promise<T>): Promise<T> {
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < DETAIL_TTL) return hit.v as Promise<T>;
  const p = make().then(
    (v) => {
      if (v === null) detailCache.delete(key);
      return v;
    },
    (err) => {
      detailCache.delete(key);
      throw err;
    }
  );
  detailCache.set(key, { at: Date.now(), v: p });
  /* Desalojo FIFO al superar el tope (las claves se insertan en orden). */
  if (detailCache.size > DETAIL_MAX) {
    const oldest = detailCache.keys().next().value;
    if (oldest !== undefined) detailCache.delete(oldest);
  }
  return p;
}

function parseAlbumItem(item: any): Album | null {
  const id: string | undefined =
    typeof item?.id === "string" && item.id.startsWith("MPRE")
      ? item.id
      : item?.endpoint?.payload?.browseId;
  if (!id?.startsWith("MPRE")) return null;
  const badge = badgeOf(item);
  if (badge && !["Album", "Single", "EP"].includes(badge)) return null;
  const title =
    typeof item.title === "string" ? item.title : textOf(item.title);
  if (!title) return null;
  const parts = textOf(item.subtitle).split(" • ").filter(Boolean);
  const runInfo = extractRuns(item);
  return {
    id,
    title,
    artist:
      runInfo.artists.map((a) => a.name).join(", ") ||
      parts.find((p, i) => i > 0 && !YEAR_RE.test(p)) ||
      "",
    artistId: runInfo.artists[0]?.id,
    artwork: pickThumb(item),
    kind: parts[0] ?? badge,
    year: item.year || parts.find((p) => YEAR_RE.test(p)),
  };
}

function parseArtistItem(item: any): Artist | null {
  const id: string | undefined =
    typeof item?.id === "string" && item.id.startsWith("UC")
      ? item.id
      : item?.endpoint?.payload?.browseId;
  if (!id?.startsWith("UC")) return null;
  const badge = badgeOf(item);
  if (badge && badge !== "Artist") return null;
  const name =
    (typeof item.title === "string" ? item.title : textOf(item.title)) ||
    textOf(item.flex_columns?.[0]?.title);
  if (!name) return null;
  const parts = textOf(item.subtitle).split(" • ").filter(Boolean);
  return {
    id,
    name,
    avatar: pickThumb(item),
    audience: parts.slice(1).join(" · "),
  };
}

function parsePlaylistItem(item: any): PlaylistSummary | null {
  const id: string | undefined =
    typeof item?.id === "string" && item.id.startsWith("VL")
      ? item.id
      : item?.endpoint?.payload?.browseId;
  if (!id?.startsWith("VL")) return null;
  const badge = badgeOf(item);
  if (badge && badge !== "Playlist") return null;
  const title =
    (typeof item.title === "string" ? item.title : textOf(item.title)) ||
    textOf(item.flex_columns?.[0]?.title);
  if (!title) return null;
  const rawSub = textOf(item.subtitle) || textOf(item.flex_columns?.[1]?.title);
  const subtitle = rawSub
    .split(" • ")
    .filter(Boolean)
    .slice(1)
    .join(" · ");
  return { id, title, subtitle, artwork: pickThumb(item) };
}

/**
 * Búsqueda unificada: YTM devuelve resultados mixtos (canciones, vídeos,
 * álbumes, artistas, playlists) sin importar el filtro; se lanzan dos
 * consultas en paralelo (songs + videos) y se clasifica todo.
 */
export async function searchAll(q: string): Promise<SearchResults> {
  const key = q.trim().toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < SEARCH_TTL) return cached.data;

  const settled = await Promise.allSettled([
    searchItems(q, "songs"),
    searchItems(q, "videos"),
  ]);
  const items = settled.flatMap((r) =>
    r.status === "fulfilled" ? r.value : []
  );

  const data: SearchResults = {
    tracks: dedupeTracks(items.map(parseTrackItem).filter(Boolean)).slice(0, 40),
    albums: dedupe(items.map(parseAlbumItem).filter(Boolean)).slice(0, 16),
    artists: dedupe(items.map(parseArtistItem).filter(Boolean)).slice(0, 12),
    playlists: dedupe(items.map(parsePlaylistItem).filter(Boolean)).slice(0, 10),
  };
  searchCache.set(key, { at: Date.now(), data });
  return data;
}

/**
 * Búsqueda con el filtro de álbumes de YTM — de verdad filtrada.
 *
 * OJO: youtubei.js 18 espera `{ type: 'album' }` (singular); el viejo
 * `{ filter: 'albums' }` que usa searchItems se ignora silenciosamente
 * y devuelve la búsqueda mixta sin filtrar. Aquí se pide el filtro
 * real: el álbum buscado es el resultado principal (tarjeta destacada
 * + estante de álbumes, incluidos singles y EPs como "Una Velita")
 * que ni la discografía del artista ni los resultados mixtos traen.
 */
export async function searchAlbumsByQuery(q: string): Promise<Album[]> {
  const yt = await getYt();
  const res: any = await yt.music.search(q, { type: "album" });
  const out: any[] = [];
  for (const c of res?.contents ?? []) {
    const cn = c?.constructor?.name;
    if (cn === "MusicCardShelf") {
      /* Tarjeta destacada: el álbum exacto buscado (synthesis como en
         searchItems para que parseAlbumItem lo encuentre). */
      const heroRun = c?.title?.runs?.[0];
      const heroId = heroRun?.endpoint?.payload?.browseId;
      if (typeof heroId === "string" && heroId.startsWith("MPRE")) {
        out.unshift({
          id: heroId,
          title: c?.title,
          subtitle: c?.subtitle,
          thumbnail: c?.thumbnail,
        });
      }
      const cardTitle = textOf(c?.title) || textOf(c?.header?.title);
      const songTitles = new Set(
        (c.contents ?? [])
          .filter((i: any) => i?.item_type === "song" || i?.item_type === "video")
          .map((i: any) =>
            typeof i?.title === "string" ? i.title : textOf(i?.title)
          )
      );
      const cardArtist =
        cardTitle && !songTitles.has(cardTitle) ? cardTitle : "";
      for (const item of c.contents ?? []) {
        if (cardArtist) item.__cardArtist = cardArtist;
        out.push(item);
      }
    } else if (cn === "MusicShelf" || cn === "MusicCarouselShelf") {
      out.push(...(c.contents ?? []));
    }
  }
  return dedupe(
    out.map(parseAlbumItem).filter((a): a is Album => !!a)
  ).slice(0, 20);
}

/* ------------------------------------------------------------------ */
/* Home                                                                */
/* ------------------------------------------------------------------ */

export async function fetchHomeFeed(): Promise<HomeFeed> {
  const yt = await getYt();

  const [homeRes, exploreRes] = await Promise.allSettled([
    yt.music.getHomeFeed(),
    yt.music.getExplore(),
  ]);
  const sections: any[] = [
    ...((homeRes.status === "fulfilled" ? homeRes.value?.sections : []) ?? []),
    ...((exploreRes.status === "fulfilled" ? exploreRes.value?.sections : []) ?? []),
  ];

  const songs: Track[] = [];
  const albums: Album[] = [];
  const playlists: PlaylistSummary[] = [];

  for (const sec of sections) {
    for (const item of sec?.contents ?? []) {
      const cn = item?.constructor?.name;
      if (cn === "MusicResponsiveListItem") {
        const t = parseTrackItem(item);
        if (t) songs.push(t);
      } else if (cn === "MusicTwoRowItem") {
        const { album, playlist } = parseTwoRow(item);
        if (album) albums.push(album);
        if (playlist) playlists.push(playlist);
      }
    }
  }

  /* Artistas derivados de las canciones (nombre + id) */
  const seenArt = new Set<string>();
  const artists: Artist[] = [];
  for (const s of dedupe(songs)) {
    const key = (s.artistId ?? s.artist).toLowerCase();
    if (!s.artist || seenArt.has(key) || artists.length >= 10) continue;
    seenArt.add(key);
    artists.push({
      id: s.artistId ?? `a-${key.replace(/\s+/g, "-")}`,
      name: s.artist,
    });
  }

  return {
    songs: dedupe(songs).slice(0, 40),
    albums: dedupe(albums).slice(0, 14),
    playlists: dedupe(playlists).slice(0, 12),
    artists,
  };
}

/* ------------------------------------------------------------------ */
/* Álbum / Playlist / Artista / Radio                                  */
/* ------------------------------------------------------------------ */

/** Normaliza un título para comparar (minúsculas, sin diacríticos). */
function flatNorm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/* Caché de traducción OLAK5uy_ → MPREb_. Los ACIERTOS viven para siempre;
   los FALLOS solo FAIL_TTL_MS (un blip de Piped no debe dejar el álbum
   muerto hasta el próximo reinicio del servidor: la instancia responde
   200 de nuevo a los segundos y el usuario reintenta al instante). */
const olakCache = new Map<string, { v: string | null; t: number }>();
/* Un fallo transitorio de Piped no debe "secuestrar" el álbum un minuto
   entero: los reintentos del usuario a los pocos segundos merecen otra
   oportunidad real. */
const OLAK_FAIL_TTL_MS = 5_000;

/**
 * Traduce un ID de álbum OLAK5uy_ a su MPREb_ equivalente.
 *
 * youtubei.js no acepta OLAK5uy_ en getAlbum y las instancias Invidious
 * bloquean IPs de datacenter, pero Piped (que ya usamos para buscar)
 * revela el NOMBRE del álbum para ese ID. Con el nombre (y el artista,
 * deducido del autor de la primera pista) se resuelve el MPREb_:
 *   1) discografía del artista — sus álbumes siempre traen MPREb_ y no
 *      sufren la variabilidad de relevancia de la búsqueda general;
 *   2) searchAll con variantes (artista+álbum, artista, álbum) — la
 *      búsqueda por título solo a veces NO devuelve el álbum exacto
 *      (p. ej. "un verano sin ti" lista otros álbumes de Bad Bunny).
 */
async function olakToMpre(olakId: string): Promise<string | null> {
  const hit = olakCache.get(olakId);
  if (hit && (hit.v !== null || Date.now() - hit.t < OLAK_FAIL_TTL_MS)) {
    return hit.v;
  }
  const p = (async () => {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      const res = await fetch(
        `https://api.piped.private.coffee/playlists/${encodeURIComponent(olakId)}`,
        { signal: ac.signal, next: { revalidate: 86_400 } }
      );
      clearTimeout(timer);
      if (!res.ok) return null;
      const stub = (await res.json()) as {
        name?: string;
        videos?: number;
        relatedStreams?: { author?: string }[];
      };
      const name = (stub.name ?? "").replace(/^Album\s*[-–—]\s*/i, "").trim();
      if (!name) return null;
      /* El playlist de Piped no trae uploader, pero sí el autor de cada
         pista ("Bad Bunny", "Bad Bunny - Topic"). */
      const author = stub.relatedStreams?.find((s) => s.author)?.author;
      const artist = (author ?? "").replace(/\s*-\s*Topic$/i, "").trim();
      const want = flatNorm(name);

      /* 1) Discografía del artista: la vía más fiable. */
      if (artist) {
        try {
          const discog = await getArtistDetail(undefined, artist);
          const byDiscog = discog?.albums.find(
            (a) => flatNorm(a.title) === want
          );
          if (byDiscog?.id) return byDiscog.id;
        } catch {
          /* sin discografía: seguimos con la búsqueda general */
        }
      }

      /* 2) Búsqueda general con variantes: primero el filtro de álbumes
         (trae singles/EPs que la discografía no lista), luego la
         búsqueda general de searchAll como respaldo. */
      const queries = [
        artist ? `${artist} ${name}` : "",
        artist ?? "",
        name,
      ].filter(Boolean);
      for (const q of queries) {
        try {
          const albums = await searchAlbumsByQuery(q);
          const direct = albums.find((a) => flatNorm(a.title) === want);
          if (direct?.id) return direct.id;
        } catch {
          /* filtro de álbumes no disponible: seguimos con searchAll */
        }
        const results = await searchAll(q);
        const match = results.albums.find((a) => flatNorm(a.title) === want);
        if (match?.id) return match.id;
      }
      return null;
    } catch {
      return null;
    }
  })();
  const v = await p;
  olakCache.set(olakId, { v, t: Date.now() });
  return v;
}

export async function getAlbumDetail(browseId: string): Promise<AlbumDetail | null> {
  /* MPREb_… y OLAK5uy_… son los dos formatos de ID de álbum de YTM. */
  if (!/^(MPRE|OLAK5uy_)/.test(browseId)) return null;
  return cached(`album:${browseId}`, () => buildAlbumDetail(browseId));
}

/**
 * Resuelve un OLAK5uy_ a su MPREb_ abriéndolo como playlist de YTM y
 * tomando el chip de álbum de su primera pista. Vía directa y
 * determinista: no depende de Piped (que flaquea intermitentemente y
 * dejaba álbumes muertos hasta 60 s) ni del emparejamiento por nombre
 * (que no encuentra singles/EPs como "Una Velita" porque la
 * discografía de la página de artista solo lista álbumes).
 */
async function olakToMpreByChip(olakId: string): Promise<string | null> {
  try {
    const yt = await getYt();
    const pl: any = await yt.music.getPlaylist(olakId);
    const items: any[] = pl?.items ?? [];
    for (const raw of items) {
      const t = parseTrackItem(raw);
      if (t?.albumId?.startsWith("MPRE")) return t.albumId;
    }
    return null;
  } catch {
    return null;
  }
}

async function buildAlbumDetail(
  browseId: string
): Promise<AlbumDetail | null> {
  /* youtubei.js solo acepta MPREb_; los OLAK5uy_ (los que devuelve la
     búsqueda vía Piped) se traducen. */
  if (/^OLAK5uy_/.test(browseId)) {
    /* 1) Vía directa: abrir el OLAK como playlist y leer el chip
         MPREb_ de su primera pista. */
    const byChip = await olakToMpreByChip(browseId);
    if (byChip) {
      browseId = byChip;
    } else {
      /* 2) Respaldo: Piped revela el nombre del álbum y con él se
           busca su equivalente MPREb_ en YTM. */
      const mpre = await olakToMpre(browseId);
      if (!mpre) return null;
      browseId = mpre;
    }
  }
  const yt = await getYt();
  const album: any = await yt.music.getAlbum(browseId);
  const h = album?.header ?? {};
  const title = textOf(h.title);
  const subtitle = textOf(h.subtitle); // "Album • 2020"
  const second = textOf(h.second_subtitle); // "20 songs • 1 hour, 6 minutes"
  const artwork = upscaleThumb(h.thumbnail?.contents?.at(-1)?.url);

  const rawTracks: Track[] = dedupe(
    (album?.contents ?? [])
      .map(parseTrackItem)
      .filter((t): t is Track => !!t)
  );
  if (!title && rawTracks.length === 0) return null;

  /* Artista CANÓNICO del álbum: el strapline del header trae el nombre
     con su browseId UC… (MUSIC_PAGE_TYPE_ARTIST). Los singles cuyo único
     ítem es el VÍDEO oficial (OMV) no traen artista ni en la fila ni en
     el subtitle ("Single • 2024") — sin esto, album y pista quedaban con
     artist "" y el reproductor mostraba el respaldo "YouTube Music". */
  const strap = extractRuns({
    flex_columns: [{ title: h.strapline_text_one }],
  });
  const strapArtist = strap.artists[0]?.name ?? "";
  const strapArtistId = strap.artists[0]?.id;

  const artist =
    strapArtist ||
    rawTracks[0]?.artist ||
    subtitle
      .split(" • ")
      .slice(1)
      .filter((p) => !/^(19|20)\d{2}$/.test(p))
      .join(" • ") ||
    "";
  const albumMeta: Album = {
    id: browseId,
    title: title || "Álbum",
    artist,
    artistId: strapArtistId ?? rawTracks[0]?.artistId,
    artwork: artwork || rawTracks[0]?.artwork || "",
    kind: subtitle.split(" • ")[0] || "Álbum",
    year: subtitle.match(YEAR_RE)?.[0],
    trackCount:
      Number(second.match(/\d+/)?.[0] ?? 0) || rawTracks.length,
  };

  const tracks: Track[] = rawTracks.map((t, i) => ({
    ...t,
    artist: t.artist || artist,
    /* Pistas de singles/OMV sin artista propio heredan también el
       artistId del strapline: así el nombre del artista del reproductor
       navega a su página en vez de quedarse sin ID de catálogo. */
    artistId: t.artistId ?? strapArtistId,
    album: t.album ?? albumMeta.title,
    albumId: t.albumId ?? browseId,
    /* La carátula del ÁLBUM (cuadrada, de la cabecera) va primero.
       Las filas de pistas de getAlbum no traen miniatura propia y el
       respaldo sintético era la miniatura del VÍDEO (16:9 con columnas
       de relleno horneadas → bordes de color al recortar). */
    artwork: albumMeta.artwork || t.artwork,
    trackNumber: i + 1,
  }));
  /* Sin pistas → null (mismo criterio que playlists: no cachear vacíos). */
  if (tracks.length === 0) return null;

  return { album: albumMeta, tracks };
}

export async function getPlaylistDetail(
  playlistId: string
): Promise<PlaylistDetail | null> {
  if (!playlistId.startsWith("VL")) return null;
  return cached(`pl:${playlistId}`, () => buildPlaylistDetail(playlistId));
}

async function buildPlaylistDetail(
  playlistId: string
): Promise<PlaylistDetail | null> {
  if (!playlistId.startsWith("VL")) return null;
  /* youtubei.js getPlaylist quiere el id PELADO (PL…, RD…); con el
     browseId "VL…" devuelve una playlist vacía. */
  const yt = await getYt();
  const pl: any = await yt.music.getPlaylist(playlistId.slice(2));
  const h = pl?.header ?? {};
  const title = textOf(h.title);
  const subtitle = textOf(h.subtitle); // "Playlist • 2026"
  const description = textOf(h.description);
  let artwork = upscaleThumb(h.thumbnail?.contents?.at(-1)?.url);

  const rawItems: any[] = pl?.items ?? [];
  const tracks = dedupe(rawItems.map(parseTrackItem).filter(Boolean));
  /* Sin pistas parseables → null (y así la caché no retiene un detalle
     vacío que la ruta traduciría a 404 durante 10 minutos). */
  if (tracks.length === 0) return null;
  if (!artwork) artwork = tracks[0]?.artwork ?? "";

  const playlist: PlaylistSummary = {
    id: playlistId,
    title: title || "Playlist",
    subtitle: subtitle,
    artwork,
  };
  return { playlist, description, tracks };
}

export async function getArtistDetail(
  artistId?: string,
  name = ""
): Promise<ArtistDetail | null> {
  return cached(`artist:${artistId ?? name}`, () =>
    buildArtistDetail(artistId, name)
  );
}

async function buildArtistDetail(
  artistId?: string,
  name = ""
): Promise<ArtistDetail | null> {
  const yt = await getYt();
  let id = artistId ?? "";
  if (!id.startsWith("UC")) {
    /* Búsqueda por nombre: el filtro "artists" de youtubei.js está roto
       en esta versión ("No results"), así que se usa searchAll —que
       sí responde con los filtros songs/videos— y se exige coincidencia
       real del nombre. OJO: la tarjeta destacada de YTM a veces se come
       al artista real (p. ej. "Addison Rae" solo lista a Charli XCX),
       así que de respaldo se toma el artistId UC… de sus CANCIONES. */
    const { artists, tracks } = await searchAll(name);
    const want = flatNorm(name);
    const exact = artists.find((a) => flatNorm(a.name) === want);
    const partial = artists.find(
      (a) => want.length > 2 && flatNorm(a.name).includes(want)
    );
    const byTrack =
      tracks.find(
        (t) =>
          t.artistId?.startsWith("UC") && flatNorm(t.artist || "") === want
      ) ??
      tracks.find(
        (t) =>
          t.artistId?.startsWith("UC") &&
          want.length > 2 &&
          flatNorm(t.artist || "").includes(want)
      );
    id = (exact ?? partial)?.id ?? byTrack?.artistId ?? "";
    if (!id) return null;
  }

  const art: any = await yt.music.getArtist(id);
  const h = art?.header ?? {};
  const nameOut = textOf(h.title) || name || "Artista";
  const avatar = upscaleThumb(h.thumbnail?.contents?.at(-1)?.url);
  const description = textOf(h.description);

  const sections: any[] = art?.sections ?? [];
  const topSec = sections.find(
    (s) => textOf(s?.title) === "Top songs" || textOf(s?.title) === "Populares"
  );
  const songs = dedupe(
    (topSec?.contents ?? []).map(parseTrackItem).filter(Boolean)
  );

  const albums: Album[] = [];
  for (const sec of sections) {
    const label = textOf(sec?.title) || textOf(sec?.header?.title);
    if (label !== "Albums" && label !== "Álbumes" && label !== "Singles") continue;
    for (const item of sec?.contents ?? []) {
      const { album } = parseTwoRow(item);
      if (album) albums.push(album);
    }
  }

  return {
    name: nameOut,
    avatar,
    description,
    audience: undefined,
    songs,
    albums: dedupe(albums),
  };
}

/** Radio infinita: cola "A continuación" (up next) de YouTube Music. */
export async function getRadio(videoId: string): Promise<Track[]> {
  const yt = await getYt();
  const up: any = await yt.music.getUpNext(videoId);
  const items: any[] = up?.contents ?? [];
  const tracks: Track[] = [];
  for (const item of items) {
    const id: string | undefined = item?.video_id ?? item?.id;
    if (!id || !/^[a-zA-Z0-9_-]{11}$/.test(id)) continue;
    const title = textOf(item?.title);
    if (!title) continue;
    const artists: string[] = (item?.artists ?? [])
      .map((a: any) => textOf(a?.name) || textOf(a))
      .filter(Boolean);
    const thumb =
      item?.thumbnail?.contents?.at(-1)?.url ??
      item?.thumbnails?.at(-1)?.url;
    tracks.push({
      id,
      title,
      artist:
        artists.join(", ") || textOf(item?.author) || "YouTube Music",
      artistId: item?.artists?.[0]?.id ?? item?.artists?.[0]?.channel_id,
      album: textOf(item?.album?.name) || textOf(item?.album) || undefined,
      albumId: item?.album?.id,
      artwork:
        upscaleThumb(thumb) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      preview: `/api/stream?id=${id}`,
      durationMs: Math.round(item?.duration?.seconds ?? 0) * 1000,
    });
  }
  return dedupe(tracks).slice(0, 50);
}

/* ------------------------------------------------------------------ */
/* Streaming: resolución con yt-dlp + PO tokens                        */
/* ------------------------------------------------------------------ */

const STREAM_TTL = 2 * 60 * 60 * 1000; // las URLs de googlevideo vencen en ~6 h
const streamCache = new Map<string, { url: string; expires: number }>();
const inflight = new Map<string, Promise<string>>();
/* Circuit breaker anti rate-limit de YouTube */
const failCooldowns = new Map<string, number>();
let globalCooldownUntil = 0;
let consecutiveFails = 0;

/** visitor data estable para ligar los tokens GVS. */
let visitorDataCache: { data: string; expires: number } | null = null;
async function getVisitorData(): Promise<string | null> {
  if (visitorDataCache && visitorDataCache.expires > Date.now()) {
    return visitorDataCache.data;
  }
  try {
    const probe = await getYt();
    const vd: string | undefined = (probe.session.context.client as any)
      .visitorData;
    if (vd) {
      visitorDataCache = { data: vd, expires: Date.now() + STREAM_TTL };
      return vd;
    }
  } catch {
    /* ignorar */
  }
  return null;
}

function execYtDlp(args: string[], timeoutMs = 45_000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "yt-dlp",
      args,
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null);
          return;
        }
        const url = stdout
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l.startsWith("http"))
          .pop();
        resolve(url ?? null);
      }
    );
  });
}

const WATCH = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/**
 * Cadena de resolución:
 *  1. yt-dlp (web) con PO tokens ligados (gvs→visitor, player→videoId)
 *  2. yt-dlp normal (visionos y demás clientes por defecto)
 *  3. yt-dlp (mweb) con PO tokens
 */
async function resolveStreamUrlUncached(videoId: string): Promise<string> {
  const base = [
    "-f",
    "bestaudio[ext=m4a]/bestaudio",
    "-g",
    "--no-warnings",
    "--no-playlist",
  ];

  /* 1. web + PO tokens (gvs→visitor data, player→videoId) */
  const visitorData = await getVisitorData();
  const [gvsPot, playerPot] = await Promise.all([
    visitorData ? getPoToken(visitorData) : Promise.resolve(null),
    getPoToken(videoId),
  ]);
  if (gvsPot && playerPot && visitorData) {
    const extArgs = [
      `youtube:player_client=web;player_skip=webpage,js_url,configs;visitor_data=${visitorData}`,
      `po_token=web.gvs+${gvsPot}`,
      `po_token=web.player+${playerPot}`,
    ].join(";");
    const url = await execYtDlp([...base, "--extractor-args", extArgs, WATCH(videoId)]);
    if (url) return url;
  }

  /* 2. yt-dlp sin tokens (funciona en vídeos sin atestación exigida) */
  const plain = await execYtDlp([...base, WATCH(videoId)]);
  if (plain) return plain;

  /* 3. mweb + PO tokens (binding a visitor data) */
  if (gvsPot && visitorData) {
    const extArgs = [
      `youtube:player_client=mweb;player_skip=webpage,js_url,configs;visitor_data=${visitorData}`,
      `po_token=mweb.gvs+${gvsPot}`,
      `po_token=mweb.player+${playerPot ?? gvsPot}`,
    ].join(";");
    const url = await execYtDlp([...base, "--extractor-args", extArgs, WATCH(videoId)]);
    if (url) return url;
  }

  throw new Error("Ninguna estrategia de resolución funcionó");
}

export async function resolveStreamUrl(videoId: string): Promise<string> {
  const hit = streamCache.get(videoId);
  if (hit && hit.expires > Date.now()) return hit.url;

  const existing = inflight.get(videoId);
  if (existing) return existing;

  /* Circuit breaker: si YouTube está bloqueando el servidor, no martillar. */
  const failedAt = failCooldowns.get(videoId);
  if (failedAt && failedAt > Date.now()) {
    throw new Error("Stream en cooldown (servidor limitado por YouTube)");
  }
  if (globalCooldownUntil > Date.now()) {
    throw new Error("Servidor limitado por YouTube, reintenta en unos minutos");
  }

  const p = (async () => {
    try {
      const url = await resolveStreamUrlUncached(videoId);
      streamCache.set(videoId, { url, expires: Date.now() + STREAM_TTL });
      consecutiveFails = 0;
      return url;
    } catch (err) {
      failCooldowns.set(videoId, Date.now() + 90_000);
      consecutiveFails += 1;
      if (consecutiveFails >= 3) {
        /* Tras 3 fallos seguidos, pausa global de 2 min */
        globalCooldownUntil = Date.now() + 120_000;
        consecutiveFails = 0;
      }
      throw err;
    } finally {
      inflight.delete(videoId);
    }
  })();

  inflight.set(videoId, p);
  return p;
}

export function invalidateStream(videoId: string): void {
  streamCache.delete(videoId);
}
