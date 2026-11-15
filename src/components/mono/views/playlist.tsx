"use client";

import { useCallback } from "react";
import { Play, Radio, Shuffle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useAppStore } from "@/lib/store";
import { getPlaylist, loadRadio } from "@/lib/hifi/client";
import type { PlaylistDetail, Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { useAsync } from "@/hooks/use-audio-engine";
import { PlayFab } from "@/components/mono/cards";
import { HiResImg } from "@/components/mono/hires-img";
import { TrackList } from "@/components/mono/track-list";

/* ---------- Playlist del catálogo (vía instancia hifi-api) ---------- */
function CatalogPlaylistView({ id, nav }: { id: string; nav: Nav }) {
  const loader = useCallback(
    (signal?: AbortSignal) => getPlaylist(id, signal),
    [id]
  );
  const { data, loading, error, refetch } = useAsync<PlaylistDetail>(loader, [
    id,
  ]);
  const playTracks = useAppStore((s) => s.playTracks);
  const toggleShuffle = useAppStore((s) => s.toggleShuffle);

  if (loading) {
    return (
      <div className="px-5 pt-5 pb-12 sm:px-8">
        <div className="mb-6 flex flex-col items-center gap-5 sm:flex-row sm:items-end sm:gap-6">
          <Skeleton className="h-40 w-40 rounded-lg bg-white/5 sm:h-48 sm:w-48" />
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

  if (error || !data) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-4 text-sm text-zinc-300">
          {error ?? "No pudimos cargar esta playlist."}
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

  const { playlist, tracks } = data;
  const totalMin = Math.round(
    tracks.reduce((acc, t) => acc + (t.durationMs || 0), 0) / 60000
  );

  const startRadio = async () => {
    const seed = tracks[0];
    if (!seed) return;
    try {
      const radioTracks = await loadRadio(seed);
      if (radioTracks.length === 0) throw new Error();
      playTracks(radioTracks, 0);
      toast("Radio en marcha", { icon: "📻" });
    } catch {
      toast.error("La radio no está disponible ahora mismo");
    }
  };

  return (
    <div className="px-5 pt-5 pb-12 sm:px-8">
      <header className="mb-6 flex flex-col items-center gap-5 sm:flex-row sm:items-end sm:gap-6">
        <div className="flex h-40 w-40 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-zinc-700 to-zinc-900 shadow-2xl shadow-black/50 sm:h-48 sm:w-48">
          {playlist.artwork ? (
            <HiResImg
              src={playlist.artwork}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <ListMusicPlaceholder />
          )}
        </div>
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <p className="mb-1 text-[11px] font-bold tracking-widest text-zinc-400 uppercase">
            Playlist · Catálogo
          </p>
          <h1
            className="mb-2 line-clamp-2 text-3xl leading-tight font-black tracking-tight text-white sm:text-4xl lg:text-5xl"
            title={playlist.title}
          >
            {playlist.title}
          </h1>
          <p className="text-sm text-zinc-400">
            {tracks.length} canciones
            {totalMin > 0 ? ` · ${totalMin} min` : ""}
            {playlist.subtitle ? ` · ${playlist.subtitle}` : ""}
          </p>
        </div>
      </header>

      <div className="mb-2 flex flex-wrap items-center justify-center gap-3">
        <PlayFab
          size={48}
          onClick={() => {
            if (tracks.length > 0) playTracks(tracks, 0);
          }}
          className="shadow-lg shadow-black/40"
        />
        <Button
          variant="outline"
          aria-label="Reproducir en aleatorio"
          onClick={() => {
            /* Pista inicial al azar + continuación en orden */
            if (tracks.length === 0) return;
            if (useAppStore.getState().shuffle) toggleShuffle();
            playTracks(tracks, Math.floor(Math.random() * tracks.length));
          }}
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Shuffle size={16} /> Aleatorio
        </Button>
        <Button
          variant="outline"
          onClick={startRadio}
          aria-label="Iniciar radio"
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Radio size={16} /> Radio
        </Button>
      </div>

      <TrackList tracks={tracks} nav={nav} showIndex showAlbum />
    </div>
  );
}

/* ---------- Playlist local del usuario ---------- */
export function PlaylistView({ id, nav }: { id: string; nav: Nav }) {
  /* Las playlists del catálogo (Tidal vía instancia) llevan prefijo
     "VL…" o "pl-…"; las de YouTube Music llegan como "ytmpl:…" (las de
     la búsqueda vía Piped traen el id pelado "PL…" sin VL). Las locales
     son UUID de crypto.randomUUID. */
  const isCatalog =
    id.startsWith("VL") ||
    id.startsWith("pl-") ||
    id.startsWith("ytmpl:");

  /* Hooks siempre en el mismo orden */
  const playlist = useAppStore((s) => s.playlists.find((p) => p.id === id));
  const deletePlaylist = useAppStore((s) => s.deletePlaylist);
  const removeFromPlaylist = useAppStore((s) => s.removeFromPlaylist);
  const playTracks = useAppStore((s) => s.playTracks);
  const toggleShuffle = useAppStore((s) => s.toggleShuffle);

  if (isCatalog) return <CatalogPlaylistView id={id} nav={nav} />;

  if (!playlist) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="mb-4 text-sm text-zinc-300">
          Esta playlist ya no existe.
        </p>
        <Button
          onClick={() => nav({ t: "library", tab: "playlists" })}
          className="rounded-full bg-white px-5 text-black hover:bg-zinc-200"
        >
          Ver mis playlists
        </Button>
      </div>
    );
  }

  const art = playlist.tracks[0]?.artwork;
  const totalMin = Math.round(
    playlist.tracks.reduce((acc, t) => acc + (t.durationMs || 0), 0) / 60000
  );

  return (
    <div className="px-5 pt-5 pb-12 sm:px-8">
      <header className="mb-6 flex flex-col items-center gap-5 sm:flex-row sm:items-end sm:gap-6">
        <div className="flex h-40 w-40 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br from-zinc-700 to-zinc-900 shadow-2xl shadow-black/50 sm:h-48 sm:w-48">
          {art ? (
            <HiResImg
              src={art}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <ListMusicPlaceholder />
          )}
        </div>
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <p className="mb-1 text-[11px] font-bold tracking-widest text-zinc-400 uppercase">
            Playlist
          </p>
          <h1
            className="mb-2 line-clamp-2 text-3xl leading-tight font-black tracking-tight text-white sm:text-4xl lg:text-5xl"
            title={playlist.name}
          >
            {playlist.name}
          </h1>
          <p className="text-sm text-zinc-400">
            {playlist.tracks.length} canciones
            {totalMin > 0 ? ` · ${totalMin} min` : ""} · creada por ti 🤍
          </p>
        </div>
      </header>

      <div className="mb-2 flex flex-wrap items-center justify-center gap-3">
        <PlayFab
          size={48}
          onClick={() => {
            if (playlist.tracks.length > 0) playTracks(playlist.tracks, 0);
          }}
          className="shadow-lg shadow-black/40"
        />
        <Button
          variant="outline"
          aria-label="Reproducir en aleatorio"
          onClick={() => {
            /* Pista inicial al azar + continuación en orden */
            if (playlist.tracks.length === 0) return;
            if (useAppStore.getState().shuffle) toggleShuffle();
            playTracks(
              playlist.tracks,
              Math.floor(Math.random() * playlist.tracks.length)
            );
          }}
          className="h-10 gap-2 rounded-full border-white/20 bg-transparent text-sm font-semibold text-zinc-200 hover:bg-white/10 hover:text-white"
        >
          <Shuffle size={16} /> Aleatorio
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Eliminar playlist"
              className="h-10 w-10 rounded-full text-zinc-400 hover:bg-white/10 hover:text-red-400"
            >
              <Trash2 size={18} />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent className="border-white/10 bg-zinc-900 text-zinc-100">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-white">
                ¿Eliminar «{playlist.name}»?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-zinc-400">
                Esta acción no se puede deshacer.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="border-white/10 bg-transparent text-zinc-200 hover:bg-white/10 hover:text-white">
                Cancelar
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  deletePlaylist(id);
                  nav({ t: "library", tab: "playlists" });
                }}
                className="bg-red-600 text-white hover:bg-red-500"
              >
                Eliminar
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      {playlist.tracks.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-lg font-bold text-white">Tu playlist está vacía</p>
          <Button
            onClick={() => nav({ t: "search" })}
            className="mt-5 rounded-full bg-white px-6 text-black hover:bg-zinc-200"
          >
            Buscar canciones
          </Button>
        </div>
      ) : (
        <TrackList
          tracks={playlist.tracks}
          nav={nav}
          showIndex
          onRemove={(i) => removeFromPlaylist(id, playlist.tracks[i].id)}
        />
      )}
    </div>
  );
}

function ListMusicPlaceholder() {
  return (
    <svg
      width="56"
      height="56"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="text-zinc-500"
      aria-hidden
    >
      <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
    </svg>
  );
}
