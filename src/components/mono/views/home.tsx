"use client";

import { useCallback, useMemo } from "react";
import { Play, Server, WifiOff } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAsync } from "@/hooks/use-audio-engine";
import { useMounted } from "@/hooks/use-mounted";
import { useAppStore } from "@/lib/store";
import { HiResImg } from "@/components/mono/hires-img";
import { loadHome } from "@/lib/hifi/client";
import type { HomeFeed } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import {
  AlbumCard,
  ArtistCard,
  PlayFab,
  PlaylistCard,
  ScrollRow,
  SectionHeader,
  SongCard,
} from "@/components/mono/cards";

function greetingForHour(h: number): string {
  if (h < 6) return "Buenas noches";
  if (h < 13) return "Buenos días";
  if (h < 20) return "Buenas tardes";
  return "Buenas noches";
}

function QuickTile({ title, art, onPlay }: { title: string; art: string; onPlay: () => void }) {
  return (
    /* Toda la tarjeta reproduce al tocarla (el botón flotante solo se
       ve con hover, invisible en móvil) */
    <div
      role="button"
      tabIndex={0}
      onClick={onPlay}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPlay();
        }
      }}
      className="glass group relative flex h-[70px] cursor-pointer items-center gap-3 overflow-hidden rounded-xl pr-3.5 transition outline-none active:scale-[0.98] sm:h-[76px]"
    >
      {/* Realce con capa superpuesta: un filter (brightness) sobre el
          cristal invalida su backdrop-filter y lo hace parpadear */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-white/[0.07] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
      {art ? (
        <HiResImg src={art} alt="" px={132} className="h-full w-[60px] shrink-0 object-cover sm:w-[66px]" />
      ) : null}
      <p className="min-w-0 flex-1 truncate text-[15px] font-bold text-white" title={title}>
        {title}
      </p>
      <PlayFab
        onClick={onPlay}
        size={36}
        className="translate-y-1 opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100 max-md:translate-y-0 max-md:opacity-100"
      />
    </div>
  );
}

/** Aviso cuando el catálogo viene del respaldo (fuentes reales caídas). */
function DegradedBanner({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="mb-8 flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.07] px-4 py-3">
      <WifiOff size={16} className="shrink-0 text-amber-300" />
      <p className="min-w-0 flex-1 text-xs leading-relaxed text-amber-100/90">
        Las fuentes de música no responden ahora mismo. Verás el catálogo
        de las instancias de respaldo.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-full border border-amber-300/40 px-3 py-1.5 text-[11px] font-bold text-amber-100 transition hover:bg-amber-300/10"
      >
        Reintentar
      </button>
    </section>
  );
}

/** Panel que se muestra cuando ninguna fuente responde. */
function SetupPanel({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="mb-8 rounded-xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-transparent p-6 text-center sm:p-10">
      <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-white/10">
        <Server size={26} className="text-zinc-300" />
      </span>
      <h2 className="mb-2 text-xl font-black text-white">Sin conexión</h2>
      <p className="mx-auto mb-6 max-w-md text-sm leading-relaxed text-zinc-400">
        No se pudo cargar el catálogo. Revisa tu red y reintenta.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black transition hover:scale-[1.03] active:scale-95"
      >
        Reintentar
      </button>
    </section>
  );
}

export function HomeView({ nav }: { nav: Nav }) {
  const loader = useCallback((signal?: AbortSignal) => loadHome(signal), []);
  const { data, loading, error, refetch } = useAsync<HomeFeed>(loader, []);
  const mounted = useMounted();
  const greeting = mounted ? greetingForHour(new Date().getHours()) : "Hola";
  const recents = useAppStore((s) => s.recents);
  const playTracks = useAppStore((s) => s.playTracks);

  const tiles = useMemo(
    () =>
      mounted && recents.length >= 4
        ? recents.slice(0, 6)
        : (data?.songs ?? []).slice(0, 6),
    [mounted, recents, data]
  );

  return (
    <div className="px-5 pt-3 pb-12 sm:px-8">
      {/* Saludo + quick tiles */}
      <section aria-labelledby="greeting" className="mb-10">
        <h1
          id="greeting"
          className="mb-5 text-2xl font-black tracking-tight text-white sm:text-3xl"
        >
          {greeting}
        </h1>
        {loading ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[70px] rounded-xl bg-white/5" />
            ))}
          </div>
        ) : tiles.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {tiles.map((t, i) => (
              <QuickTile
                key={t.id}
                title={t.title}
                art={t.artwork}
                onPlay={() => playTracks(tiles, i)}
              />
            ))}
          </div>
        ) : null}
      </section>

      {/* Aviso: catálogo de respaldo */}
      {!loading && data?.source === "fallback" ? (
        <DegradedBanner onRetry={refetch} />
      ) : null}

      {error ? (
        data === null && tiles.length === 0 ? (
          /* Ninguna fuente respondió */
          <SetupPanel onRetry={refetch} />
        ) : (
          <div className="mb-8 rounded-lg border border-white/10 bg-white/5 p-6 text-center">
            <p className="mb-3 text-sm text-zinc-300">
              No pudimos cargar las tendencias.
            </p>
            <button
              type="button"
              onClick={refetch}
              className="rounded-full bg-white px-4 py-1.5 text-sm font-bold text-black"
            >
              Reintentar
            </button>
          </div>
        )
      ) : null}

      {/* Tendencias */}
      {loading ? (
        <section className="mb-10">
          <Skeleton className="mb-4 h-7 w-56 bg-white/5" />
          <ScrollRow>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[220px] w-40 shrink-0 rounded-lg bg-white/5 sm:w-44" />
            ))}
          </ScrollRow>
        </section>
      ) : data && data.songs.length > 0 ? (
        <section aria-labelledby="trending" className="mb-10">
          <SectionHeader title="En tendencia ahora" />
          <ScrollRow>
            {data.songs.map((song) => (
              <SongCard key={song.id} track={song} context={data.songs} />
            ))}
          </ScrollRow>
          <p className="mt-1 sr-only" id="trending">
            Canciones en tendencia
          </p>
        </section>
      ) : null}

      {/* Álbumes */}
      {loading ? (
        <section className="mb-10">
          <Skeleton className="mb-4 h-7 w-48 bg-white/5" />
          <ScrollRow>
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-[220px] w-40 shrink-0 rounded-lg bg-white/5 sm:w-44" />
            ))}
          </ScrollRow>
        </section>
      ) : data && data.albums.length > 0 ? (
        <section aria-label="Álbumes del momento" className="mb-10">
          <SectionHeader
            title="Álbumes del momento"
            action={
              <button
                type="button"
                onClick={() => nav({ t: "search" })}
                className="text-xs font-bold text-zinc-400 uppercase transition hover:text-white"
              >
                Buscar más
              </button>
            }
          />
          <ScrollRow>
            {data.albums.map((album) => (
              <AlbumCard key={album.id} album={album} nav={nav} />
            ))}
          </ScrollRow>
        </section>
      ) : null}

      {/* Playlists */}
      {!loading && data && data.playlists.length > 0 ? (
        <section aria-label="Playlists para ti" className="mb-10">
          <SectionHeader title="Playlists para ti" />
          <ScrollRow>
            {data.playlists.map((pl) => (
              <PlaylistCard key={pl.id} playlist={pl} nav={nav} />
            ))}
          </ScrollRow>
        </section>
      ) : null}

      {/* Artistas */}
      {!loading && data && data.artists.length > 0 ? (
        <section aria-label="Artistas del momento" className="mb-10">
          <SectionHeader title="Artistas del momento" />
          <ScrollRow>
            {data.artists.map((artist) => (
              <ArtistCard key={artist.id} artist={artist} nav={nav} />
            ))}
          </ScrollRow>
        </section>
      ) : null}
    </div>
  );
}
