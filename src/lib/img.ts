"use client";

/**
 * Utilidades de imagen.
 */

/** Ruta de miniatura de VÍDEO de YouTube (hqdefault, hq720…), directa
 *  (i.ytimg.com) o envuelta en el proxy de Piped: 16:9/4:3 con relleno
 *  de color a los lados. Las `studio_square_thumbnail` de playlists son
 *  cuadradas de origen y NO cuentan. */
const VIDEO_THUMB_PATH_RE =
  /\/vi\/[a-zA-Z0-9_-]{11}\/(default|mqdefault|hqdefault|sddefault|hq720|maxresdefault)(\.jpg)?(\?|$)/i;

/** ¿Es una miniatura de vídeo (con relleno) usada como portada? */
export function isVideoThumbUrl(url: string | null | undefined): boolean {
  return !!url && VIDEO_THUMB_PATH_RE.test(url);
}

/** Reconstruye la URL real escondida en un proxy de imágenes de Piped
 *  (formato: /ruta-codificada?host=real.host). Si no aplica (o falla)
 *  devuelve la URL tal cual. Copia fiel del unpipeImageUrl del servidor
 *  (api/img/route.ts) para uso en el cliente. */
function unpipePipedUrl(url: string): string {
  try {
    const u = new URL(url);
    if (!/(^|\.)piped\./i.test(u.hostname)) return url;
    let host = u.searchParams.get("host");
    let path: string | undefined;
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
    if (!host || !path) return url;
    return `${u.protocol}//${host}${path.startsWith("/") ? path : `/${path}`}`;
  } catch {
    return url;
  }
}

/** URL DIRECTA del CDN (Piped desenredado). El navegador carga del CDN
 *  sin intermediarios: la vía más rápida para listas con muchas
 *  portadas. Para el respaldo mismo-origen sigue existiendo proxiedImg. */
export function directImg(url: string | null | undefined): string {
  if (!url) return "";
  return unpipePipedUrl(url);
}

/**
 * Devuelve una URL de imagen servida desde nuestro propio origen
 * (vía /api/img). Hoy no hay canvas WebGL que exija mismo-origen, pero
 * el proxy sigue siendo útil como RESPALDO (nuestro servidor descarga
 * del CDN directo) y para el recorte cuadrado de las miniaturas de
 * vídeo (sq=1).
 *
 * Las URLs de Piped se desenredan ANTES: el servidor baja directo del
 * CDN (~200ms) en vez de pasar por el proxy público de Piped (~1.8s).
 * Las rutas relativas, data: y blob: no necesitan proxy.
 */
export function proxiedImg(url: string | null | undefined): string {
  if (!url) return "";
  if (
    url.startsWith("/") ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  ) {
    return url;
  }
  if (typeof window !== "undefined") {
    try {
      const u = new URL(url, window.location.origin);
      if (u.origin === window.location.origin) return url;
    } catch {
      return url;
    }
  }
  const direct = unpipePipedUrl(url);
  /* Las miniaturas de vídeo piden el recorte cuadrado al proxy: así
     desaparecen las bandas de relleno en TODA la app (filas, cola,
     reproductor). */
  const sq = isVideoThumbUrl(direct) ? "&sq=1" : "";
  return `/api/img?u=${encodeURIComponent(direct)}${sq}`;
}

/**
 * Sube la resolución de una URL de portada para usos GRANDES (fondo de
 * letras, cabeceras, Media Session del SO). Los CDN conocidos exponen la
 * calidad en la propia URL, así que se puede pedir una variante mayor:
 *
 * - googleusercontent/ggpth: `=w60-h60-l90-rj` o `=s176` → `=w{px}-h{px}`
 *   (el servidor reescala a lo que se pida; no da 404). Los flags
 *   (-l90-rj, -p…) se CONSERVAN: solo cambian los números.
 * - Miniaturas de YouTube (i.ytimg.com o proxies de Piped):
 *   `default|mqdefault|hqdefault|sddefault` → `hq720` (existe en casi
 *   todos los vídeos; maxresdefault es el que suele fallar).
 * - Portadas de Tidal (resources.tidal.com): el tamaño va en la ruta; se
 *   pide el estándar inmediatamente superior a `px` (80…1280).
 *
 * `px` (por defecto 1080) permite pedir EXACTAMENTE la resolución del
 * uso: render × devicePixelRatio → cada píxel de la imagen es un píxel
 * físico de la pantalla, sin descargar resolución de más.
 *
 * Si la variante alta falla, el llamador puede caer a la URL original
 * (los <img> que la usan llevan onError de respaldo).
 */
export function hiResImg(url: string | null | undefined, px = 1080): string {
  if (!url) return "";
  let u = url;
  const side = Math.max(60, Math.min(1280, Math.round(px || 1080)));
  // Parámetros de tamaño de Google: =w60-h60-l90-rj o =s176… (pueden ir
  // seguidos de ?host=… si viajan por el proxy de Piped). El servidor de
  // Google reescala a lo que se pida: no da 404. Se conservan los flags.
  if (/(googleusercontent|ggpht)\.com/.test(u)) {
    u = u.replace(/=w\d+-h\d+([a-z0-9-]*)/i, `=w${side}-h${side}$1`);
    u = u.replace(/=s\d+([a-z0-9-]*)/i, `=s${side}$1`);
    return u;
  }
  // Portadas de Tidal: /80x80.jpg … /640x640.jpg → el estándar ≥ px
  if (/resources\.tidal\.com/.test(u)) {
    const std = [80, 160, 320, 640, 1280].find((s) => s >= side) ?? 1280;
    return u.replace(
      /\/(80|160|320|640)x(80|160|320|640)\.jpg/,
      `/${std}x${std}.jpg`
    );
  }
  // Calidades de miniatura de YouTube (directas o vía proxy de Piped).
  // Se pide hq720 (1280×720, la mejor que existe en casi todos los
  // vídeos) y se QUITAN los parámetros firmados (sqp/rs): el proxy
  // recorta luego el relleno y sale un cuadrado limpio y nítido.
  // (La regex antigua no contemplaba la extensión .jpg, así que en
  // la práctica estas miniaturas NUNCA se subían de resolución.)
  u = u.replace(
    /\/(default|mqdefault|hqdefault|sddefault|maxresdefault)(_webp)?\.(jpg|webp)(\?.*)?$/i,
    "/hq720.jpg"
  );
  return u;
}

/**
 * Lista de portadas para la Media Session (centro de control del
 * celular, notificación del SO, reloj…).
 *
 * Pide la variante de MAYOR resolución disponible y declara varios
 * tamaños para que el sistema elija el apropiado (512 px para la
 * notificación compacta, 1024 px para el centro de control a pantalla
 * completa). No se declara `type` porque algunos CDN sirven webp y un
 * tipo mal declarado haría que el SO descartara la imagen.
 */
export function mediaSessionArtwork(url: string | null | undefined): MediaImage[] {
  if (!url) return [];
  /* Vía proxy same-origin: sirve el recorte cuadrado de las miniaturas
     de vídeo (el centro de control del SO no recorta nada y mostraba
     las bandas de relleno tal cual). */
  const abs = (u: string) => {
    const proxied = proxiedImg(u);
    try {
      return new URL(proxied, window.location.origin).href;
    } catch {
      return proxied;
    }
  };
  const hi = abs(hiResImg(url));
  const base = abs(url);
  const out: MediaImage[] = [{ src: hi, sizes: "1024x1024" }];
  if (hi !== base) out.push({ src: base, sizes: "512x512" });
  out.push({ src: base, sizes: "256x256" });
  return out;
}
