"use client";

import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";
import type { Album, Artist, PlaylistSummary, Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { rememberAlbumHint } from "@/lib/hifi/album-hints";
import { HiResImg } from "@/components/mono/hires-img";

/* ---------- Ecualizador animado ---------- */
export function Equalizer({ active }: { active?: boolean }) {
  return (
    <span className="flex h-4 items-end gap-[2px]" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] rounded-sm bg-white",
            active ? "eq-bar" : "h-[5px] opacity-70"
          )}
          style={
            active
              ? { animationDelay: `${i * 0.18}s`, height: "100%" }
              : undefined
          }
        />
      ))}
    </span>
  );
}

/* ---------- Botón play flotante ---------- */
export function PlayFab({
  onClick,
  className,
  size = 40,
  playing,
}: {
  onClick: (e: React.MouseEvent) => void;
  className?: string;
  size?: number;
  playing?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={playing ? "Pausar" : "Reproducir"}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e);
      }}
      style={{ width: size, height: size }}
      className={cn(
        "flex items-center justify-center rounded-full bg-white text-black shadow-lg shadow-black/40 transition hover:scale-105 active:scale-95",
        className
      )}
    >
      <Play
        size={size * 0.42}
        className={playing ? "" : "translate-x-[1px]"}
        fill="currentColor"
      />
    </button>
  );
}

/* ---------- Encabezado de sección ---------- */
export function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
        {title}
      </h2>
      {action}
    </div>
  );
}

/* ---------- Fila con scroll horizontal ---------- */
export function ScrollRow({ children }: { children: ReactNode }) {
  return (
    <div className="no-scrollbar -mx-1.5 flex snap-x gap-2.5 overflow-x-auto px-1.5 pb-2">
      {children}
    </div>
  );
}

/* ---------- Tarjeta de canción ---------- */
export function SongCard({
  track,
  context,
}: {
  track: Track;
  context?: Track[];
}) {
  const playTracks = useAppStore((s) => s.playTracks);
  const playing = useAppStore((s) => s.playing);
  const current = useAppStore((s) => s.queue[s.index]);
  const isCurrent = current?.id === track.id;

  const play = () => {
    if (isCurrent) {
      useAppStore.getState().togglePlay();
      return;
    }
    /* Reproduce la canción TOCADA: busca su posición real dentro del
       contexto (antes siempre arrancaba la primera de la lista y parecía
       que "no sonaba la que tocabas"). */
    if (context && context.length > 0) {
      const idx = context.findIndex((t) => t.id === track.id);
      playTracks(context, idx >= 0 ? idx : 0);
      return;
    }
    playTracks([track], 0);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          play();
        }
      }}
      className="group w-40 shrink-0 snap-start cursor-pointer rounded-lg p-3 text-left transition outline-none hover:bg-white/10 focus-visible:bg-white/10 sm:w-44"
    >
      <div className="relative mb-3 aspect-square overflow-hidden rounded-md bg-zinc-800 shadow-md shadow-black/30">
        {track.artwork ? (
          <HiResImg
            src={track.artwork}
            px={528}
            alt={`Portada de ${track.title}`}
            className="h-full w-full object-cover"
          />
        ) : null}
        <PlayFab
          playing={isCurrent && playing}
          onClick={play}
          size={40}
          className={cn(
            "absolute right-2 bottom-2 translate-y-2 opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100 focus:opacity-100",
            isCurrent && "translate-y-0 opacity-100"
          )}
        />
      </div>
      <p
        className={cn(
          "truncate text-sm font-semibold",
          isCurrent ? "text-white" : "text-zinc-100"
        )}
        title={track.title}
      >
        {track.title}
      </p>
      <p className="mt-0.5 truncate text-xs text-zinc-400" title={track.artist}>
        {track.artist}
      </p>
    </div>
  );
}

/* ---------- Tarjeta de álbum ---------- */
export function AlbumCard({ album, nav }: { album: Album; nav: Nav }) {
  return (
    <button
      type="button"
      onClick={() => {
        /* La pista (título+artista) permite resolver el álbum en el
           servidor aunque su ID (OLAK5uy_ de Piped) no sirva ahí. */
        rememberAlbumHint(album.id, {
          title: album.title,
          artist: album.artist,
        });
        nav({ t: "album", id: album.id });
      }}
      className="group w-40 shrink-0 snap-start rounded-lg p-3 text-left transition hover:bg-white/10 sm:w-44"
    >
      <div className="relative mb-3 aspect-square overflow-hidden rounded-md bg-zinc-800 shadow-md shadow-black/30">
        {album.artwork ? (
          <HiResImg
            src={album.artwork}
            px={528}
            alt={`Portada de ${album.title}`}
            className="h-full w-full object-cover"
          />
        ) : null}
      </div>
      <p className="truncate text-sm font-semibold text-zinc-100" title={album.title}>
        {album.title}
      </p>
      <p className="mt-0.5 truncate text-xs text-zinc-400" title={album.artist}>
        {album.year ? `${album.year} · ` : ""}
        {album.artist}
      </p>
    </button>
  );
}

/* ---------- Tarjeta de playlist ---------- */
export function PlaylistCard({
  playlist,
  nav,
}: {
  playlist: PlaylistSummary;
  nav: Nav;
}) {
  return (
    <button
      type="button"
      onClick={() => nav({ t: "playlist", id: playlist.id })}
      className="group w-40 shrink-0 snap-start rounded-lg p-3 text-left transition hover:bg-white/10 sm:w-44"
    >
      <div className="relative mb-3 aspect-square overflow-hidden rounded-md bg-zinc-800 shadow-md shadow-black/30">
        {playlist.artwork ? (
          <HiResImg
            src={playlist.artwork}
            px={528}
            alt={`Portada de ${playlist.title}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-700 to-zinc-900">
            <ListMusicIcon />
          </span>
        )}
      </div>
      <p
        className="truncate text-sm font-semibold text-zinc-100"
        title={playlist.title}
      >
        {playlist.title}
      </p>
      <p className="mt-0.5 line-clamp-2 text-xs text-zinc-400" title={playlist.subtitle}>
        {playlist.subtitle || "Playlist del catálogo"}
      </p>
    </button>
  );
}

function ListMusicIcon() {
  return (
    <svg
      width="34"
      height="34"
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

/* ---------- Tarjeta de artista ---------- */
export function ArtistCard({ artist, nav }: { artist: Artist; nav: Nav }) {
  const letter = artist.name.charAt(0).toUpperCase();
  return (
    <button
      type="button"
      onClick={() =>
        nav({ t: "artist", id: artist.id, name: artist.name })
      }
      className="group w-32 shrink-0 snap-start rounded-lg p-3 text-center transition hover:bg-white/10 sm:w-36"
    >
      <div className="mx-auto mb-3 flex aspect-square w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-zinc-700 to-zinc-900 shadow-md shadow-black/30 ring-1 ring-white/10">
        {artist.avatar ? (
          <HiResImg
            src={artist.avatar}
            alt={artist.name}
            px={224}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="text-4xl font-black text-white/90">{letter}</span>
        )}
      </div>
      <p className="truncate text-sm font-semibold text-zinc-100" title={artist.name}>
        {artist.name}
      </p>
      <p
        className="mt-0.5 truncate text-xs text-zinc-400"
        title={
          artist.popularity != null
            ? `Popularidad ${artist.popularity} de 100`
            : undefined
        }
      >
        {artist.popularity != null ? "Artista verificado" : "Artista"}
      </p>
    </button>
  );
}
