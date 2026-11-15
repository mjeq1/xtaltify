"use client";

import { useCallback, useState } from "react";
import { Play, Radio, Shuffle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/hooks/use-audio-engine";
import { useAppStore } from "@/lib/store";
import { getAlbum, loadRadio } from "@/lib/hifi/client";
import type { AlbumDetail, Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { TrackList, fmtTime } from "@/components/mono/track-list";
import { HiResImg } from "@/components/mono/hires-img";

export function AlbumView({ id, nav }: { id: string; nav: Nav }) {
  const loader = useCallback(
    (signal?: AbortSignal) => getAlbum(id, signal),
    [id]
  );
  const { data, loading, error, refetch } = useAsync<AlbumDetail>(loader, [id]);
  const playTracks = useAppStore((s) => s.playTracks);
  const toggleShuffle = useAppStore((s) => s.toggleShuffle);
  const [radioLoading, setRadioLoading] = useState(false);

  if (loading) {
    return (
      <div className="px-5 pt-7 pb-12 sm:px-8">
        <div className="mb-6 flex flex-col items-center gap-6 sm:flex-row sm:items-end">
          <Skeleton className="h-44 w-44 rounded-lg bg-white/5 sm:h-52 sm:w-52" />
          <div className="w-full space-y-3">
            <Skeleton className="h-4 w-16 bg-white/5" />
            <Skeleton className="h-10 w-3/4 bg-white/5" />
            <Skeleton className="h-4 w-1/2 bg-white/5" />
          </div>
        </div>
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-13 rounded-md bg-white/5" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data || !data.album) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-4 text-sm text-zinc-300">
          {error ?? "No encontramos este álbum."}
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
            onClick={() => nav({ t: "home" })}
            className="rounded-full border-white/20 bg-transparent text-zinc-200 hover:bg-white/10 hover:text-white"
          >
            Volver al inicio
          </Button>
        </div>
      </div>
    );
  }

  const { album, tracks } = data;
  const totalMs = tracks.reduce((acc, t) => acc + (t.durationMs || 0), 0);
  const totalMin = Math.round(totalMs / 60000);

  const playAll = () => playTracks(tracks, 0);
  const shuffleAll = () => {
    /* Aleatorio = empieza por una canción al azar y sigue EN ORDEN con
       la que viene después (sin re-barajar el álbum desde el inicio).
       Se apaga el modo aleatorio global para garantizarlo. */
    if (tracks.length === 0) return;
    if (useAppStore.getState().shuffle) toggleShuffle();
    playTracks(tracks, Math.floor(Math.random() * tracks.length));
  };

  const startRadio = async () => {
    const seed = tracks[0];
    if (!seed) return;
    setRadioLoading(true);
    try {
      const radioTracks = await loadRadio(seed);
      if (radioTracks.length === 0) throw new Error();
      playTracks(radioTracks, 0);
      toast("Radio en marcha", { icon: "📻" });
    } catch {
      toast.error("La radio no está disponible ahora mismo");
    } finally {
      setRadioLoading(false);
    }
  };

  return (
    <div className="px-5 pt-5 pb-12 sm:px-8">
      {/* Cabecera */}
      <header className="mb-6 flex flex-col items-center gap-5 sm:flex-row sm:items-end sm:gap-6">
        {album.artwork ? (
          <HiResImg
            src={album.artwork}
            alt={`Portada de ${album.title}`}
            className="h-44 w-44 rounded-lg object-cover shadow-2xl shadow-black/50 sm:h-52 sm:w-52"
          />
        ) : null}
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <p className="mb-1 text-[11px] font-bold tracking-widest text-zinc-400 uppercase">
            Álbum
          </p>
          <h1
            className="mb-2 line-clamp-2 text-3xl leading-tight font-black tracking-tight text-white sm:text-4xl lg:text-5xl"
            title={album.title}
          >
            {album.title}
          </h1>
          <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-sm text-zinc-300 sm:justify-start">
            <button
              type="button"
              onClick={() =>
                nav({
                  t: "artist",
                  id: album.artistId || undefined,
                  name: album.artist,
                })
              }
              className="font-semibold text-white hover:underline"
            >
              {album.artist}
            </button>
            <span className="text-zinc-500">·</span>
            {album.kind ? <span>{album.kind}</span> : <span>Álbum</span>}
            {album.year ? (
              <>
                <span className="text-zinc-500">·</span>
                <span>{album.year}</span>
              </>
            ) : null}
            <span className="text-zinc-500">·</span>
            <span>{album.trackCount ?? tracks.length} canciones</span>
            {totalMin > 0 ? (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-400">{totalMin} min</span>
              </>
            ) : null}
          </div>
        </div>
      </header>

      {/* Acciones */}
      <div className="mb-2 flex flex-wrap items-center justify-center gap-3">
        <Button
          onClick={playAll}
          aria-label={`Reproducir ${album.title}`}
          className="h-12 w-12 rounded-full bg-white p-0 text-black shadow-lg shadow-black/40 hover:scale-105 hover:bg-zinc-200"
        >
          <Play size={20} fill="currentColor" className="translate-x-[1px]" />
        </Button>
        <Button
          variant="outline"
          onClick={shuffleAll}
          aria-label="Reproducir en aleatorio"
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Shuffle size={16} /> Aleatorio
        </Button>
        <Button
          variant="outline"
          onClick={startRadio}
          disabled={radioLoading}
          aria-label="Iniciar radio del álbum"
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Radio size={16} /> {radioLoading ? "Creando…" : "Radio"}
        </Button>
      </div>

      {/* Pistas */}
      <TrackList tracks={tracks} nav={nav} showAlbum={false} />
    </div>
  );
}
