import { NextResponse } from "next/server";
import { fetchHomeFeed } from "@/lib/ytm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const feed = await fetchHomeFeed();
    return NextResponse.json(feed);
  } catch {
    return NextResponse.json(
      { songs: [], albums: [], artists: [], playlists: [] },
      { status: 200 }
    );
  }
}
