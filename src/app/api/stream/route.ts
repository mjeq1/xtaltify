import { NextRequest } from "next/server";
import { invalidateStream, resolveStreamUrl } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const PASS_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
] as const;

/**
 * Proxy de audio de YouTube Music.
 *
 * El navegador pide /api/stream?id=<videoId> (same-origin, sin CORS y sin
 * anuncios); el servidor resuelve la URL directa con yt-dlp (caché 2 h) y
 * reenvía los bytes, incluyendo las cabeceras Range para poder adelantar.
 */
async function proxy(req: NextRequest, method: "GET" | "HEAD"): Promise<Response> {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!VIDEO_ID_RE.test(id)) {
    return new Response("ID inválido", { status: 400 });
  }

  const range = req.headers.get("range");

  const fetchUpstream = async () => {
    const url = await resolveStreamUrl(id);
    const headers: Record<string, string> = {};
    if (range) headers["Range"] = range;
    return fetch(url, {
      method,
      headers,
      redirect: "follow",
      cache: "no-store",
    });
  };

  let upstream: Response;
  try {
    upstream = await fetchUpstream();
    /* URL caducada o revocada: se re-resuelve una vez */
    if ([403, 404, 410].includes(upstream.status)) {
      invalidateStream(id);
      upstream = await fetchUpstream();
    }
  } catch {
    return new Response("No se pudo resolver el stream", { status: 502 });
  }

  if (upstream.status >= 400) {
    return new Response("El stream no está disponible", {
      status: upstream.status === 403 ? 429 : 502,
    });
  }

  const headers = new Headers();
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (!headers.has("accept-ranges")) headers.set("accept-ranges", "bytes");
  headers.set("Cache-Control", "private, max-age=1800");

  return new Response(method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}

export async function GET(req: NextRequest) {
  return proxy(req, "GET");
}

export async function HEAD(req: NextRequest) {
  return proxy(req, "HEAD");
}
