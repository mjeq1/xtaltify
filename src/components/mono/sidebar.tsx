"use client";

import {
  AudioLines,
  Heart,
  Home,
  Info,
  ListMusic,
  Plus,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";
import type { Nav, View } from "@/components/mono/nav";
import { openCreateDialog } from "@/components/mono/create-playlist";
import { useMounted } from "@/hooks/use-mounted";

function NavItem({
  icon,
  label,
  active,
  onClick,
  badge,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-4 rounded-lg px-3 py-2.5 text-sm font-semibold transition",
        active
          ? "bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
          : "text-zinc-400 hover:text-white hover:bg-white/5"
      )}
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
      {badge !== undefined && badge > 0 ? (
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-zinc-300 tabular-nums">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export function Sidebar({ current, nav }: { current: View; nav: Nav }) {
  const likes = useAppStore((s) => s.likes);
  const recents = useAppStore((s) => s.recents);
  const playlists = useAppStore((s) => s.playlists);
  const mounted = useMounted();
  return (
    <aside className="hidden w-64 shrink-0 flex-col gap-2 md:flex lg:w-72">
      {/* Bloque superior */}
      <div className="glass-deep rounded-2xl p-3">
        <div className="mb-3 flex items-center gap-2 px-2 pt-1">
          <img
            src="/xtaltify.png"
            alt=""
            className="h-7 w-7 shrink-0 rounded-md object-cover"
          />
          <span className="flex-1 text-lg font-black tracking-tight text-white">
            xtaltify
          </span>
        </div>
        <NavItem
          icon={<Home size={20} />}
          label="Inicio"
          active={current.t === "home"}
          onClick={() => nav({ t: "home" })}
        />
        <NavItem
          icon={<Search size={20} />}
          label="Buscar"
          active={current.t === "search"}
          onClick={() => nav({ t: "search" })}
        />
        <NavItem
          icon={<Info size={20} />}
          label="Acerca de"
          active={current.t === "about"}
          onClick={() => nav({ t: "about" })}
        />
      </div>

      {/* Biblioteca */}
      <div className="glass-deep flex min-h-0 flex-1 flex-col rounded-2xl p-3">
        <div className="mb-2 flex items-center justify-between px-2">
          <span className="flex items-center gap-2 py-1 text-sm font-semibold text-zinc-400">
            <ListMusic size={18} /> Tu biblioteca
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Crear playlist"
            onClick={() => openCreateDialog()}
            className="h-8 w-8 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <Plus size={18} />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
          <button
            type="button"
            onClick={() => nav({ t: "library", tab: "likes" })}
            className={cn(
              "flex w-full items-center gap-3 rounded-lg p-2 text-left transition",
              current.t === "library"
                ? "bg-white/[0.12]"
                : "hover:bg-white/5"
            )}
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-gradient-to-br from-zinc-600 to-zinc-800">
              <Heart size={18} fill="currentColor" className="text-white" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-zinc-100">
                Me gusta
              </span>
              <span className="block truncate text-xs text-zinc-500">
                {mounted ? `${likes.length} canciones` : "—"}
              </span>
            </span>
          </button>

          {mounted && recents.length > 0 ? (
            <button
              type="button"
              onClick={() => nav({ t: "library", tab: "recents" })}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-left transition hover:bg-white/5"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-zinc-800">
                <AudioLines size={16} className="text-zinc-300" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-zinc-100">
                  Reproducidas recientemente
                </span>
                <span className="block text-xs text-zinc-500">
                  {recents.length} pistas
                </span>
              </span>
            </button>
          ) : null}

          {mounted
            ? playlists.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => nav({ t: "playlist", id: p.id })}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg p-2 text-left transition",
                    current.t === "playlist" && "id" in current && current.id === p.id
                      ? "bg-white/[0.12]"
                      : "hover:bg-white/5"
                  )}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded bg-zinc-800">
                    <ListMusic size={16} className="text-zinc-400" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-zinc-100">
                      {p.name}
                    </span>
                    <span className="block text-xs text-zinc-500">
                      Playlist · {p.tracks.length}
                    </span>
                  </span>
                </button>
              ))
            : null}
        </div>
      </div>
    </aside>
  );
}
