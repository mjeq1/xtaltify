import { NextRequest, NextResponse } from "next/server";
import { getAlbumDetail, getArtistDetail, searchAll } from "@/lib/ytm";

export const dynamic = "force-dynamic";

/**
 * Resuelve un álbum por NOMBRE (+artista) y devuelve su detalle con la
 * carátula cuadrada del álbum en cada pista.
 *
 * Lo usa la app cuando el ID con el que se navegó (OLAK5uy_ de la
 * búsqueda vía Piped) no es resoluble en el servidor: la tarjeta sabía
 * título y artista, así que se busca su gemelo MPREb_ en YouTube Music
 * con emparejamiento exacto de título y de artista.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const name = (searchParams.get("name") ?? "").trim();
  const artist = (searchParams.get("artist") ?? "").trim();
  if (!name) {
    return NextResponse.json({ error: "Falta el nombre." }, { status: 400 });
  }

  try {
    const wantName = name.toLowerCase();
    const wantArtist = artist.toLowerCase();
    let mpreId: string | null = null;

    /* 1) Discografía del artista: sus álbumes siempre traen el ID
          MPREb_ y no sufren la variabilidad de relevancia de la
          búsqueda general. */
    if (artist) {
      const artistDetail = await getArtistDetail(undefined, artist);
      mpreId =
        artistDetail?.albums.find(
          (a) => a.title.toLowerCase() === wantName
        )?.id ?? null;
    }

    /* 2) Búsqueda general: variantes "artista álbum", "artista" y
          "álbum". La de SOLO ARTISTA es la que rescata álbumes
          homónimos o mal rankeados: buscar "Addison" no devuelve el
          álbum "Addison", pero buscar "Addison Rae" sí lo trae el
          primero (la discografía de la artista domina los resultados). */
    if (!mpreId) {
      const variants = [
        [artist, name].filter(Boolean).join(" "),
        ...(artist ? [artist] : []),
        ...(artist ? [name] : []),
      ];
      for (const q of variants) {
        const results = await searchAll(q);
        const found =
          results.albums.find(
            (a) =>
              a.title.toLowerCase() === wantName &&
              artist &&
              a.artist &&
              a.artist.toLowerCase().includes(wantArtist)
          ) ??
          results.albums.find(
            (a) =>
              a.title.toLowerCase() === wantName &&
              (!artist ||
                !a.artist ||
                a.artist.toLowerCase().includes(wantArtist))
          );
        if (found?.id) {
          mpreId = found.id;
          break;
        }
      }
    }

    if (!mpreId) {
      return NextResponse.json({ error: "Álbum no encontrado" }, { status: 404 });
    }

    const detail = await getAlbumDetail(mpreId);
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
