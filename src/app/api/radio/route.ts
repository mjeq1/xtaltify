import { NextRequest, NextResponse } from "next/server";
import { getRadio } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Radio infinita: canciones relacionadas con una pista. */
export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
    return NextResponse.json({ error: "ID inválido" }, { status: 400 });
  }
  try {
    const tracks = await getRadio(id);
    if (tracks.length === 0) {
      return NextResponse.json({ error: "Radio no disponible" }, { status: 404 });
    }
    return NextResponse.json({ tracks });
  } catch {
    return NextResponse.json({ error: "No se pudo crear la radio" }, { status: 502 });
  }
}
