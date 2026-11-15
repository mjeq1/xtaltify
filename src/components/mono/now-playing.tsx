"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  motion,
  useDragControls,
  useReducedMotion,
} from "framer-motion";
import {
  ChevronDown,
  Loader2,
  ListMusic,
  Pause,
  Play,
  Quote,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useAppStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { HeartButton } from "@/components/mono/track-list";
import { ProgressRow } from "@/components/mono/progress-row";
import { HiResImg } from "@/components/mono/hires-img";
import type { Nav } from "@/components/mono/nav";

/**
 * Vista completa de "Reproduciendo" (estilo Spotify/Apple Music):
 * portada en grande, título, progreso y controles con aire de sobra.
 *
 * Mobile-first: se abre tocando la barra del reproductor (móvil) o su
 * portada (escritorio); se cierra con el chevrón, arrastrando hacia
 * abajo o con Escape. El fondo es la portada ampliada y desenfocada.
 *
 * Capas: ajustes z-50 < ESTA VISTA z-[65] < letras z-[70] < cola z-[80].
 * Letras y cola se abren desde aquí ENCIMA (la hoja de cola sube su
 * z-index); al cerrarlas se vuelve a esta vista, que sigue montada
 * debajo — por eso ya NO se cierra al abrir la cola.
 */

function qualityTag(raw: string | undefined): string | null {
  if (!raw) return null;
  if (raw.includes("Hi-Res")) return "Hi-Res";
  if (raw.includes("FLAC")) return "FLAC";
  if (raw.includes("Opus")) return "Opus";
  return null;
}

/* useLayoutEffect no existe en el servidor (Next prerenderiza los
   componentes cliente): en SSR se degrada a useEffect sin warning. */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function NowPlaying({ nav }: { nav: Nav }) {
  const current = useAppStore((s) => s.queue[s.index]);
  const open = useAppStore((s) => s.nowPlayingOpen);
  const playing = useAppStore((s) => s.playing);
  const buffering = useAppStore((s) => s.buffering);
  const shuffle = useAppStore((s) => s.shuffle);
  const repeat = useAppStore((s) => s.repeat);
  const streamInfo = useAppStore((s) => s.streamInfo);
  const queueLen = useAppStore((s) => s.queue.length);
  /* La hoja de cola lista SOLO las pistas posteriores a la actual; el
     botón cuenta lo mismo (antes: total del álbum ≠ filas de la hoja). */
  const index = useAppStore((s) => s.index);
  const upcoming = Math.max(0, queueLen - index - 1);

  const reducedMotion = useReducedMotion();
  const dragControls = useDragControls();
  const st = useAppStore.getState;
  const setOpen = (v: boolean) => st().setNowPlayingOpen(v);
  const tag = qualityTag(streamInfo?.quality);

  /* Arrastre "cerrar hacia abajo" SOLO desde la cabecera y la portada:
     dragListener desactivado en el resto para que el slider y los
     botones respondan al dedo sin que el gesto del dialog lo capture. */
  const startDrag = (e: React.PointerEvent) => {
    if (!reducedMotion) dragControls.start(e);
  };

  /* Escape cierra — pero SOLO la capa superior: si las letras (z-[70])
     o la cola (z-[80]) están abiertas encima, Escape debe cerrar esa
     capa y dejar esta vista como estaba.

     CAPTURA (tercer arg true): Radix cierra la hoja de cola de forma
     sincrónica al procesar el Escape (listener de `document`, fase
     bubble). Si escucháramos en bubble en `window` — que llega DESPUÉS
     que document — la cola ya estaría cerrada (queueOpen === false) al
     consultarla y este guardia no actuaría: un Escape cerraría las dos
     capas a la vez. En captura este handler corre ANTES que Radix y el
     estado aún refleja la pila real. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const s = useAppStore.getState();
      if (s.lyricsOpen || s.queueOpen) return;
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  /* El fondo usa el MISMO componente con cadena de respaldo que la
     portada (hi-res vía proxy → original vía proxy → URL cruda).
     Antes era un <img> desnudo con la variante hi-res: en los álbumes
     cuya variante grande no existe (p. ej. miniaturas de YouTube sin
     hq720) la imagen fallaba en silencio y la vista quedaba con el
     fondo NEGRO plano — sin color, sin ambiente. */
  const hasArt = !!current?.artwork;

  /* ── Portada en pantalla completa: tamaño ESTABLE y SIEMPRE completa ──
     Antes: `w-[min(82vw,24rem)] max-h-full object-cover`. Cuando el alto
     disponible mermaba (título de dos líneas, pantallas cortas, giro),
     max-h-full encogía el marco sin encoger el ancho y object-cover
     RECORTABA la portada; y en horizontal el carril colapsaba a 0 y la
     portada directamente desaparecía.

     Ahora:
     - Marco cuadrado y estable: lado = min(ancho útil, alto útil, 24rem),
       medido ANTES del primer pintado (useIsomorphicLayoutEffect) y con
       ResizeObserver (giro/resize/zoom). No depende del texto de la
       canción ni de qué variante de imagen cargue: es el MISMO lado
       para todas las canciones.
     - object-contain: la portada se ve COMPLETA, nunca recortada ni
       "zoomeada"; solo se escala uniformemente para caber.
     - Precisión por DPI: al CDN se le pide exactamente lado ×
       devicePixelRatio píxeles (p. ej. 342×3 = 1026): cada píxel de la
       imagen es un píxel físico de la pantalla — nitidez exacta sin
       descargar resolución de más.
     - Modo APAISADO (pantalla corta y ancha, p. ej. móvil en
       horizontal): la portada pasa a la izquierda y los metadatos /
       controles a la derecha — antes el carril colapsaba y no había
       portada. Con HISTÉRESIS (entra < 520px de alto, sale > 600) para
       no oscilar en el umbral. El escritorio en horizontal es alto y
       nunca entra. */
  const rootRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const compactRef = useRef(false);
  const [coverSide, setCoverSide] = useState(0);
  const [coverDpr, setCoverDpr] = useState(1);
  const [compact, setCompact] = useState(false);

  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      /* El dpr se relee aquí porque un cambio de zoom siempre dispara
         un resize de la raíz. */
      setCoverDpr(window.devicePixelRatio || 1);
      const w = root.clientWidth;
      const h = root.clientHeight;
      const next = compactRef.current ? h < 600 : h < 520 && w > h;
      compactRef.current = next;
      setCompact(next);
      /* Lado del marco cuadrado. Vertical: carril propio (pt-1 pb-6 =
         28px de padding que no es contenido). Apaisado: la portada
         comparte fila con los controles → como mucho el 44 % del ancho
         (py-2 = 8px). Tope de diseño 24rem en ambos. */
      const lane = laneRef.current;
      if (lane && lane.clientWidth > 0 && lane.clientHeight > 0) {
        const side = next
          ? Math.min(lane.clientWidth * 0.44, lane.clientHeight - 8, 384)
          : Math.min(lane.clientWidth, lane.clientHeight - 28, 384);
        setCoverSide(Math.max(0, Math.floor(side)));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    const lane = laneRef.current;
    if (lane) ro.observe(lane);
    return () => ro.disconnect();
    /* `compact` entra en las deps para re-observar el NUEVO carril que
       monta cada modo (la medición corre antes del pintado: sin salto). */
  }, [open, compact]);

  /* Resolución pedida al CDN: lado × dpr, con márgenes de sensatez. */
  const coverPx =
    coverSide > 0
      ? Math.min(1280, Math.max(160, Math.round(coverSide * coverDpr)))
      : undefined;
  /* Marco cuadrado medido (sustituye a las clases de ancho del primer
     fotograma SIN parpadeo: la medición va antes del pintado). */
  const coverStyle =
    coverSide > 40 ? { width: coverSide, height: coverSide } : undefined;

  /* ── Bloques compartidos por ambos modos (vertical / apaisado).
     current puede ser undefined (cola vacía): coverEl se guardará y el
     dialog solo se monta con open && current, pero no puede leer
     current.artwork en el cuerpo del componente sin protección. ── */
  const coverEl = !current ? null : current.artwork ? (
    <HiResImg
      src={current.artwork}
      px={coverPx}
      alt={`Portada de ${current.album ?? current.title}`}
      /* Las clases de ancho solo pintan el primer fotograma (antes de
         medir); el style con el lado medido las sustituye SIN parpadeo
         porque la medición va antes del pintado. object-contain: la
         portada SIEMPRE se ve completa, solo se escala. */
      className="aspect-square w-[min(82vw,24rem)] max-h-full rounded-3xl object-contain shadow-[0_32px_80px_rgba(0,0,0,0.6)] ring-1 ring-white/10"
      style={coverStyle}
    />
  ) : (
    <div
      className="flex aspect-square w-[min(82vw,24rem)] max-h-full items-center justify-center rounded-3xl bg-white/5 text-6xl ring-1 ring-white/10"
      style={coverStyle}
    >
      🎵
    </div>
  );

  const titleEl = (small: boolean) => (
    <div className={cn("flex items-start gap-4 pt-0", small ? "pb-1" : "pb-2")}>
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => {
            if (current.albumId) {
              setOpen(false);
              nav({ t: "album", id: current.albumId });
            }
          }}
          className={cn(
            "block max-w-full text-left leading-tight font-black tracking-tight text-white",
            small ? "text-xl" : "text-2xl sm:text-[1.7rem]"
          )}
          title={current.title}
        >
          {current.title}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            nav({
              t: "artist",
              id: current.artistId || undefined,
              name: current.artist,
            });
          }}
          className={cn(
            "mt-1 block max-w-full truncate text-left text-white/60 transition hover:text-white hover:underline",
            small ? "text-sm" : "text-base"
          )}
          title={current.artist}
        >
          {current.artist || "YouTube Music"}
        </button>
      </div>
      <div className="pt-1">
        <HeartButton track={current} className="opacity-100" />
      </div>
    </div>
  );

  /* Progreso: franja táctil XXL (h-12 en el root del slider) para el dedo */
  const progressEl = (
    <div className={compact ? "py-1.5" : "py-2.5"}>
      <ProgressRow variant="full" />
    </div>
  );

  /* Controles principales: objetivos táctiles generosos y ancho mínimo
     garantizado incluso en 320px (44+48+64+48+44 + separaciones = 268px
     ≤ 272px útiles). */
  const controlsEl = (
    <div className="flex items-center justify-between gap-1 py-2 sm:gap-2 sm:px-4">
      <button
        type="button"
        aria-label="Aleatorio"
        onClick={() => st().toggleShuffle()}
        className={`flex h-11 w-11 items-center justify-center rounded-full transition hover:scale-105 active:scale-95 ${
          shuffle ? "text-white" : "text-zinc-400"
        }`}
      >
        <Shuffle size={20} />
      </button>
      <button
        type="button"
        aria-label="Anterior"
        onClick={() => st().prev()}
        className="flex h-12 w-12 items-center justify-center rounded-full text-white transition hover:scale-105 active:scale-95"
      >
        <SkipBack size={28} fill="currentColor" />
      </button>
      <button
        type="button"
        aria-label={playing ? "Pausar" : "Reproducir"}
        onClick={() => st().togglePlay()}
        className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-black shadow-[0_10px_36px_rgba(255,255,255,0.25)] transition hover:scale-[1.04] active:scale-95"
      >
        {buffering ? (
          <Loader2 size={28} className="animate-spin" />
        ) : playing ? (
          <Pause size={28} fill="currentColor" />
        ) : (
          <Play size={28} fill="currentColor" className="translate-x-[2px]" />
        )}
      </button>
      <button
        type="button"
        aria-label="Siguiente"
        onClick={() => st().next()}
        className="flex h-12 w-12 items-center justify-center rounded-full text-white transition hover:scale-105 active:scale-95"
      >
        <SkipForward size={28} fill="currentColor" />
      </button>
      <button
        type="button"
        aria-label={
          repeat === "one"
            ? "Repetir una"
            : repeat === "all"
              ? "Repetir todo"
              : "Repetir desactivado"
        }
        onClick={() => st().cycleRepeat()}
        className={`flex h-11 w-11 items-center justify-center rounded-full transition hover:scale-105 active:scale-95 ${
          repeat !== "off" ? "text-white" : "text-zinc-400"
        }`}
      >
        {repeat === "one" ? <Repeat1 size={20} /> : <Repeat size={20} />}
      </button>
    </div>
  );

  /* Acciones secundarias: letras y cola */
  const secondaryEl = (
    <div className="flex items-center justify-center gap-3 pt-3">
      <button
        type="button"
        onClick={() => st().setLyricsOpen(true)}
        className="glass flex h-11 items-center gap-2 rounded-full px-5 text-sm font-bold text-white/85 transition hover:text-white active:scale-95"
      >
        <Quote size={16} />
        Letras
      </button>
      <button
        type="button"
        onClick={() => st().setQueueOpen(true)}
        className="glass flex h-11 items-center gap-2 rounded-full px-5 text-sm font-bold text-white/85 transition hover:text-white active:scale-95"
      >
        <ListMusic size={16} />
        Cola{upcoming > 0 ? ` · ${upcoming}` : ""}
      </button>
    </div>
  );

  return (
    <AnimatePresence>
      {open && current ? (
        <motion.div
          ref={rootRef}
          role="dialog"
          aria-label={`Reproduciendo ${current.title}`}
          initial={{ opacity: 0, y: reducedMotion ? 0 : 48 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reducedMotion ? 0 : 48 }}
          transition={{ duration: reducedMotion ? 0 : 0.32, ease: [0.32, 0.72, 0, 1] }}
          drag={reducedMotion ? false : "y"}
          dragListener={false}
          dragControls={dragControls}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.55 }}
          onDragEnd={(_, info) => {
            if (info.offset.y > 110 || info.velocity.y > 600) setOpen(false);
          }}
          className="fixed inset-0 z-[65] flex flex-col overflow-hidden bg-black text-zinc-100"
        >
          {/* Fondo: portada ampliada y desenfocada (con respaldo si la
              variante hi-res no existe — antes quedaba negro) */}
          {hasArt ? (
            <HiResImg
              src={current.artwork}
              alt=""
              aria-hidden
              eager
              className="absolute inset-0 h-full w-full scale-125 object-cover blur-[72px] brightness-[0.38] saturate-[1.35]"
            />
          ) : null}
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/20 to-black/80"
          />

          {/* Contenido con aire: safe-areas + márgenes generosos.
              Dos modos:
              - VERTICAL (retrato / escritorio): la portada en su propio
                carril flexible; el pb del carril la sube ligeramente por
                encima del centro óptico (estilo Apple Music).
              - APAISADO (pantalla corta y ancha): portada a la izquierda
                y metadatos + controles a la derecha. */}
          <div
            className={cn(
              "relative z-10 mx-auto flex h-full w-full flex-col px-6 pt-[max(env(safe-area-inset-top),0.75rem)] pb-[max(env(safe-area-inset-bottom),1.5rem)] sm:px-9",
              compact ? "max-w-3xl" : "max-w-lg"
            )}
          >
            {/* Cabecera: cerrar + calidad (zona de arrastre) */}
            <div
              className="flex items-center justify-between py-2"
              onPointerDown={startDrag}
            >
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar vista de reproducción"
                className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white active:scale-95"
              >
                <ChevronDown size={26} />
              </button>
              {tag ? (
                <span
                  className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold tracking-widest text-zinc-300 uppercase"
                  title={`Calidad del stream: ${streamInfo?.quality ?? ""}`}
                >
                  {tag}
                </span>
              ) : (
                <span />
              )}
            </div>

            {compact ? (
              /* ── MODO APAISADO: portada a la izquierda (el arrastre para
                 cerrar SOLO desde ella, para no pelearse con el slider y
                 los botones de la derecha), metadatos y controles a la
                 derecha. ── */
              <div
                ref={laneRef}
                className="flex min-h-0 flex-1 items-center gap-6 py-2 md:gap-10"
              >
                <div className="flex shrink-0" onPointerDown={startDrag}>
                  {coverEl}
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                  {titleEl(true)}
                  {progressEl}
                  {controlsEl}
                  {secondaryEl}
                </div>
              </div>
            ) : (
              /* ── MODO VERTICAL: portada en su propio carril (toda la
                 zona es arrastrable para cerrar hacia abajo), metadatos
                 y controles apilados debajo. ── */
              <>
                <div
                  ref={laneRef}
                  className="flex min-h-0 flex-1 items-center justify-center pt-1 pb-6"
                  onPointerDown={startDrag}
                >
                  {coverEl}
                </div>
                {titleEl(false)}
                {progressEl}
                {controlsEl}
                {secondaryEl}
              </>
            )}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
