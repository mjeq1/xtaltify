"use client";

import { useState } from "react";
import { Heart, ListMusic, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppStore } from "@/lib/store";
import { HiResImg } from "@/components/mono/hires-img";
import { useMounted } from "@/hooks/use-mounted";
import type { Nav } from "@/components/mono/nav";
import { PlayFab, SectionHeader } from "@/components/mono/cards";
import { TrackList } from "@/components/mono/track-list";
import { openCreateDialog } from "@/components/mono/create-playlist";

type Tab = "likes" | "recents" | "playlists";

export function LibraryView({
  initialTab,
  nav,
}: {
  initialTab?: Tab;
  nav: Nav;
}) {
  /* Tab local, sincronizado con la navegación (ajuste durante render) */
  const [tab, setTab] = useState<Tab>(initialTab ?? "likes");
  const [prevTab, setPrevTab] = useState<Tab | undefined>(initialTab);
  if (initialTab !== prevTab) {
    setPrevTab(initialTab);
    setTab(initialTab ?? "likes");
  }
  const mounted = useMounted();

  const likes = useAppStore((s) => s.likes);
  const recents = useAppStore((s) => s.recents);
  const playlists = useAppStore((s) => s.playlists);
  const playTracks = useAppStore((s) => s.playTracks);

  const tracks = tab === "likes" ? likes : recents;

  return (
    <div className="px-5 pt-5 pb-12 sm:px-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
          Tu biblioteca
        </h1>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList className="glass h-9 gap-0.5 rounded-full border-0 p-1">
            {(
              [
                ["likes", "Me gusta"],
                ["recents", "Recientes"],
                ["playlists", "Playlists"],
              ] as Array<[Tab, string]>
            ).map(([v, label]) => (
              <TabsTrigger
                key={v}
                value={v}
                className="h-7 rounded-full px-3 text-xs font-semibold text-zinc-400 data-[state=active]:bg-white data-[state=active]:text-black"
              >
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {tab === "playlists" ? (
        <section aria-label="Tus playlists">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            <button
              type="button"
              onClick={() => openCreateDialog()}
              className="flex aspect-square flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 bg-white/[0.03] text-zinc-400 transition hover:border-white/40 hover:bg-white/10 hover:text-white"
            >
              <Plus size={28} />
              <span className="text-sm font-semibold">Crear playlist</span>
            </button>
            {!mounted ? null : playlists.map((p) => {
              const art = p.tracks[0]?.artwork;
              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => nav({ t: "playlist", id: p.id })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      nav({ t: "playlist", id: p.id });
                    }
                  }}
                  className="group relative flex aspect-square cursor-pointer flex-col overflow-hidden rounded-lg bg-white/[0.05] p-3 text-left transition outline-none hover:bg-white/10 focus-visible:bg-white/10"
                >
                  <div className="mb-2 flex aspect-square w-full items-center justify-center overflow-hidden rounded-md bg-zinc-800 shadow-md shadow-black/30">
                    {art ? (
                      <HiResImg
                        src={art}
                        alt=""
                        px={320}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ListMusic size={28} className="text-zinc-500" />
                    )}
                  </div>
                  <p
                    className="truncate text-sm font-bold text-white"
                    title={p.name}
                  >
                    {p.name}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {p.tracks.length} canciones
                  </p>
                  <PlayFab
                    size={36}
                    className="absolute right-3 bottom-3 translate-y-2 opacity-0 transition group-hover:translate-y-0 group-hover:opacity-100"
                    onClick={() => {
                      if (p.tracks.length > 0) playTracks(p.tracks, 0);
                    }}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ) : !mounted ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-14 rounded-md bg-white/5" />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <div className="py-10 text-center">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-white/5">
            <Heart size={26} className="text-zinc-400" />
          </span>
          <p className="text-lg font-bold text-white">
            {tab === "likes" ? "Todavía no te gusta nada" : "Nada por aquí todavía"}
          </p>
          <Button
            onClick={() => nav({ t: "search" })}
            className="mt-5 rounded-full bg-white px-6 text-black hover:bg-zinc-200"
          >
            Explorar música
          </Button>
        </div>
      ) : (
        <section
          aria-label={tab === "likes" ? "Canciones que te gustan" : "Reproducidas recientemente"}
        >
          <div className="mb-3 flex items-center gap-4">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded bg-gradient-to-br from-zinc-600 to-zinc-900 shadow-lg">
              {tab === "likes" ? (
                <Heart size={26} fill="currentColor" className="text-white" />
              ) : (
                <ListMusic size={24} className="text-zinc-300" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-zinc-400">
                Playlist · {tracks.length} canciones
              </p>
            </div>
            <PlayFab
              size={44}
              onClick={() => playTracks(tracks, 0)}
              className="shadow-lg shadow-black/40"
            />
          </div>
          <SectionHeader title={tab === "likes" ? "Me gusta" : "Reproducidas recientemente"} />
          <TrackList tracks={tracks} nav={nav} showIndex showAlbum />
        </section>
      )}
    </div>
  );
}
