"use client";

import {
  Loader2,
  Pause,
  Play,
  Quote,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  ListMusic,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";
import { HeartButton } from "@/components/mono/track-list";
import { ProgressRow } from "@/components/mono/progress-row";
import type { Nav } from "@/components/mono/nav";
import { HiResImg } from "@/components/mono/hires-img";

/** Etiqueta corta de la calidad real del stream (FLAC, Hi-Res…).
 *  AAC no se etiqueta: es el códec habitual y el badge no aportaba
 *  información (ruido visual), así que solo se destacan los formatos
 *  superiores cuando la fuente los ofrece. */
function qualityLabel(raw: string | undefined): string | null {
  if (!raw) return null;
  if (raw.includes("Hi-Res")) return "Hi-Res";
  if (raw.includes("FLAC")) return "FLAC";
  if (raw.includes("Opus")) return "Opus";
  return null;
}

function QualityBadge() {
  const info = useAppStore((s) => s.streamInfo);
  const label = qualityLabel(info?.quality);
  if (!label) return null;
  return (
    <span
      className="ml-1 hidden shrink-0 items-center rounded-full border border-white/15 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-zinc-300 uppercase sm:inline-flex"
      title={`Calidad del stream: ${info?.quality ?? ""}`}
    >
      {label}
    </span>
  );
}

function CtrlButton({
  label,
  onClick,
  active,
  children,
  className,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "relative flex items-center justify-center rounded-full p-2 transition hover:scale-105",
        active ? "text-white" : "text-zinc-400 hover:text-white",
        className
      )}
    >
      {children}
      {active ? (
        <span className="absolute -bottom-0.5 h-1 w-1 rounded-full bg-white" />
      ) : null}
    </button>
  );
}

/** Panel flotante de cristal: el contenido se desplaza por debajo. */
const GLASS_BAR =
  "glass-deep overflow-hidden rounded-2xl md:rounded-xl";

export function PlayerBar({ nav }: { nav: Nav }) {
  const current = useAppStore((s) => s.queue[s.index]);
  const playing = useAppStore((s) => s.playing);
  const buffering = useAppStore((s) => s.buffering);
  const volume = useAppStore((s) => s.volume);
  const muted = useAppStore((s) => s.muted);
  const shuffle = useAppStore((s) => s.shuffle);
  const repeat = useAppStore((s) => s.repeat);
  const queueLen = useAppStore((s) => s.queue.length);
  /* La hoja de cola lista SOLO las pistas posteriores a la actual
     ("A continuación", como Spotify). El badge debe contar LO MISMO:
     antes marcaba queue.length (todo el álbum) y al abrir la hoja
     salía otro número — dos valores distintos según se mirara. */
  const index = useAppStore((s) => s.index);
  const upcoming = Math.max(0, queueLen - index - 1);
  const lyricsOpen = useAppStore((s) => s.lyricsOpen);
  const likeCount = useAppStore((s) => s.likes.length);

  const st = useAppStore.getState;
  const vol = muted ? 0 : volume;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5.6rem)] z-40 px-3 md:bottom-2.5 md:px-0">
      <div className={cn(GLASS_BAR, "pointer-events-auto")}>
        {!current ? (
          <div className="flex h-14 items-center justify-center px-4 md:h-[68px]">
            <p className="text-xs text-zinc-500">Elige una canción</p>
          </div>
        ) : (
          <>
            {/* Progreso móvil: slider fino PERO con franja de arrastre alta
                (el área táctil la marca el alto del root, no el del thumb).
                ProgressRow hace el scrub local (sin parpadeo al arrastrar). */}
            <div className="flex h-11 items-center px-4 md:hidden">
              <ProgressRow variant="mobile" />
            </div>

            {/* Layout móvil compacto. SOLO corazón + pausa + siguiente:
                con 5 botones el título quedaba comprimido a "I…"/"A…" en
                iPhones reales. Letras y cola viven en la vista completa
                (botones grandes abajo), a un toque de la barra. */}
            <div className="flex h-[68px] items-center gap-2 px-4 md:hidden">
              {/* Portada + info: abre la vista COMPLETA de reproducción
                  (portada en grande). La navegación al artista vive dentro
                  de esa vista (tocando el nombre). */}
              <button
                type="button"
                onClick={() => st().setNowPlayingOpen(true)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                aria-label="Abrir vista de reproducción"
              >
                {current.artwork ? (
                  <HiResImg
                    src={current.artwork}
                    px={144}
                    alt=""
                    className="h-12 w-12 shrink-0 rounded-lg object-cover"
                  />
                ) : null}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-white">
                    {current.title}
                  </span>
                  <span className="block truncate text-xs text-zinc-400">
                    {current.artist}
                  </span>
                </span>
              </button>
              <HeartButton track={current} />
              <button
                type="button"
                aria-label={playing ? "Pausar" : "Reproducir"}
                onClick={() => st().togglePlay()}
                className="rounded-full p-2 text-white transition active:scale-90"
              >
                {buffering ? (
                  <Loader2 size={24} className="animate-spin" />
                ) : playing ? (
                  <Pause size={26} fill="currentColor" />
                ) : (
                  <Play size={26} fill="currentColor" />
                )}
              </button>
              <button
                type="button"
                aria-label="Siguiente"
                onClick={() => st().next()}
                className="rounded-full p-2 text-zinc-300 transition active:scale-90"
              >
                <SkipForward size={22} fill="currentColor" />
              </button>
            </div>

            {/* Layout escritorio */}
            <div className="hidden h-[76px] items-center gap-4 px-4 md:flex">
              {/* Info de la pista */}
              <div className="flex w-[26%] min-w-0 items-center gap-3">
                {/* La portada abre la vista COMPLETA de reproducción;
                    título → álbum, artista → artista */}
                <button
                  type="button"
                  onClick={() => st().setNowPlayingOpen(true)}
                  className="shrink-0 rounded-md outline-ring/50 focus-visible:ring-2"
                  aria-label="Abrir vista de reproducción"
                  title="Abrir vista de reproducción"
                >
                  {current.artwork ? (
                    <HiResImg
                      src={current.artwork}
                      px={168}
                      alt=""
                      className="h-14 w-14 rounded-md object-cover"
                    />
                  ) : null}
                </button>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() =>
                      current.albumId
                        ? nav({ t: "album", id: current.albumId })
                        : undefined
                    }
                    className="block max-w-full truncate text-sm font-semibold text-white hover:underline"
                    title={current.title}
                  >
                    {current.title}
                  </button>
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        nav({
                          t: "artist",
                          id: current.artistId || undefined,
                          name: current.artist,
                        })
                      }
                      className="min-w-0 max-w-full truncate text-xs text-zinc-400 hover:text-white hover:underline"
                      title={current.artist}
                    >
                      {current.artist || "YouTube Music"}
                    </button>
                    <QualityBadge />
                  </span>
                </div>
                <HeartButton track={current} className="opacity-100" />
              </div>

              {/* Controles + progreso */}
              <div className="flex max-w-[45%] flex-1 flex-col items-center gap-1">
                <div className="flex items-center gap-2">
                  <CtrlButton
                    label="Aleatorio"
                    active={shuffle}
                    onClick={() => st().toggleShuffle()}
                  >
                    <Shuffle size={17} />
                  </CtrlButton>
                  <CtrlButton label="Anterior" onClick={() => st().prev()}>
                    <SkipBack size={19} fill="currentColor" />
                  </CtrlButton>
                  <button
                    type="button"
                    aria-label={playing ? "Pausar" : "Reproducir"}
                    onClick={() => st().togglePlay()}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black shadow transition hover:scale-105 active:scale-95"
                  >
                    {buffering ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : playing ? (
                      <Pause size={17} fill="currentColor" />
                    ) : (
                      <Play size={17} fill="currentColor" className="translate-x-[1px]" />
                    )}
                  </button>
                  <CtrlButton label="Siguiente" onClick={() => st().next()}>
                    <SkipForward size={19} fill="currentColor" />
                  </CtrlButton>
                  <CtrlButton
                    label={
                      repeat === "one"
                        ? "Repetir una"
                        : repeat === "all"
                          ? "Repetir todo"
                          : "Repetir desactivado"
                    }
                    active={repeat !== "off"}
                    onClick={() => st().cycleRepeat()}
                  >
                    {repeat === "one" ? <Repeat1 size={17} /> : <Repeat size={17} />}
                  </CtrlButton>
                </div>
                <ProgressRow variant="desktop" />
              </div>

              {/* Letras + cola + volumen */}
              <div className="flex w-[26%] items-center justify-end gap-1">
                <CtrlButton
                  label={lyricsOpen ? "Cerrar letras" : "Ver letras"}
                  active={lyricsOpen}
                  onClick={() => st().setLyricsOpen(!lyricsOpen)}
                >
                  <Quote size={18} />
                </CtrlButton>
                <CtrlButton
                  label={`Cola (${upcoming})`}
                  onClick={() => st().setQueueOpen(true)}
                >
                  <span className="relative">
                    <ListMusic size={18} />
                    {upcoming > 0 ? (
                      <span className="absolute -top-1 -right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-white px-0.5 text-[8px] font-bold text-black">
                        {upcoming > 99 ? "99" : upcoming}
                      </span>
                    ) : null}
                  </span>
                </CtrlButton>
                <CtrlButton
                  label={muted ? "Activar sonido" : "Silenciar"}
                  onClick={() => st().toggleMute()}
                >
                  {muted || volume === 0 ? (
                    <VolumeX size={18} />
                  ) : volume < 0.5 ? (
                    <Volume1 size={18} />
                  ) : (
                    <Volume2 size={18} />
                  )}
                </CtrlButton>
                <Slider
                  value={[vol]}
                  max={1}
                  step={0.01}
                  onValueChange={(v) => st().setVolume(v[0])}
                  aria-label="Volumen"
                  className="w-24 cursor-pointer"
                />
              </div>
            </div>
          </>
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {playing && current
          ? `Reproduciendo ${current.title}`
          : current
            ? "En pausa"
            : "Sin pista"}
        {`, ${likeCount} me gusta`}
      </span>
    </div>
  );
}
