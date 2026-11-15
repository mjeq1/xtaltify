"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getAudioEl, useAppStore } from "@/lib/store";
import { ProgressRow } from "@/components/mono/progress-row";
import type { Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { proxiedImg, hiResImg } from "@/lib/img";
import { HiResImg } from "@/components/mono/hires-img";

/* ───────────── am-lyrics (web component estilo Apple Music) ─────────────
   Se registra el custom element ANTES de montar el wrapper de React para
   que las props se apliquen como propiedades del elemento ya definido. */

const AmLyrics = dynamic(
  () =>
    Promise.all([
      import("@uimaxbai/am-lyrics/am-lyrics.js"),
      import("@uimaxbai/am-lyrics/react"),
    ]).then(([, mod]) => mod.AmLyrics),
  {
    ssr: false,
    loading: () => <LinesSkeleton />,
  }
);

/** Precalienta los módulos de letras (web component + wrapper React).
 *  Se llama al arrancar la reproducción: la primera apertura del
 *  overlay ya no paga la descarga del bundle y las letras aparecen
 *  con su estilo completo desde el primer fotograma. */
export function preloadLyrics(): void {
  void Promise.all([
    import("@uimaxbai/am-lyrics/am-lyrics.js"),
    import("@uimaxbai/am-lyrics/react"),
  ]).catch(() => undefined);
}

function LinesSkeleton() {
  return (
    <div className="space-y-7 px-6 pt-24" aria-hidden>
      {[92, 68, 84, 56, 76].map((w, i) => (
        <div
          key={i}
          className="h-9 rounded-xl bg-white/[0.06] md:h-12"
          style={{ width: `${w}%` }}
        />
      ))}
    </div>
  );
}

/** Alto estimado de línea hasta poder medir la real (caja doble de
 *  sílabas: ~2 × fontSize × lineHeight). La medición real lo corrige. */
function estimateLineHeight(w: number): number {
  if (w <= 519) return 67; // 28px · 1.2 · 2
  if (w >= 900) return 112; // 48px · 1.17 · 2
  return 82; // 34px · 1.2 · 2
}

/** Primera línea de letra con texto real (ignora marcadores
 *  instrumentales, que son cajas vacías con otra altura). */
function firstTextLine(root: ShadowRoot | null | undefined) {
  if (!root) return null;
  for (const el of root.querySelectorAll(".lyrics-line")) {
    if (
      el instanceof HTMLElement &&
      el.offsetHeight > 0 &&
      (el.textContent ?? "").trim().length > 0
    ) {
      return el;
    }
  }
  return null;
}

/**
 * Sincroniza el reloj del <audio> con am-lyrics a ~25 fps
 * (suficiente para el resaltado palabra a palabra con interpolación).
 *
 * `band` describe la banda visible (cabecera/controles) y de aquí se
 * calcula `padTopPx`, que posiciona la línea activa en el centro vertical.
 * DEBE ser un número en px: am-lyrics lo lee con parseFloat, así que
 * clamp()/vh devolverían NaN → 0 y la línea quedaría pegada arriba.
 */
function LyricsView({
  track,
  duration,
  band,
}: {
  track: Track;
  duration: number;
  band: { headerH: number; controlsH: number; rootH: number; rootW: number };
}) {
  const [timeMs, setTimeMs] = useState(0);
  const lastRef = useRef(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  /* Alto real de línea, medido del shadow DOM UNA sola vez por canción */
  const [lineH, setLineH] = useState(0);
  const lineHRef = useRef(0);
  const measuredWRef = useRef(0);

  useEffect(() => {
    let raf = 0;
    let frames = 0;
    const tick = () => {
      const audio = getAudioEl();
      const t = audio ? audio.currentTime * 1000 : 0;
      if (Math.abs(t - lastRef.current) >= 40) {
        lastRef.current = t;
        setTimeMs(t);
      }
      /* ~4 Hz, SOLO hasta la primera medición (o tras un cambio de ancho
         notable: giro/resize). El padding del carril debe quedar FIJO
         durante la canción: re-medir al cambiar la línea activa movería
         el ancla y provocaría el parpadeo de "sube y baja" al avanzar
         la letra. am-lyrics ancla cada línea por su borde superior, así
         que un alto de referencia estable = avance continuo, sin saltos. */
      if (frames++ % 15 === 0) {
        const wrap = wrapRef.current;
        const root = wrap?.querySelector("am-lyrics")?.shadowRoot;
        if (wrap && root) {
          const w = wrap.clientWidth;
          const stale =
            measuredWRef.current > 0 &&
            w > 0 &&
            Math.abs(w - measuredWRef.current) > 64;
          if (lineHRef.current === 0 || stale) {
            const el = firstTextLine(root);
            const h = el?.offsetHeight ?? 0;
            if (h > 0) {
              lineHRef.current = h;
              measuredWRef.current = w;
              setLineH(h);
            }
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onLineClick = useCallback((e: Event) => {
    const ts = (e as CustomEvent<{ timestamp?: number }>).detail?.timestamp;
    if (typeof ts === "number") useAppStore.getState().seek(ts / 1000);
  }, []);

  /* Borde superior de la línea activa para que su CENTRO coincida con
     el centro de la banda visible. */
  const padTopPx = useMemo(() => {
    const { headerH, controlsH, rootH, rootW } = band;
    if (rootH <= 0) return 0;
    const half = (lineH > 0 ? lineH : estimateLineHeight(rootW)) / 2;
    const center = (headerH + (rootH - controlsH)) / 2;
    return Math.round(Math.max(headerH + 12, center - half));
  }, [band, lineH]);

  /* ── Centro REAL de la línea activa ──
     am-lyrics ancla la línea en scrollTop = offsetTop − padTop, pero el
     contenedor interno (shadow DOM) nace con padding-top fijo de 60 px:
     la primera línea aparece en offsetTop 60 y el objetivo se recorta a
     0, así que las primeras (y últimas) líneas quedan pegadas al borde
     en vez de centradas. Inyectamos padding real = padTop en el shadow
     DOM para que TODO el carril pueda llegar al centro. */
  useEffect(() => {
    if (padTopPx <= 0) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    let ticks = 0;
    const apply = () => {
      const host = wrap.querySelector("am-lyrics");
      const root = host?.shadowRoot;
      const cont = root?.querySelector(".lyrics-container");
      if (!root || !cont) return false;
      let styleEl = root.querySelector<HTMLStyleElement>(
        "style[data-am-center]"
      );
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.setAttribute("data-am-center", "");
        root.appendChild(styleEl);
      }
      /* Abajo: lo que falta para que la última línea también llegue al
         centro (clientH − padTop) + el respiro del padding original. */
      const padBottom = Math.max(120, cont.clientHeight - padTopPx + 60);
      const css =
        `.lyrics-container{padding-top:${padTopPx}px !important;` +
        `padding-bottom:${padBottom}px !important;` +
        /* Al llegar al final del deslizamiento, el efecto overscroll del
           navegador dibuja un brillo/linea en el borde con el color de
           acento del sistema (rosa en muchos móviles). "none" lo elimina. */
        `overscroll-behavior-y:none !important}` +
        /* Voces de fondo: viven en contenedores de alto 0 con overflow
           visible y se recolocan en el scroll manual ("carry"), lo que
           en algunas canciones las deja ENCIMA de otras líneas
           (letras intercaladas). Se ocultan para un carril uniforme. */
        `.background-vocal-wrap{display:none !important}` +
        /* Carriles de dúo (singer-right): en algunos temas alternan la
           alineación izquierda/derecha y parece que las líneas se
           intercalan. Se unifica todo a la izquierda (excepto RTL) y se
           retira el sangrado lateral de ambos carriles. */
        `.lyrics-line.singer-right:not(.rtl-text){text-align:left !important}` +
        `.lyrics-line.singer-right:not(.rtl-text) .lyrics-line-container,` +
        `.lyrics-line.singer-right:not(.rtl-text) .main-vocal-container` +
        `{text-align:left !important;transform-origin:left center !important}` +
        `.lyrics-container.has-duet-lines .lyrics-line` +
        `{padding-inline-start:var(--lyplus-padding-line) !important;` +
        `padding-inline-end:var(--lyplus-padding-line) !important}`;
      if (styleEl.textContent !== css) styleEl.textContent = css;
      return true;
    };
    /* El host y su contenedor aparecen de forma asíncrona (import
       dinámico + fetch de letras): reintentar hasta engancharlo. */
    const id = window.setInterval(() => {
      ticks += 1;
      if (apply() || ticks > 60) window.clearInterval(id);
    }, 200);
    apply();
    return () => window.clearInterval(id);
  }, [padTopPx]);

  const durationMs = duration > 0 ? Math.round(duration * 1000) : undefined;
  const query = [track.title, track.artist].filter(Boolean).join(" ").trim();

  return (
    <div ref={wrapRef} className="h-full w-full">
      <AmLyrics
        className="block h-full w-full"
        style={
          {
            // px puros: parseFloat de am-lyrics los entiende (clamp()/vh → NaN)
            "--lyrics-scroll-padding-top": `${padTopPx}px`,
            // El shadow DOM redefine la variable por container queries:
            // hay que fijar también los ganchos compacto/ancho.
            "--am-lyrics-compact-selected-position": `${padTopPx}px`,
            "--am-lyrics-wide-selected-position": `${padTopPx}px`,
          } as React.CSSProperties
        }
        songTitle={track.title}
        songArtist={track.artist}
        songAlbum={track.album ?? undefined}
        songDurationMs={durationMs}
        query={query || undefined}
        currentTime={timeMs}
        duration={durationMs ?? -1}
        highlightColor="#ffffff"
        interpolate
        autoScroll
        onLineClick={onLineClick}
      />
    </div>
  );
}

/* ───────────── Overlay principal ───────────── */

const QUERY_RM = "(prefers-reduced-motion: reduce)";
function subscribeReducedMotion(cb: () => void) {
  const mq = window.matchMedia(QUERY_RM);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function getReducedMotionSnapshot() {
  return window.matchMedia(QUERY_RM).matches;
}

export function LyricsOverlay({ nav }: { nav: Nav }) {
  const open = useAppStore((s) => s.lyricsOpen);
  const setOpen = useAppStore((s) => s.setLyricsOpen);
  const current = useAppStore((s) => s.queue[s.index]);
  const playing = useAppStore((s) => s.playing);
  const buffering = useAppStore((s) => s.buffering);
  const duration = useAppStore((s) => s.duration);
  const shuffle = useAppStore((s) => s.shuffle);
  const repeat = useAppStore((s) => s.repeat);

  const rootRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  /* Geometría de la banda visible (entre cabecera y controles):
     con ResizeObserver para centrar la línea activa en cualquier giro/tamaño.
     Los valores 0 iniciales desactivan el centrado hasta medir. */
  const [band, setBand] = useState({
    headerH: 0,
    controlsH: 0,
    rootH: 0,
    rootW: 0,
  });
  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    const header = headerRef.current;
    const controls = controlsRef.current;
    if (!root || !header || !controls) return;
    const measure = () => {
      setBand({
        headerH: header.offsetHeight,
        controlsH: controls.offsetHeight,
        rootH: root.clientHeight,
        rootW: root.clientWidth,
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    ro.observe(header);
    ro.observe(controls);
    return () => ro.disconnect();
  }, [open]);

  /* Posición (desde arriba) donde debe quedar el BORDE SUPERIOR de la línea
     activa: la calcula LyricsView con la banda + el alto real de línea. */

  /* Preferencia del sistema por menos movimiento (suscripción externa) */
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false
  );

  /* Arte de fondo por nuestro proxy (mismo origen → canvas WebGL limpio).
     El valor mostrado se deriva: sin portada → cadena vacía. */
  const artSrc = current?.artwork ?? "";
  const [bgArt, setBgArt] = useState<string>("");
  useEffect(() => {
    if (!artSrc) return;
    let cancelled = false;
    /* Fondo a pantalla completa: pide la portada en ALTA resolución (los
       CDN la codifican en la propia URL) con respaldo a la original. */
    const hi = proxiedImg(hiResImg(artSrc));
    const normal = proxiedImg(artSrc);
    let stage = 0;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setBgArt(img.src);
    };
    img.onerror = () => {
      if (cancelled) return;
      if (stage === 0) {
        stage = 1;
        img.src = normal;
      } else {
        setBgArt(artSrc);
      }
    };
    img.src = hi;
    return () => {
      cancelled = true;
    };
  }, [artSrc]);
  const bgSrc = artSrc ? bgArt : "";

  /* Los paneles (cabecera y controles) usan cristal básico:
     backdrop-blur directo, ligero en cualquier dispositivo. */

  /* Escape para cerrar — salvo si la cola (z-[80]) está abierta ENCIMA
     de las letras (z-[70]): entonces Escape solo cierra esa capa.
     Fase CAPTURA por lo mismo que en now-playing.tsx: correr ANTES de
     que Radix cierre la hoja de cola (document, bubble) y el estado de
     la pila aún sea el real. */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (useAppStore.getState().queueOpen) return;
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, setOpen]);

  const st = useAppStore.getState;
  const showPlayState = buffering ? "loading" : playing ? "playing" : "paused";

  return (
    <AnimatePresence>
      {open && current ? (
        <motion.div
          ref={rootRef}
          role="dialog"
          aria-label={`Letras de ${current.title}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.28, ease: "easeOut" }}
          className="fixed inset-0 z-[70] overflow-hidden bg-black text-zinc-100"
        >
          {/* Fondo: portada ampliada y desenfocada */}
          {bgSrc ? (
            <img
              src={bgSrc}
              alt=""
              aria-hidden
              className="absolute inset-0 h-full w-full scale-125 object-cover blur-[72px] brightness-[0.42] saturate-[1.35]"
            />
          ) : null}
          <div
            aria-hidden
            className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/25 to-black/75"
          />

          {/* Cabecera (panel de cristal: data-glass aplica el blur
              básico de globals.css; el tinte claro lo da bg-white/[0.03]). */}
          <div
            ref={headerRef}
            data-glass
            className="absolute inset-x-0 top-0 z-10 bg-white/[0.03]"
          >
            <div className="mx-auto flex max-w-5xl items-center gap-4 px-5 py-4 md:px-8">
              {current.artwork ? (
                <HiResImg
                  src={current.artwork}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-lg object-cover shadow-lg"
                />
              ) : null}
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-sm font-bold text-white md:text-base"
                  title={current.title}
                >
                  {current.title}
                </p>
                {/* Artista → su página · álbum → su página (se cierra el
                    overlay primero, como hace la vista Reproduciendo). */}
                <div className="flex min-w-0 items-center gap-1.5 text-xs text-white/60 md:text-sm">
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
                    className="min-w-0 max-w-[55%] truncate text-left transition hover:text-white hover:underline"
                    title={current.artist}
                  >
                    {current.artist}
                  </button>
                  {current.album && current.albumId ? (
                    <>
                      <span className="shrink-0 opacity-60">·</span>
                      <button
                        type="button"
                        onClick={() => {
                          if (!current.albumId) return;
                          setOpen(false);
                          nav({ t: "album", id: current.albumId });
                        }}
                        className="min-w-0 max-w-[45%] truncate text-left transition hover:text-white hover:underline"
                        title={current.album}
                      >
                        {current.album}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar letras"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/80 transition hover:bg-white/[0.12] hover:text-white"
              >
                <ChevronDown size={20} />
              </button>
            </div>
          </div>

          {/* Letras: a pantalla completa para que las líneas pasen por debajo
              del cristal (refracción) y el gesto de scroll llegue a toda la
              superficie. am-lyrics gestiona su propio scroll y animación.
              lyrics-fade: desvanece el texto ~64px antes de los filos de la
              pantalla — la entrada del backdrop-filter termina en el borde
              del viewport y el texto nítido junto al filo se veía sin blur. */}
          <div className="lyrics-fade absolute inset-0 z-[5]">
            <LyricsView
              key={current.id}
              track={current}
              duration={duration}
              band={band}
            />
          </div>

          {/* Controles (panel de cristal, mismo tratamiento que la
              cabecera: blur básico + tinte claro propio). */}
          <div
            ref={controlsRef}
            data-glass
            className="absolute inset-x-0 bottom-0 z-10 bg-white/[0.03]"
          >
            <div className="mx-auto w-full max-w-3xl px-5 py-4 pb-[max(env(safe-area-inset-bottom),16px)] md:px-8">
              {/* Progreso: scrub local (ProgressRow) — el pulgar ya no
                  rebota con los timeupdate durante el arrastre */}
              <ProgressRow variant="lyrics" className="mb-3" />

              {/* Transporte centrado: el corazón se quitó a petición —
                  hueco neutro a ambos lados para mantener el centrado. */}
              <div className="flex items-center justify-between gap-4">
                <span className="h-9 w-9 shrink-0" aria-hidden />

                <div className="flex items-center gap-2 md:gap-3">
                  <button
                    type="button"
                    aria-label="Aleatorio"
                    title="Aleatorio"
                    onClick={() => st().toggleShuffle()}
                    className={cn(
                      "rounded-full p-2.5 transition hover:scale-105",
                      shuffle ? "text-white" : "text-white/55 hover:text-white"
                    )}
                  >
                    <Shuffle size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label="Anterior"
                    title="Anterior"
                    onClick={() => st().prev()}
                    className="rounded-full p-2.5 text-white/85 transition hover:scale-105 hover:text-white"
                  >
                    <SkipBack size={22} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    aria-label={playing ? "Pausar" : "Reproducir"}
                    title={playing ? "Pausar" : "Reproducir"}
                    onClick={() => st().togglePlay()}
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-black shadow-lg transition hover:scale-[1.06] active:scale-95"
                  >
                    {showPlayState === "loading" ? (
                      <Loader2 size={20} className="animate-spin" />
                    ) : showPlayState === "playing" ? (
                      <Pause size={21} fill="currentColor" />
                    ) : (
                      <Play size={21} fill="currentColor" className="translate-x-[1px]" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Siguiente"
                    title="Siguiente"
                    onClick={() => st().next()}
                    className="rounded-full p-2.5 text-white/85 transition hover:scale-105 hover:text-white"
                  >
                    <SkipForward size={22} fill="currentColor" />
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
                    title={
                      repeat === "one"
                        ? "Repetir una"
                        : repeat === "all"
                          ? "Repetir todo"
                          : "Repetir desactivado"
                    }
                    onClick={() => st().cycleRepeat()}
                    className={cn(
                      "rounded-full p-2.5 transition hover:scale-105",
                      repeat !== "off" ? "text-white" : "text-white/55 hover:text-white"
                    )}
                  >
                    {repeat === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
                  </button>
                </div>

                {/* Equilibrador visual para centrar el transporte */}
                <span className="h-9 w-9 shrink-0" aria-hidden />
              </div>
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
