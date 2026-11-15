"use client";

import { useCallback, useState } from "react";
import { Play, Radio, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/hooks/use-audio-engine";
import { useAppStore } from "@/lib/store";
import { getAlbum, getArtist, loadRadio } from "@/lib/hifi/client";
import type { ArtistDetail, Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { AlbumCard, SectionHeader, ScrollRow } from "@/components/mono/cards";
import { TrackList } from "@/components/mono/track-list";
import { HiResImg } from "@/components/mono/hires-img";

export function ArtistView({
  id,
  name,
  nav,
}: {
  id?: string;
  name: string;
  nav: Nav;
}) {
  const loader = useCallback(
    async (signal?: AbortSignal): Promise<ArtistDetail> => {
      if (id) {
        const detail = await getArtist(id, signal);
        // Sin top tracks: usa el primer álbum como respaldo
        if (detail.songs.length === 0 && detail.albums.length > 0) {
          try {
            const first = await getAlbum(detail.albums[0].id, signal);
            detail.songs = first.tracks;
          } catch {
            /* mantiene vacío */
          }
        }
        return detail;
      }
      // Sin id: la búsqueda no está disponible de forma fiable → mensaje
      throw new Error(
        "Este artista no tiene ID de catálogo. Búscalo para ver su perfil."
      );
    },
    [id]
  );
  const { data, loading, error, refetch } = useAsync<ArtistDetail>(
    id ? loader : null,
    [id]
  );
  const playTracks = useAppStore((s) => s.playTracks);
  const toggleShuffle = useAppStore((s) => s.toggleShuffle);
  const [showAll, setShowAll] = useState(false);
  const [radioLoading, setRadioLoading] = useState(false);

  if (loading) {
    return (
      <div className="px-5 pt-5 pb-12 sm:px-8">
        <Skeleton className="mb-6 h-56 w-full rounded-xl bg-white/5" />
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-13 rounded-md bg-white/5" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-4 text-sm text-zinc-300">
          {error ?? "No encontramos este artista."}
        </p>
        <div className="flex justify-center gap-2">
          <Button
            onClick={refetch}
            className="rounded-full bg-white px-5 text-black hover:bg-zinc-200"
          >
            Reintentar
          </Button>
          <Button
            variant="outline"
            onClick={() => nav({ t: "search" })}
            className="rounded-full border-white/20 bg-transparent text-zinc-200 hover:bg-white/10 hover:text-white"
          >
            Buscar otra cosa
          </Button>
        </div>
      </div>
    );
  }

  const { songs, albums } = data;
  const displayName = data.name || name;
  const cover = data.avatar || albums[0]?.artwork || songs[0]?.artwork || "";
  const letter = displayName.charAt(0).toUpperCase();
  const visible = showAll ? songs : songs.slice(0, 5);

  const playAll = () => {
    if (songs.length === 0) return;
    playTracks(songs, 0);
  };
  const shuffleAll = () => {
    /* Canción inicial al azar y luego continúa en orden (la que sigue
       después de esa), sin re-barajar todo desde el inicio. */
    if (songs.length === 0) return;
    if (useAppStore.getState().shuffle) toggleShuffle();
    playTracks(songs, Math.floor(Math.random() * songs.length));
  };

  const startRadio = async () => {
    const seed = songs[0];
    if (!seed) return;
    setRadioLoading(true);
    try {
      const radioTracks = await loadRadio(seed);
      if (radioTracks.length === 0) throw new Error();
      playTracks(radioTracks, 0);
      toast(`Radio de ${displayName} en marcha`, { icon: "📻" });
    } catch {
      toast.error("La radio no está disponible ahora mismo");
    } finally {
      setRadioLoading(false);
    }
  };

  return (
    <div className="px-5 pt-5 pb-12 sm:px-8">
      {/* Banner */}
      <header className="relative mb-6 flex h-56 items-end overflow-hidden rounded-xl sm:h-64">
        {cover ? (
          <HiResImg
            src={cover}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover blur-md brightness-50"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-zinc-800 to-zinc-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
        <div className="relative flex items-end gap-4 p-5 sm:gap-6 sm:p-7">
          {cover ? (
            <HiResImg
              src={cover}
              alt={`Imagen de ${displayName}`}
              className="hidden h-28 w-28 rounded-full object-cover shadow-2xl ring-2 ring-white/20 sm:block"
            />
          ) : (
            <span className="hidden h-28 w-28 items-center justify-center rounded-full bg-zinc-800 text-5xl font-black text-white shadow-2xl ring-2 ring-white/20 sm:flex">
              {letter}
            </span>
          )}
          <div className="min-w-0">
            <p className="mb-1 flex items-center gap-2 text-[11px] font-bold tracking-widest text-zinc-300 uppercase">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-sky-400" />
              Artista verificado
            </p>
            <h1
              className="text-3xl leading-tight font-black tracking-tight text-white sm:text-5xl"
              title={displayName}
            >
              {displayName}
            </h1>
          </div>
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center justify-center gap-3">
        <Button
          onClick={playAll}
          disabled={songs.length === 0}
          aria-label={`Reproducir canciones de ${displayName}`}
          className="h-12 w-12 rounded-full bg-white p-0 text-black shadow-lg shadow-black/40 hover:scale-105 hover:bg-zinc-200"
        >
          <Play size={20} fill="currentColor" className="translate-x-[1px]" />
        </Button>
        <Button
          variant="outline"
          onClick={shuffleAll}
          disabled={songs.length === 0}
          aria-label="Reproducir en aleatorio"
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Shuffle size={16} /> Aleatorio
        </Button>
        <Button
          variant="outline"
          onClick={startRadio}
          disabled={songs.length === 0 || radioLoading}
          aria-label="Iniciar radio del artista"
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Radio size={16} /> {radioLoading ? "Creando…" : "Radio"}
        </Button>
      </div>

          {songs.length > 0 ? (
        <section aria-labelledby="populares" className="mb-8">
          <SectionHeader title="Populares" />
          <TrackList tracks={visible} nav={nav} showIndex />
          {songs.length > 5 ? (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="mt-2 px-2 text-xs font-bold tracking-wide text-zinc-400 uppercase transition hover:text-white"
            >
              {showAll ? "Mostrar menos" : `Ver las ${songs.length}`}
            </button>
          ) : null}
          <p id="populares" className="sr-only">
            Canciones populares de {displayName}
          </p>
        </section>
      ) : (
        <p className="mb-8 text-sm text-zinc-500">
          No encontramos canciones de este artista en el catálogo.
        </p>
      )}

      {albums.length > 0 ? (
        <section aria-label={`Álbumes de ${displayName}`}>
          <SectionHeader title="Álbumes y singles" />
          <ScrollRow>
            {albums.map((a) => (
              <AlbumCard key={a.id} album={a} nav={nav} />
            ))}
          </ScrollRow>
        </section>
      ) : null}

      {data.description ? (
        <p className="mt-6 max-w-2xl text-xs leading-relaxed text-zinc-500">
          {data.description}
        </p>
      ) : null}
    </div>
  );
}
