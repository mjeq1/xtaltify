import { NextRequest, NextResponse } from "next/server";
import {
  getAlbumDetail,
  getArtistDetail,
  searchAlbumsByQuery,
  searchAll,
} from "@/lib/ytm";
import type { Album } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
      /* Emparejamiento exacto de título con artista compatible: el
         artista del resultado debe contener al buscado (o faltar). */
      const matchAlbum = (albums: Album[]): Album | undefined =>
        albums.find(
          (a) =>
            a.title.toLowerCase() === wantName &&
            artist &&
            a.artist &&
            a.artist.toLowerCase().includes(wantArtist)
        ) ??
        albums.find(
          (a) =>
            a.title.toLowerCase() === wantName &&
            (!artist ||
              !a.artist ||
              a.artist.toLowerCase().includes(wantArtist))
        );
      for (const q of variants) {
        /* Primero el filtro de álbumes de YTM: el álbum buscado es el
           resultado principal y trae singles/EPs ("Una Velita") que
           ni la discografía del artista ni los chips de las canciones
           incluyen. */
        try {
          const direct = matchAlbum(await searchAlbumsByQuery(q));
          if (direct?.id) {
            mpreId = direct.id;
            break;
          }
        } catch {
          /* filtro de álbumes no disponible: seguimos con searchAll */
        }
        const results = await searchAll(q);
        const found = matchAlbum(results.albums);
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
