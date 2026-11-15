import type { Album, Artist, HomeFeed, Track } from "@/lib/types";

const ITUNES_BASE = "https://itunes.apple.com";

/** Escala una portada de iTunes al tamaño indicado (p.ej. 600x600). */
export function hiRes(art?: string | null, size = 600): string {
  if (!art) return "";
  return art.replace(/\/\d+x\d+bb\.(jpg|png)/, `/${size}x${size}bb.jpg`);
}

async function fetchJson<T>(url: string, revalidate = 3600): Promise<T> {
  const res = await fetch(url, {
    headers: { "User-Agent": "MonocromoApp/1.0" },
    next: { revalidate },
  });
  if (!res.ok) throw new Error(`Fetch failed ${res.status}`);
  return (await res.json()) as T;
}

/* ---------- Normalización de resultados de Search API ---------- */

interface ITunesTrack {
  trackId: number;
  trackName: string;
  artistId?: number;
  artistName: string;
  collectionId?: number;
  collectionName?: string;
  artworkUrl100?: string;
  previewUrl?: string;
  trackTimeMillis?: number;
  primaryGenreName?: string;
  trackExplicitness?: string;
  trackNumber?: number;
}

interface ITunesAlbum {
  collectionId: number;
  collectionName: string;
  artistId?: number;
  artistName: string;
  artworkUrl100?: string;
  trackCount?: number;
  releaseDate?: string;
  primaryGenreName?: string;
}

interface ITunesArtist {
  artistId: number;
  artistName: string;
  primaryGenreName?: string;
}

interface SearchResponse {
  resultCount: number;
  results: Array<Record<string, unknown>>;
}

export function normalizeTrack(r: Record<string, unknown>): Track | null {
  const t = r as ITunesTrack;
  if (!t.trackId || !t.trackName || !t.previewUrl) return null;
  return {
    id: String(t.trackId),
    title: t.trackName,
    artist: t.artistName ?? "",
    artistId: t.artistId,
    album: t.collectionName,
    collectionId: t.collectionId,
    artwork: hiRes(t.artworkUrl100),
    preview: t.previewUrl,
    durationMs: t.trackTimeMillis ?? 0,
    genre: t.primaryGenreName,
    explicit: t.trackExplicitness === "explicit",
    trackNumber: t.trackNumber,
  };
}

export function normalizeAlbum(r: Record<string, unknown>): Album | null {
  const a = r as ITunesAlbum;
  if (!a.collectionId || !a.collectionName) return null;
  return {
    id: String(a.collectionId),
    collectionId: a.collectionId,
    title: a.collectionName,
    artist: a.artistName ?? "",
    artistId: a.artistId,
    artwork: hiRes(a.artworkUrl100),
    trackCount: a.trackCount,
    year: a.releaseDate ? String(a.releaseDate).slice(0, 4) : undefined,
    genre: a.primaryGenreName,
  };
}

export function normalizeArtist(r: Record<string, unknown>): Artist | null {
  const a = r as ITunesArtist;
  if (!a.artistId || !a.artistName) return null;
  return {
    id: String(a.artistId),
    artistId: a.artistId,
    name: a.artistName,
    genre: a.primaryGenreName,
  };
}

function dedupeById<T extends { id: string }>(items: Array<T | null>): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    if (!it || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}

/* ---------- Search API ---------- */

export async function searchItunes(opts: {
  term: string;
  entity: "song" | "album" | "musicArtist";
  limit?: number;
  attribute?: string;
}): Promise<Array<Record<string, unknown>>> {
  const params = new URLSearchParams({
    term: opts.term,
    media: "music",
    entity: opts.entity,
    limit: String(opts.limit ?? 24),
    country: "US",
  });
  if (opts.attribute) params.set("attribute", opts.attribute);
  const data = await fetchJson<SearchResponse>(
    `${ITUNES_BASE}/search?${params.toString()}`
  );
  return data.results ?? [];
}

export async function searchTracks(term: string, limit = 30): Promise<Track[]> {
  const raw = await searchItunes({ term, entity: "song", limit });
  return dedupeById(raw.map(normalizeTrack));
}

export async function searchAlbums(term: string, limit = 16): Promise<Album[]> {
  const raw = await searchItunes({ term, entity: "album", limit });
  return dedupeById(raw.map(normalizeAlbum));
}

export async function searchArtists(term: string, limit = 12): Promise<Artist[]> {
  const raw = await searchItunes({ term, entity: "musicArtist", limit });
  return dedupeById(raw.map(normalizeArtist));
}

/* ---------- Lookup: pistas de un álbum ---------- */

export async function lookupAlbum(collectionId: string): Promise<{
  album: Album | null;
  tracks: Track[];
}> {
  const url = `${ITUNES_BASE}/lookup?id=${encodeURIComponent(
    collectionId
  )}&entity=song&limit=200`;
  const data = await fetchJson<SearchResponse>(url);
  const results = data.results ?? [];
  let album: Album | null = null;
  const tracks: Track[] = [];
  for (const r of results) {
    const kind = r["wrapperType"];
    if (kind === "collection" && !album) {
      album = normalizeAlbum(r);
    } else if (kind === "track") {
      const t = normalizeTrack(r);
      if (t) tracks.push(t);
    }
  }
  return { album, tracks };
}

/* ---------- RSS: charts de iTunes ---------- */

interface RSSLabel {
  label?: string;
}

interface RSSEntry {
  "im:name"?: RSSLabel;
  "im:artist"?: RSSLabel | string;
  "im:collection"?: { "im:title"?: RSSLabel };
  "im:image"?: Array<{ label?: string }>;
  "im:releaseDate"?: RSSLabel;
  "im:itemCount"?: RSSLabel;
  "im:duration"?: string;
  category?: { attributes?: { label?: string } };
  id?: { attributes?: Record<string, string> };
  link?: Array<{
    attributes?: {
      rel?: string;
      href?: string;
      type?: string;
      "im:duration"?: string;
    };
  }>;
}

interface RSSFeed {
  feed?: { entry?: RSSEntry[] | RSSEntry };
}

function rssEntries(json: unknown): RSSEntry[] {
  const feed = (json as RSSFeed)?.feed;
  if (!feed?.entry) return [];
  return Array.isArray(feed.entry) ? feed.entry : [feed.entry];
}

function biggestImage(entry: RSSEntry): string {
  const imgs = entry["im:image"] ?? [];
  let best = "";
  let bestPx = 0;
  for (const img of imgs) {
    const url = img?.label ?? "";
    const m = url.match(/\/(\d+)x(\d+)bb\./);
    const px = m ? Number(m[1]) : 0;
    if (px >= bestPx) {
      bestPx = px;
      best = url;
    }
  }
  return best;
}

function artistLabel(a: RSSEntry["im:artist"]): string {
  if (!a) return "";
  return typeof a === "string" ? a : a.label ?? "";
}

function parseRssTrack(e: RSSEntry): Track | null {
  const id = e.id?.attributes?.["im:id"];
  const title = e["im:name"]?.label;
  const enclosure = (e.link ?? []).find((l) => l.attributes?.rel === "enclosure");
  const preview = enclosure?.attributes?.href;
  if (!id || !title || !preview) return null;
  const durSec = enclosure?.attributes?.["im:duration"];
  return {
    id,
    title,
    artist: artistLabel(e["im:artist"]),
    album: e["im:collection"]?.["im:title"]?.label,
    artwork: hiRes(biggestImage(e)),
    preview,
    durationMs: durSec ? Number(durSec) * 1000 : 0,
    genre: e.category?.attributes?.label,
    explicit: false,
  };
}

function parseRssAlbum(e: RSSEntry): Album | null {
  const id = e.id?.attributes?.["im:id"];
  const title = e["im:name"]?.label;
  if (!id || !title) return null;
  return {
    id,
    collectionId: Number(id),
    title,
    artist: artistLabel(e["im:artist"]),
    artwork: hiRes(biggestImage(e)),
    trackCount: e["im:itemCount"]?.label
      ? Number(e["im:itemCount"].label)
      : undefined,
    year: e["im:releaseDate"]?.label
      ? String(e["im:releaseDate"].label).slice(0, 4)
      : undefined,
  };
}

export async function fetchHomeFeed(): Promise<HomeFeed> {
  const [songsRes, albumsRes] = await Promise.allSettled([
    fetchJson<unknown>(
      "https://itunes.apple.com/us/rss/topsongs/limit=30/json",
      1800
    ),
    fetchJson<unknown>(
      "https://itunes.apple.com/us/rss/topalbums/limit=20/json",
      1800
    ),
  ]);

  const songs =
    songsRes.status === "fulfilled"
      ? dedupeById(rssEntries(songsRes.value).map(parseRssTrack))
      : [];
  const albums =
    albumsRes.status === "fulfilled"
      ? dedupeById(rssEntries(albumsRes.value).map(parseRssAlbum))
      : [];

  const seen = new Set<string>();
  const artists: Artist[] = [];
  for (const s of songs) {
    const key = s.artist.trim().toLowerCase();
    if (!key || seen.has(key) || artists.length >= 12) continue;
    seen.add(key);
    artists.push({ id: `a-${key.replace(/\s+/g, "-")}`, name: s.artist });
  }

  return { songs, albums, artists };
}
