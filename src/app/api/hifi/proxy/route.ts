import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Proxy same-origin para instancias sin CORS.
 * El navegador no puede leer respuestas de instancias que no envíen
 * cabeceras Access-Control-Allow-Origin; este route las recupera
 * del lado del servidor y las devuelve con CORS abierto.
 */

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const BLOCKED_HOSTS = [
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
  "169.254.169.254",
];

const TIMEOUT_MS = 15_000;

export async function GET(req: NextRequest) {
  const target = req.nextUrl.searchParams.get("url");
  if (!target) {
    return NextResponse.json({ error: "Falta ?url=" }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return NextResponse.json({ error: "URL inválida" }, { status: 400 });
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return NextResponse.json({ error: "Protocolo no permitido" }, { status: 400 });
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTS.includes(host) || host.endsWith(".internal")) {
    return NextResponse.json({ error: "Host no permitido" }, { status: 403 });
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(parsed.toString(), {
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "Monocromo/1.0 (+hifi-api-client)",
      },
      cache: "no-store",
    });

    const body = await upstream.text();
    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("content-type") ?? "application/json");
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cache-Control", "no-store");
    return new NextResponse(body, { status: upstream.status, headers });
  } catch (err) {
    const msg =
      (err as Error)?.name === "AbortError"
        ? "Timeout al contactar la instancia"
        : "No se pudo contactar la instancia";
    return NextResponse.json(
      { error: msg },
      { status: 502, headers: { "Access-Control-Allow-Origin": "*" } }
    );
  } finally {
    clearTimeout(timer);
  }
}
