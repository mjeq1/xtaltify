"use client";

import { Trash2 } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAppStore } from "@/lib/store";
import { MiniTrackRow } from "@/components/mono/track-list";
import { Equalizer } from "@/components/mono/cards";

export function QueueSheet() {
  const open = useAppStore((s) => s.queueOpen);
  const setOpen = useAppStore((s) => s.setQueueOpen);
  const queue = useAppStore((s) => s.queue);
  const index = useAppStore((s) => s.index);
  const playing = useAppStore((s) => s.playing);
  const isMobile = useIsMobile();

  const current = queue[index];
  /* Solo las pistas POSTERIORES a la actual (como Spotify): antes se
     listaba todo el álbum menos la sonando y, al escoger la pista 5,
     "A continuación" empezaba por la 1, 2, 3, 4 — parecía que el álbum
     seguía desde el principio en vez de desde la que sigue a la elegida.
     Se conservan los índices ABSOLUTOS para que saltar/quitar apunten a
     la posición real dentro de la cola. */
  const upcoming = queue
    .map((t, i) => ({ t, i }))
    .filter(({ i }) => i > index);

  /* z-[80]: POR ENCIMA de la vista "Reproduciendo" (z-[65]) y de las
     letras (z-[70]) — igual que hace Spotify, la cola se abre encima y
     al cerrarla se vuelve a donde estabas. El scrim (overlayClassName)
     también sube: si no, la vista de abajo capturaría los toques de
     "cerrar tocando fuera". twMerge elimina el z-50 base del Sheet. */
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        overlayClassName="z-[80]"
        className="glass-deep z-[80] flex h-[80dvh] flex-col gap-0 overflow-hidden rounded-t-3xl border-0 p-0 text-zinc-100 sm:h-full sm:max-w-sm md:h-full md:rounded-none"
      >
        <SheetHeader className="flex-row items-center justify-between border-b border-white/10 px-5 py-4 pr-14">
          <SheetTitle className="text-white">Cola de reproducción</SheetTitle>
          {queue.length > 1 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                useAppStore.setState({
                  queue: current ? [current] : [],
                  index: 0,
                })
              }
              className="h-8 gap-1.5 text-xs text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <Trash2 size={14} /> Vaciar
            </Button>
          ) : null}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {current ? (
            <>
              <p className="mb-2 px-2 text-[11px] font-bold tracking-wider text-zinc-500 uppercase">
                Ahora suena
              </p>
              <MiniTrackRow
                track={current}
                active
                onPlay={() => useAppStore.getState().togglePlay()}
                right={
                  playing ? (
                    <span className="px-1">
                      <Equalizer active />
                    </span>
                  ) : null
                }
              />
            </>
          ) : (
            <p className="px-2 py-8 text-center text-sm text-zinc-500">
              La cola está vacía
            </p>
          )}

          {upcoming.length > 0 ? (
            <>
              <p className="mt-4 mb-2 px-2 text-[11px] font-bold tracking-wider text-zinc-500 uppercase">
                A continuación · {upcoming.length}
              </p>
              {upcoming.map(({ t, i }) => (
                <MiniTrackRow
                  key={`${t.id}-${i}`}
                  track={t}
                  onPlay={() => {
                    useAppStore.getState().jumpTo(i);
                    /* Al elegir pista se cierra la hoja: si se abrió sobre
                       la vista a pantalla completa, se vuelve a ella con la
                       canción nueva ya sonando (comportamiento Spotify). */
                    setOpen(false);
                  }}
                  onRemove={() => useAppStore.getState().removeFromQueue(i)}
                />
              ))}
            </>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
