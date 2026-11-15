"use client";

/**
 * InnerTube directo desde el NAVEGADOR (nov 2026).
 *
 * Última capa de audio sin terceros: el propio navegador del usuario
 * (IP residencial, de confianza para YouTube) llama al endpoint
 * `player` de InnerTube y recibe URLs de googlevideo firmadas para SU
 * IP — reproducibles al instante, sin depender de Invidious ni Piped.
 *
 * - Clientes ANDROID/IOS: sus formatos llegan SIN cifrar (campo `url`
 *   directo, sin signatureCipher), así que no hace falta descifrar
 *   nada ni cargar el JS del player.
 * - Si YouTube pide atestación o CORS bloquea la llamada, la promesa
 *   rechaza rápido y la capa de arriba continúa con las demás fuentes.
 * - `Content-Type: application/json` dispara preflight CORS; InnerTube
 *   responde `access-control-allow-origin: *` (youtubei.js funciona así
 *   en navegadores desde hace años). Si algún navegador lo bloquea,
 *   simplemente se descarta esta vía.
 */

/* Claves públicas de InnerTube (embarcadas en todas las apps de YouTube). */
const KEYS = {
  ANDROID: "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w",
  IOS: "AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj6yUAc",
} as const;

const PLAYER_URL = (key: string) =>
  `https://www.youtube.com/youtubei/v1/player?key=${key}&prettyPrint=false`;

interface InnertubeFormat {
  itag?: number;
  url?: string;
  signatureCipher?: string;
  mimeType?: string;
  bitrate?: number;
  audioSampleRate?: number;
  contentLength?: string | number;
}

interface InnertubePlayerResponse {
  playabilityStatus?: { status?: string; reason?: string };
  streamingData?: { adaptiveFormats?: InnertubeFormat[] };
}

export interface BrowserStream {
  url: string;
  quality: string;
  client: string;
}

/** itags de audio puro, orden de preferencia (AAC primero: Safari-friendly). */
const AUDIO_ITAGS = [140, 139, 251, 250, 249, 599, 600];

function pickBest(formats: InnertubeFormat[]): InnertubeFormat | null {
  const usable = formats.filter(
    (f) =>
      typeof f.url === "string" &&
      f.url.startsWith("http") &&
      typeof f.mimeType === "string" &&
      f.mimeType.startsWith("audio/") &&
      !f.signatureCipher
  );
  if (usable.length === 0) return null;
  /* AAC (itag 140) es lo más compatible (Safari/iOS no decodifican Opus
     con fiabilidad); Opus como alternativa de mayor bitrate. */
  const canOpus = (() => {
    try {
      if (typeof document === "undefined") return true;
      const a = document.createElement("audio");
      return a.canPlayType('audio/webm; codecs="opus"') !== "";
    } catch {
      return true;
    }
  })();
  const pool = canOpus ? usable : usable.filter((f) => !((f.mimeType ?? "").includes("opus") || (f.mimeType ?? "").includes("webm")));
  const candidates = pool.length > 0 ? pool : usable;
  const byItag = new Map<number, InnertubeFormat>();
  for (const f of candidates) {
    const it = Number(f.itag);
    if (!Number.isNaN(it)) byItag.set(it, f);
  }
  for (const it of AUDIO_ITAGS) {
    const hit = byItag.get(it);
    if (hit?.url) return hit;
  }
  return candidates[0] ?? null;
}

async function tryClient(
  videoId: string,
  client: "ANDROID" | "IOS",
  timeoutMs: number,
  signal?: AbortSignal
): Promise<BrowserStream> {
  const isAndroid = client === "ANDROID";
  const context = isAndroid
    ? {
        clientName: "ANDROID",
        clientVersion: "19.44.38",
        androidSdkVersion: 30,
        hl: "en",
        gl: "US",
      }
    : {
        clientName: "IOS",
        clientVersion: "19.45.4",
        deviceModel: "iPhone16,2",
        hl: "en",
        gl: "US",
      };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onOuterAbort);
  try {
    const res = await fetch(PLAYER_URL(KEYS[client]), {
      method: "POST",
      signal: ctrl.signal,
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: context },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as InnertubePlayerResponse;
    const status = data.playabilityStatus?.status;
    if (status && status !== "OK") {
      throw new Error(status);
    }
    const best = pickBest(data.streamingData?.adaptiveFormats ?? []);
    if (!best?.url) throw new Error("sin audio directo");
    const kbps = Math.round((Number(best.bitrate) || 0) / 1000);
    const isOpus = (best.mimeType ?? "").includes("opus");
    return {
      url: best.url,
      quality: isOpus ? `Opus · ${kbps || 130} kbps` : `AAC · ${kbps || 128} kbps`,
      client,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Resuelve audio directamente con InnerTube desde el navegador.
 * Carrera ANDROID vs IOS: gana el primero que devuelva una URL válida.
 */
export async function browserInnertubeStream(
  videoId: string,
  signal?: AbortSignal
): Promise<BrowserStream> {
  const attempts = [
    tryClient(videoId, "ANDROID", 8_000, signal),
    tryClient(videoId, "IOS", 8_000, signal),
  ] as const;
  const result = await Promise.any(attempts);
  return result;
}
