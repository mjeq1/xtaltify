import { NextRequest, NextResponse } from "next/server";
import { squareCrop } from "@/lib/square-crop";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Proxy de imágenes same-origin.
 *
 * Sirve de respaldo cuando el navegador no puede cargar una portada
 * directo del CDN, y recorta en cuadrado (sq=1) las miniaturas de vídeo
 * de YouTube para eliminar las bandas de relleno. Las URLs envueltas en
 * el proxy público de Piped se desenredan siempre: se descarga directo
 * del CDN (rápido y fiable).
 *
 * Solo se aceptan hosts de la lista blanca y respuestas de tipo imagen.
 */

const ALLOWED_HOST_SUFFIXES = [
  "piped.private.coffee",
  "googleusercontent.com",
  "ggpht.com",
  "ytimg.com",
  "mzstatic.com", // carátulas cuadradas hi-res del iTunes Search API
  "chocolatemoo53.com",
  "monochrome.st",
];

const TIMEOUT_MS = 10_000;

/** ¿Ruta de miniatura de vídeo de YouTube? (16:9/4:3 con relleno a los
 *  lados; vale directa o envuelta en el proxy de Piped). */
const VIDEO_THUMB_RE =
  /\/vi\/[a-zA-Z0-9_-]{11}\/(default|mqdefault|hqdefault|sddefault|hq720|maxresdefault)\.jpg/i;

/* Caché LRU de recortes cuadrados ya procesados: las filas de listas
   re-renderizan mucho y el análisis con sharp cuesta ~30-60 ms. */
const SQUARE_CACHE_MAX = 300;
const squareCache = new Map<string, Buffer>();

function cacheSquare(key: string, buf: Buffer) {
  if (squareCache.size >= SQUARE_CACHE_MAX) {
    const oldest = squareCache.keys().next().value;
    if (oldest !== undefined) squareCache.delete(oldest);
  }
  squareCache.set(key, buf);
}

/** ¿El host pertenece a la lista blanca? */
function isAllowedHost(hostname: string): boolean {
  return ALLOWED_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`)
  );
}

/** Reconstruye la URL original escondida en un proxy de imágenes de
 *  Piped caído. Formato: /ruta-codificada?host=real.host (la query va
 *  codificada dentro del path). Devuelve null si no aplica o el host
 *  reconstruido no está en la lista blanca. */
function unpipeImageUrl(u: URL): URL | null {
  if (!/(^|\.)piped\./i.test(u.hostname)) return null;
  let host = u.searchParams.get("host");
  let path: string | undefined;
  try {
    if (host) {
      path = decodeURIComponent(u.pathname);
    } else {
      const dec = decodeURIComponent(u.pathname);
      const m = dec.match(/^(.*?)\?host=([^?&]+)$/);
      if (m) {
        path = m[1];
        host = m[2];
      }
    }
  } catch {
    return null;
  }
  if (!host || !path) return null;
  try {
    const direct = new URL(
      `${u.protocol}//${host}${path.startsWith("/") ? path : `/${path}`}`
    );
    return isAllowedHost(direct.hostname) ? direct : null;
  } catch {
    return null;
  }
}

/** Descarga una imagen validando que la respuesta lo sea.
 *  Nunca lanza: cualquier fallo devuelve null para que el llamador
 *  pueda probar el respaldo. */
async function fetchImage(u: URL, signal: AbortSignal): Promise<Response | null> {
  try {
    const res = await fetch(u.toString(), {
      signal,
      headers: {
        "User-Agent": "Monocromo/1.0 (+image-proxy)",
        Accept: "image/*",
      },
      cache: "no-store",
    });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return null;
    return res;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("u");
  if (!raw) {
    return NextResponse.json({ error: "Falta el parámetro u." }, { status: 400 });
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return NextResponse.json({ error: "URL no válida." }, { status: 400 });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return NextResponse.json({ error: "Protocolo no permitido." }, { status: 400 });
  }
  const hostOk = isAllowedHost(url.hostname);
  if (!hostOk) {
    return NextResponse.json({ error: "Host no permitido." }, { status: 403 });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    /* Modo cuadrado (sq=1): miniaturas de VÍDEO de YouTube recortadas
       en el servidor — se elimina el relleno de color de los lados y
       toda la app muestra portadas limpias (filas, cola, reproductor,
       centro de control). Las URLs envueltas en el proxy de Piped se
       desenredan para descargar del CDN directo (más rápido y fiable)
       y cachear bajo la URL efectiva. El resto pasa sin tocar. */
    const unpiped = unpipeImageUrl(url);
    const effective = unpiped ?? url;
    const wantSquare =
      req.nextUrl.searchParams.get("sq") === "1" &&
      VIDEO_THUMB_RE.test(effective.toString());
    const squareKey = effective.toString();
    if (wantSquare) {
      const cached = squareCache.get(squareKey);
      if (cached) {
        return new NextResponse(new Uint8Array(cached), {
          status: 200,
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }
    }
    /* Descarga: las URLs envueltas en el proxy de Piped se desenredan
       SIEMPRE para bajar directo del CDN (el proxy público de Piped es
       lento ~1.8s y cae con 502 a menudo; el CDN directo tarda ~200ms). */
    let res = unpiped
      ? await fetchImage(unpiped, ctrl.signal)
      : await fetchImage(url, ctrl.signal);
    /* Respaldo: el proxy de imágenes de Piped suele caer (502) aunque su
       API siga viva; la URL directa del CDN de YouTube está embebida. */
    if (!res) {
      const direct = unpiped ?? unpipeImageUrl(url);
      if (direct) res = await fetchImage(direct, ctrl.signal);
    }
    if (!res) {
      return NextResponse.json(
        { error: "El recurso no es una imagen válida." },
        { status: 502 }
      );
    }

    if (wantSquare) {
      const buf = Buffer.from(await res.arrayBuffer());
      const square = await squareCrop(buf);
      const out = square ?? buf;
      if (square) cacheSquare(squareKey, square);
      return new NextResponse(new Uint8Array(out), {
        status: 200,
        headers: {
          "Content-Type": square ? "image/jpeg" : res.headers.get("content-type") ?? "image/jpeg",
          "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    const type = res.headers.get("content-type") ?? "";
    const headers = new Headers({
      "Content-Type": type,
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "Access-Control-Allow-Origin": "*",
    });
    const len = res.headers.get("content-length");
    if (len) headers.set("Content-Length", len);
    return new NextResponse(res.body, { status: 200, headers });
  } catch {
    return NextResponse.json(
      { error: "No se pudo descargar la imagen." },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}
