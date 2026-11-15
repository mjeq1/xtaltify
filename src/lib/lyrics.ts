"use client";

/**
 * Letras sincronizadas para la vista a pantalla completa.
 *
 * El servidor expone /api/lyrics (proxy a LRCLIB con caché) y aquí se
 * parsea el formato LRC: líneas con [mm:ss.xx] y, en la variante
 * "enhanced", palabras con <mm:ss.xx>.
 */

import type { Track } from "@/lib/types";

export interface LyricWord {
  time: number;
  text: string;
}

export interface LyricLine {
  time: number;
  text: string;
  /** Palabras con marca temporal (solo en LRC mejorado) */
  words?: LyricWord[];
}

export interface LyricsData {
  synced: LyricLine[];
  plain: string[];
  source: { track: string; artist: string; album: string | null } | null;
}

const EMPTY: LyricsData = { synced: [], plain: [], source: null };

/* ───────────────────────── Parseo LRC ───────────────────────── */

const LINE_TAG_RE = /(\[[^\]]*\])+/;
const TIME_TAG_RE = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

function parseTimestampTag(m: RegExpExecArray): number | null {
  const mins = Number(m[1]);
  const secs = Number(m[2]);
  const fracRaw = m[3] ?? "";
  const frac = fracRaw ? Number(`0.${fracRaw}`) : 0;
  if (Number.isNaN(mins) || Number.isNaN(secs)) return null;
  return mins * 60 + secs + frac;
}

/** Extrae palabras <mm:ss.xx> del texto de una línea (LRC mejorado). */
function parseEnhancedWords(text: string): { words: LyricWord[] | undefined; clean: string } {
  if (!text.includes("<")) return { words: undefined, clean: text };
  const wordTagRe = /<(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
  const words: LyricWord[] = [];
  let clean = "";
  let m: RegExpExecArray | null;
  while ((m = wordTagRe.exec(text)) !== null) {
    const fracRaw = m[3] ?? "";
    const frac = fracRaw ? Number(`0.${fracRaw}`) : 0;
    const time = Number(m[1]) * 60 + Number(m[2]) + frac;
    const word = m[4] ?? "";
    if (word) words.push({ time, text: word });
    clean += word;
  }
  return { words: words.length > 0 ? words : undefined, clean: clean.trim() };
}

export function parseSyncedLyrics(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const rawLine of lrc.split(/\r?\n/)) {
    TIME_TAG_RE.lastIndex = 0;
    const times: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = TIME_TAG_RE.exec(rawLine)) !== null) {
      const t = parseTimestampTag(m);
      if (t !== null) times.push(t);
    }
    if (times.length === 0) continue;
    const text = rawLine.replace(new RegExp(LINE_TAG_RE.source, "g"), "").trim();
    const { words, clean } = parseEnhancedWords(text);
    for (const time of times) {
      out.push({ time, text: clean || text, words: words ?? undefined });
    }
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/* ───────────────────────── Petición ───────────────────────── */

const requestCache = new Map<string, LyricsData | null>();

export async function fetchLyrics(track: Track): Promise<LyricsData | null> {
  const key = `${track.artist}¦${track.title}`;
  if (requestCache.has(key)) return requestCache.get(key) ?? null;
  if (!track.artist || !track.title) return null;

  const params = new URLSearchParams({
    artist: track.artist,
    title: track.title,
  });
  if (track.album) params.set("album", track.album);
  if (track.durationMs > 0) params.set("duration", String(Math.round(track.durationMs / 1000)));

  try {
    const res = await fetch(`/api/lyrics?${params.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      requestCache.set(key, null);
      return null;
    }
    const data = (await res.json()) as {
      found?: boolean;
      synced?: string | null;
      plain?: string | null;
      trackName?: string;
      artistName?: string;
      albumName?: string | null;
    };

    if (!data.found) {
      requestCache.set(key, null);
      return null;
    }

    const result: LyricsData = {
      synced: data.synced ? parseSyncedLyrics(data.synced) : [],
      plain: data.plain
        ? data.plain
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
        : [],
      source: {
        track: data.trackName ?? track.title,
        artist: data.artistName ?? track.artist,
        album: data.albumName ?? null,
      },
    };
    if (result.synced.length === 0 && result.plain.length === 0) {
      requestCache.set(key, null);
      return null;
    }
    requestCache.set(key, result);
    return result;
  } catch {
    return null;
  }
}

/* ───────────────────────── Utilidades ───────────────────────── */

/** Índice de la línea activa en el segundo `t` (-1 si aún no empieza). */
export function activeLineIndex(lines: LyricLine[], t: number): number {
  if (lines.length === 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** Progreso (0-1) de la palabra activa dentro de su línea. */
export function wordProgress(line: LyricLine, t: number, nextTime: number): number {
  if (!line.words || line.words.length === 0) return 0;
  const last = line.words[line.words.length - 1];
  const end = Math.max(nextTime, last.time + 0.8);
  const span = end - line.time;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (t - line.time) / span));
}

export const EMPTY_LYRICS = EMPTY;
