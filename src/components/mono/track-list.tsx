"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Disc3,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  Mic2,
  MoreHorizontal,
  Play,
  Plus,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";
import type { Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { Equalizer } from "@/components/mono/cards";
import { openCreateDialog } from "@/components/mono/create-playlist";
import { HiResImg } from "@/components/mono/hires-img";

export function fmtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function ExplicitBadge() {
  return (
    <span
      className="mx-1 inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-[2px] bg-zinc-500/80 text-[8px] font-bold text-black"
      title="Contenido explícito"
    >
      E
    </span>
  );
}

export interface TrackListProps {
  tracks: Track[];
  showIndex?: boolean;
  showAlbum?: boolean;
  contextLabel?: string;
  onRemove?: (index: number) => void;
  nav: Nav;
}

export function TrackList({
  tracks,
  showIndex = true,
  showAlbum = false,
  contextLabel,
  onRemove,
  nav,
}: TrackListProps) {
  const playTracks = useAppStore((s) => s.playTracks);
  const current = useAppStore((s) => s.queue[s.index]);
  const playing = useAppStore((s) => s.playing);
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <div role="table" aria-label="Lista de canciones">
      {showAlbum ? (
        <div className="mb-1.5 grid grid-cols-[2rem_1fr_auto] gap-3 border-b border-white/10 px-3 pb-2.5 text-[11px] font-medium tracking-wider text-zinc-400 uppercase md:grid-cols-[2rem_minmax(0,2.5fr)_minmax(0,1.6fr)_auto]">
          <span className="text-center">#</span>
          <span>Título</span>
          <span className="hidden md:block">Álbum</span>
          <span className="pr-1">⏱</span>
        </div>
      ) : null}
      {tracks.map((track, i) => {
        const isCurrent = current?.id === track.id;
        return (
          <div
            key={`${track.id}-${i}`}
            role="row"
            tabIndex={0}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            /* Toda la fila reproduce con UN solo click (antes el click
               solo vivía en la zona central y el resto pedía doble click). */
            onClick={() => playTracks(tracks, i)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                playTracks(tracks, i);
              }
            }}
            className={cn(
              "group grid cursor-pointer grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-3 py-2.5 transition outline-none hover:bg-white/10 focus-visible:bg-white/10 md:grid-cols-[2rem_minmax(0,2.5fr)_minmax(0,1.6fr)_auto]"
            )}
          >
            {/* Índice / play / ecualizador */}
            <div className="flex h-10 w-8 items-center justify-center">
              {isCurrent && playing ? (
                <button
                  type="button"
                  aria-label="Pausar"
                  onClick={(e) => {
                    e.stopPropagation();
                    useAppStore.getState().togglePlay();
                  }}
                >
                  <Equalizer active />
                </button>
              ) : hovered === i ? (
                <button
                  type="button"
                  aria-label={`Reproducir ${track.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    playTracks(tracks, i);
                  }}
                >
                  <Play size={16} className="text-white" fill="currentColor" />
                </button>
              ) : isCurrent ? (
                <Equalizer />
              ) : (
                <span
                  className={cn(
                    "text-sm tabular-nums",
                    isCurrent ? "text-white" : "text-zinc-500"
                  )}
                >
                  {showIndex ? i + 1 : "·"}
                </span>
              )}
            </div>

            {/* Portada + título + artista: el click burbujea a la fila,
                que reproduce con un solo toque (mobile-first). El nombre
                del artista NO navega: toda la fila reproduce.
                La página del artista se abre desde la portada del
                reproductor (fuera de las letras). */}
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {track.artwork ? (
                /* HiResImg: cadena de respaldo (proxy hi-res → proxy →
                   URL cruda). En producción el fetch del Worker a veces
                   falla y un <img> desnudo quedaba roto (el "?" de iOS
                   en TODAS las miniaturas de las listas). */
                <HiResImg
                  src={track.artwork}
                  px={120}
                  alt=""
                  className="h-10 w-10 shrink-0 rounded bg-zinc-800 object-cover"
                />
              ) : null}
              <div className="min-w-0">
                <p
                  className={cn(
                    "truncate text-sm font-medium",
                    isCurrent ? "text-white" : "text-zinc-100"
                  )}
                  title={track.title}
                >
                  {track.title}
                  {track.explicit ? <ExplicitBadge /> : null}
                </p>
                <p
                  className="truncate text-xs text-zinc-400"
                  title={track.artist}
                >
                  {track.artist || track.album || "—"}
                </p>
              </div>
            </div>

            {/* Álbum (md+) */}
            {showAlbum ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (track.albumId) nav({ t: "album", id: track.albumId });
                }}
                className="hidden truncate text-left text-xs text-zinc-400 transition hover:text-white hover:underline md:block"
                title={track.album ?? ""}
              >
                {track.album ?? "—"}
              </button>
            ) : null}

            {/* Acciones */}
            <div className="flex items-center gap-0.5 pr-1">
              <HeartButton track={track} />
              <span className="w-11 text-right text-xs tabular-nums text-zinc-400">
                {track.durationMs ? fmtTime(track.durationMs / 1000) : "–"}
              </span>
              <TrackMenu
                track={track}
                tracks={tracks}
                index={i}
                contextLabel={contextLabel}
                onRemove={onRemove}
                nav={nav}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function HeartButton({ track, className }: { track: Track; className?: string }) {
  const liked = useAppStore((s) => s.likes.some((x) => x.id === track.id));
  const toggleLike = useAppStore((s) => s.toggleLike);
  return (
    <button
      type="button"
      aria-label={liked ? "Quitar de Me gusta" : "Añadir a Me gusta"}
      onClick={(e) => {
        /* La fila entera reproduce al hacer click: el corazón no debe
           arrastrar consigo ese click (se usa dentro de TrackList). */
        e.stopPropagation();
        toggleLike(track);
        toast(
          liked ? "Eliminado de Me gusta" : "Añadido a Me gusta",
          { icon: liked ? "💔" : "🤍" }
        );
      }}
      className={cn(
        "rounded-full p-2 transition hover:bg-white/10",
        liked
          ? "text-white opacity-100"
          : "text-zinc-400 opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100",
        className
      )}
    >
      <Heart size={16} fill={liked ? "currentColor" : "none"} />
    </button>
  );
}

function TrackMenu({
  track,
  tracks,
  index,
  contextLabel,
  onRemove,
  nav,
}: {
  track: Track;
  tracks: Track[];
  index: number;
  contextLabel?: string;
  onRemove?: (i: number) => void;
  nav: Nav;
}) {
  const playlists = useAppStore((s) => s.playlists);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Más opciones"
          /* Sin stopPropagation el click abriría el menú Y reproduciría
             la fila (la fila entera reproduce con un click ahora). */
          onClick={(e) => e.stopPropagation()}
          className="rounded-full p-2 text-zinc-400 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100 focus:opacity-100 max-md:opacity-100"
        >
          <MoreHorizontal size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={4}
        className="w-56 border-white/10 bg-zinc-900 text-zinc-200"
      >
        <DropdownMenuItem
          onClick={() => {
            useAppStore.getState().playNext(track);
            toast("Reproduciendo a continuación", { icon: "⏭" });
          }}
        >
          <ListStart size={15} /> Reproducir a continuación
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            useAppStore.getState().addToQueue(track);
            toast("Añadido a la cola", { icon: "📥" });
          }}
        >
          <ListEnd size={15} /> Añadir a la cola
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="gap-2">
            <ListPlus size={15} /> Añadir a playlist
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-48 border-white/10 bg-zinc-900 text-zinc-200">
            <DropdownMenuItem onClick={() => openCreateDialog(track)}>
              <Plus size={15} /> Nueva playlist…
            </DropdownMenuItem>
            {playlists.length > 0 ? (
              <DropdownMenuSeparator className="bg-white/10" />
            ) : null}
            {playlists.map((p) => (
              <DropdownMenuItem
                key={p.id}
                onClick={() => {
                  useAppStore.getState().addToPlaylist(p.id, track);
                  toast.success(`Añadido a «${p.name}»`);
                }}
              >
                <span className="max-w-[10rem] truncate">{p.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {track.albumId ? (
          (() => {
            const albumId = track.albumId;
            return (
              <DropdownMenuItem onClick={() => nav({ t: "album", id: albumId })}>
                <Disc3 size={15} /> Ir al álbum
              </DropdownMenuItem>
            );
          })()
        ) : null}
        <DropdownMenuItem
          onClick={() =>
            nav({
              t: "artist",
              id: track.artistId || undefined,
              name: track.artist,
            })
          }
        >
          <Mic2 size={15} /> Ir al artista
        </DropdownMenuItem>
        {contextLabel ? (
          <p className="px-2 pt-1 text-[10px] text-zinc-500">{contextLabel}</p>
        ) : null}
        {onRemove ? (
          <>
            <DropdownMenuSeparator className="bg-white/10" />
            <DropdownMenuItem
              className="text-red-400 focus:text-red-300"
              onClick={() => onRemove(index)}
            >
              <X size={15} /> Quitar de esta playlist
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* Lista simple sin acciones, para colas compactas */
export function MiniTrackRow({
  track,
  active,
  onPlay,
  onRemove,
  right,
}: {
  track: Track;
  active?: boolean;
  onPlay: () => void;
  onRemove?: () => void;
  right?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "group flex items-center gap-3 rounded-md p-2 transition",
        active ? "bg-white/10" : "hover:bg-white/5"
      )}
    >
      <button
        type="button"
        onClick={onPlay}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <div className="relative h-10 w-10 shrink-0">
          {track.artwork ? (
            <HiResImg
              src={track.artwork}
              px={120}
              alt=""
              className="h-10 w-10 rounded bg-zinc-800 object-cover"
            />
          ) : null}
        </div>
        <div className="min-w-0">
          <p
            className={cn(
              "truncate text-sm font-medium",
              active ? "text-white" : "text-zinc-200"
            )}
          >
            {track.title}
          </p>
          <p className="truncate text-xs text-zinc-400">{track.artist}</p>
        </div>
      </button>
      {right}
      {onRemove ? (
        <button
          type="button"
          aria-label="Quitar de la cola"
          onClick={onRemove}
          className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100 max-md:opacity-100"
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}
