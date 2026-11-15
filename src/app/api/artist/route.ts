import { NextRequest, NextResponse } from "next/server";
import { getArtistDetail } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  const name = (req.nextUrl.searchParams.get("name") ?? "").trim();
  if (!id.startsWith("UC") && name.length < 2) {
    return NextResponse.json({ error: "Falta el artista" }, { status: 400 });
  }
  try {
    const detail = await getArtistDetail(
      id.startsWith("UC") ? id : undefined,
      name
    );
    if (!detail) {
      return NextResponse.json({ error: "Artista no encontrado" }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch {
    return NextResponse.json(
      { error: "No se pudo cargar el artista" },
      { status: 502 }
    );
  }
}
