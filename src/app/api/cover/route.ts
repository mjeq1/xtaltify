import { NextRequest, NextResponse } from "next/server";
import { resolveCover } from "@/lib/covers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Portada cuadrada en alta resolución para una pista.
 *
 * El cliente lo consulta cuando la pista actual usa la miniatura de un
 * VÍDEO de YouTube como portada (16:9 con columnas de relleno → bordes
 * de color al recortar en cuadrado). Resuelve la carátula oficial vía
 * iTunes Search API con emparejamiento difuso título+artista; si no hay
 * coincidencia fiable devuelve null y la portada original se mantiene.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const title = searchParams.get("title") ?? "";
  const artist = searchParams.get("artist") ?? "";
  const album = searchParams.get("album") ?? undefined;

  if (!title.trim()) {
    return NextResponse.json({ artwork: null }, { status: 400 });
  }

  const artwork = await resolveCover({ title, artist, album: album || undefined });

  return NextResponse.json(
    { artwork },
    { headers: { "Cache-Control": "private, max-age=86400" } }
  );
}
