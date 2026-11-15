import { NextRequest, NextResponse } from "next/server";
import { searchAll } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2) {
    return NextResponse.json({
      tracks: [],
      albums: [],
      artists: [],
      playlists: [],
    });
  }
  try {
    const data = await searchAll(q);
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      { error: "No se pudo completar la búsqueda" },
      { status: 502 }
    );
  }
}
