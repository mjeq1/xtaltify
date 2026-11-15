import { NextResponse } from "next/server";
import { getPlaylistDetail } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!id || !/^VL[A-Za-z0-9_-]+$/.test(id)) {
    return NextResponse.json({ error: "ID de playlist inválido" }, { status: 400 });
  }
  try {
    const detail = await getPlaylistDetail(id);
    if (!detail || detail.tracks.length === 0) {
      return NextResponse.json({ error: "Playlist no encontrada" }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch {
    return NextResponse.json(
      { error: "No se pudo cargar la playlist" },
      { status: 502 }
    );
  }
}
