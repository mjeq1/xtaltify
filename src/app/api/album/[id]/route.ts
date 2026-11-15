import { NextResponse } from "next/server";
import { getAlbumDetail } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  /* Los álbumes de YTM llegan como MPREb_… o OLAK5uy_… (la variante
   que devuelve la búsqueda); youtubei.js acepta ambas. */
  if (!id || !/^(MPRE|OLAK5uy_)[A-Za-z0-9_-]+$/.test(id)) {
    return NextResponse.json({ error: "ID de álbum inválido" }, { status: 400 });
  }
  try {
    const detail = await getAlbumDetail(id);
    if (!detail || detail.tracks.length === 0) {
      return NextResponse.json({ error: "Álbum no encontrado" }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch {
    return NextResponse.json(
      { error: "No se pudo cargar el álbum" },
      { status: 502 }
    );
  }
}
