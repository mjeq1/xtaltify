"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "framer-motion";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { useAudioEngine } from "@/hooks/use-audio-engine";
import type { View } from "@/components/mono/nav";
import { Sidebar } from "@/components/mono/sidebar";
import { MobileNav } from "@/components/mono/mobile-nav";
import { PlayerBar } from "@/components/mono/player-bar";
import { NowPlaying } from "@/components/mono/now-playing";
import { QueueSheet } from "@/components/mono/queue-sheet";
import { LyricsOverlay, preloadLyrics } from "@/components/mono/lyrics-overlay";
import { CreatePlaylistDialog } from "@/components/mono/create-playlist";
import { HomeView } from "@/components/mono/views/home";
import { SearchView } from "@/components/mono/views/search";
import { AlbumView } from "@/components/mono/views/album";
import { ArtistView } from "@/components/mono/views/artist";
import { LibraryView } from "@/components/mono/views/library";
import { PlaylistView } from "@/components/mono/views/playlist";
import { AboutView } from "@/components/mono/views/about";

/* ───────── Pestañas raíz: se recorren deslizando el contenido ─────────
   El orden es el mismo que la barra inferior: Inicio → Buscar → Me gusta
   → Playlists → Acerca de. Deslizar a la izquierda avanza, a la derecha
   retrocede. */
const ROOT_TABS: View[] = [
  { t: "home" },
  { t: "search" },
  { t: "library", tab: "likes" },
  { t: "library", tab: "playlists" },
  { t: "about" },
];

function tabIndexOf(v: View): number {
  switch (v.t) {
    case "home":
      return 0;
    case "search":
      return 1;
    case "library":
      return v.tab === "playlists" ? 3 : 2;
    case "about":
      return 4;
    default:
      return -1; // vista de detalle (álbum, artista, playlist)
  }
}

/** Índice de la píldora: las vistas de detalle apuntan a su pestaña padre. */
function pillIndexOf(v: View): number {
  const i = tabIndexOf(v);
  if (i >= 0) return i;
  return v.t === "playlist" ? 3 : 0;
}

/** ¿El gesto empieza sobre un carrusel horizontal? Entonces el carrusel
 *  se queda con el gesto y la página no debe deslizarse. */
function insideHorizontalScroller(target: EventTarget | null, root: HTMLElement | null): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== root) {
    if (el instanceof HTMLElement) {
      const style = window.getComputedStyle(el);
      const scrolls =
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        el.scrollWidth > el.clientWidth + 2;
      if (scrolls) return true;
    }
    el = el.parentElement;
  }
  return false;
}

type NavMode = { swipe: boolean; dir: number };

export default function XtaltifyApp() {
  useAudioEngine();

  /* Historial de navegación atómico: history y pos siempre consistentes */
  const [navState, setNavState] = useState<{
    history: View[];
    pos: number;
  }>({ history: [{ t: "home" }], pos: 0 });
  const view =
    navState.history[navState.pos] ??
    navState.history[navState.history.length - 1];
  const [query, setQuery] = useState("");
  const mainRef = useRef<HTMLElement | null>(null);
  const reducedMotion = useReducedMotion();

  /* Modo de la última navegación: "swipe" anima el deslizamiento
     direccional; el resto usa el fundido habitual. */
  const [navMode, setNavMode] = useState<NavMode>({ swipe: false, dir: 0 });
  const navModeRef = useRef(navMode);
  const applyMode = useCallback((m: NavMode) => {
    navModeRef.current = m;
    setNavMode(m);
  }, []);

  /* Rehidrata la biblioteca guardada (likes, playlists, volumen…). */
  useEffect(() => {
    void useAppStore.persist.rehydrate();
  }, []);

  /* ── Bloqueo de copia ──
     El CSS (user-select: none) ya impide seleccionar; aquí se cortan
     además copiar, cortar, el menú contextual (clic derecho) y el
     arrastre de imágenes. Los campos de texto quedan fuera para poder
     escribir, pegar y usar su menú con normalidad. */
  useEffect(() => {
    const isTextField = (t: EventTarget | null) => {
      const el = t instanceof HTMLElement ? t : null;
      return (
        !!el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable)
      );
    };
    const block = (e: Event) => {
      if (isTextField(e.target)) return;
      e.preventDefault();
    };
    const blockDrag = (e: DragEvent) => e.preventDefault();
    document.addEventListener("copy", block);
    document.addEventListener("cut", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("dragstart", blockDrag);
    return () => {
      document.removeEventListener("copy", block);
      document.removeEventListener("cut", block);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("dragstart", blockDrag);
    };
  }, []);

  /* ── Precalienta las vistas de letras ──
     En cuanto hay reproducción se descargan el bundle de am-lyrics y
     (en iOS) el módulo WebGL del cristal líquido: la PRIMERA apertura
     del overlay de letras ya no muestra la versión simple de respaldo
     mientras cargaban los módulos. */
  useEffect(() => {
    const preload = () => {
      preloadLyrics();
    };
    const st = useAppStore.getState();
    if (st.queue[st.index]) preload();
    const unsub = useAppStore.subscribe((s, prev) => {
      const cur = s.queue[s.index];
      if (cur && cur !== prev.queue[prev.index]) preload();
    });
    return unsub;
  }, []);

  /* Callbacks estables: actualizadores atómicos, sin closures obsoletos */
  const applyView = useCallback((v: View) => {
    setNavState((s) => ({
      history: [...s.history.slice(0, s.pos + 1), v],
      pos: s.pos + 1,
    }));
  }, []);

  const nav = useCallback(
    (v: View) => {
      applyMode({ swipe: false, dir: 0 });
      applyView(v);
    },
    [applyMode, applyView]
  );

  const goBack = useCallback(
    (mode: NavMode = { swipe: false, dir: 0 }) => {
      applyMode(mode);
      setNavState((s) => ({ ...s, pos: Math.max(s.pos - 1, 0) }));
    },
    [applyMode]
  );

  const back = useCallback(() => goBack(), [goBack]);
  const forward = useCallback(() => {
    applyMode({ swipe: false, dir: 0 });
    setNavState((s) => ({
      ...s,
      pos: Math.min(s.pos + 1, s.history.length - 1),
    }));
  }, [applyMode]);

  /* Scroll al top en cada cambio de vista. Con swipe se retrasa hasta que
     la vista saliente terminó su animación (si no, salta a mitad del gesto). */
  useEffect(() => {
    if (navModeRef.current.swipe) {
      const id = window.setTimeout(
        () => mainRef.current?.scrollTo({ top: 0 }),
        200
      );
      return () => window.clearTimeout(id);
    }
    mainRef.current?.scrollTo({ top: 0 });
  }, [navState.pos]);

  /* El tab interno de la biblioteca SÍ forma parte de la clave para que
     deslizar entre "Me gusta" y "Playlists" remonte y anime la vista. */
  const viewKey = `${view.t}-${
    "id" in view ? (view as { id: string }).id : ""
  }-${"name" in view ? (view as { name: string }).name : ""}-${
    "tab" in view ? ((view as { tab?: string }).tab ?? "") : ""
  }`;

  /* Ancho del área de contenido: lo usan las variantes de transición
     (no se puede leer el ref durante el render). */
  const [containerW, setContainerW] = useState(0);
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const measure = () => setContainerW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ───────── Gesto: deslizar entre pestañas ─────────
     dragX sigue el dedo (sin re-render, via MotionValue) y al soltar:
     commit → la vista sale en la dirección del gesto y la nueva entra
     desde el lado contrario; cancel → rebota al centro. */
  const dragX = useMotionValue(0);
  const swipe = useRef({
    active: false,
    locked: null as null | "h" | "v",
    x0: 0,
    y0: 0,
    t0: 0,
    dx: 0,
    mode: null as null | "tabs" | "back",
  });

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      const t = e.touches[0];
      const s = swipe.current;
      s.active = false;
      s.locked = null;
      s.x0 = t.clientX;
      s.y0 = t.clientY;
      s.t0 = Date.now();
      s.dx = 0;
      s.mode = null;

      if (insideHorizontalScroller(e.target, mainRef.current)) return;

      const idx = tabIndexOf(view);
      if (idx >= 0) {
        s.mode = "tabs";
        s.active = true;
      } else if (t.clientX <= 32 && navState.pos > 0) {
        /* Vista de detalle: solo el borde izquierdo (estilo iOS) vuelve atrás.
           Los eventos touch ya implican pantalla táctil. */
        s.mode = "back";
        s.active = true;
      }
    },
    [view, navState.pos]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      const s = swipe.current;
      if (!s.active) return;
      const t = e.touches[0];
      const dx = t.clientX - s.x0;
      const dy = t.clientY - s.y0;

      if (s.locked === null) {
        if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.3) {
          s.locked = "h";
          dragX.stop();
        } else if (Math.abs(dy) > 14) {
          s.locked = "v";
          return;
        } else {
          return;
        }
      }
      if (s.locked !== "h") return;

      s.dx = dx;
      const W = mainRef.current?.clientWidth ?? 0;
      if (s.mode === "back") {
        /* Solo se puede volver (deslizar a la derecha), con resistencia */
        dragX.set(Math.max(0, Math.min(dx, W)) * 0.55);
        return;
      }
      /* Pestañas: si no hay destino en esa dirección, banda elástica */
      const idx = tabIndexOf(view);
      const goingNext = dx < 0;
      const hasTarget =
        (goingNext && idx < ROOT_TABS.length - 1) || (!goingNext && idx > 0);
      const resisted = hasTarget ? dx * 0.55 : dx * 0.16;
      const clamped = Math.max(-W * 0.45, Math.min(W * 0.45, resisted));
      dragX.set(clamped);
    },
    [dragX, view]
  );

  const finishSwipe = useCallback(
    (canceled: boolean) => {
      const s = swipe.current;
      const wasH = s.locked === "h";
      const dx = s.dx;
      const dt = Math.max(1, Date.now() - s.t0);
      const velocity = dx / dt; // px/ms
      s.active = false;
      s.locked = null;
      s.dx = 0;
      /* Sin bloqueo horizontal no se toca dragX: podría cortar una
         animación de entrada en curso (un toque simple, por ejemplo). */
      if (!wasH) return;

      const W = mainRef.current?.clientWidth ?? 1;
      const dir = dx < 0 ? 1 : -1; // 1 = siguiente, -1 = anterior

      if (s.mode === "back") {
        const commit =
          !canceled && (dx > W * 0.25 || (velocity > 0.55 && dx > 48));
        if (commit) {
          if (reducedMotion) {
            goBack({ swipe: false, dir: 0 });
            dragX.set(0);
          } else {
            goBack({ swipe: true, dir: -1 });
            /* la vista saliente continúa el gesto hacia la derecha */
            animate(dragX, W * 1.05, { duration: 0.22, ease: [0.5, 0, 0.9, 1] });
          }
        } else {
          animate(dragX, 0, { duration: 0.32, ease: [0.22, 0.9, 0.3, 1] });
        }
        return;
      }

      const idx = tabIndexOf(view);
      const targetIdx = idx + dir;
      const hasTarget = targetIdx >= 0 && targetIdx < ROOT_TABS.length;
      const commit =
        !canceled &&
        hasTarget &&
        (Math.abs(dx) > W * 0.22 || (Math.abs(velocity) > 0.55 && Math.abs(dx) > 48));

      if (commit && !reducedMotion) {
        applyMode({ swipe: true, dir });
        applyView(ROOT_TABS[targetIdx]);
        /* la vista saliente sigue el gesto; la nueva entra desde el lado contrario */
        animate(dragX, dir * W * -1.05, {
          duration: 0.22,
          ease: [0.5, 0, 0.9, 1],
        });
      } else {
        if (commit && reducedMotion) {
          applyMode({ swipe: false, dir: 0 });
          applyView(ROOT_TABS[targetIdx]);
        }
        animate(dragX, 0, { duration: 0.32, ease: [0.22, 0.9, 0.3, 1] });
      }
    },
    [animate, applyMode, applyView, dragX, goBack, reducedMotion, view]
  );

  /* Variantes de transición: swipe → deslizamiento direccional;
     navegación normal → fundido vertical suave. */
  const slideW = Math.max(containerW, 320);
  const variants = {
    enter: (m: NavMode) =>
      m.swipe && !reducedMotion
        ? { x: m.dir * slideW * 0.3, opacity: 0 }
        : { opacity: 0, y: 10 },
    center: { x: 0, opacity: 1, y: 0 },
    exit: (m: NavMode) =>
      m.swipe && !reducedMotion
        ? {
            x: m.dir * slideW * -1,
            opacity: 0,
            transition: { duration: 0.2, ease: [0.5, 0, 0.9, 1] as const },
          }
        : { opacity: 0, y: -6 },
  };

  return (
    <div className="app-ambient relative flex h-dvh flex-col overflow-hidden text-zinc-100">
      {/* Móvil: la app es full-bleed; escritorio: paneles de cristal con gap */}
      <div className="relative flex min-h-0 flex-1 md:gap-2 md:p-2">
        <Sidebar current={view} nav={nav} />

        {/* El reproductor y la nav flotan sobre este contenedor: el
            contenido se desliza por debajo del cristal */}
        <div className="relative min-w-0 flex-1">
          {/* pan-y en <main>: el navegador se queda el scroll vertical; el
              gesto horizontal llega entero a nuestro manejador sin que lo
              cancele o lo tome como scroll. */}
          <main
            ref={mainRef}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={() => finishSwipe(false)}
            onTouchCancel={() => finishSwipe(true)}
            className="h-full touch-pan-y overflow-y-auto pb-[calc(env(safe-area-inset-bottom)+13.5rem)] md:rounded-2xl md:border md:border-white/[0.06] md:bg-white/[0.025] md:pb-44"
          >
            {/* Barra superior: marca en móvil + flechas de navegación */}
            <div className="sticky top-0 z-30 bg-gradient-to-b from-black via-black/85 to-transparent px-5 pt-[max(env(safe-area-inset-top),0.6rem)] pb-3.5 sm:px-8 md:pt-3">
              <div className="flex items-center gap-3">
                <div className="flex min-w-0 items-center gap-2 md:hidden">
                  <img
                    src="/xtaltify.png"
                    alt=""
                    className="h-6 w-6 shrink-0 rounded-md object-cover"
                  />
                  <span className="truncate text-base font-black tracking-tight text-white">
                    xtaltify
                  </span>
                </div>
                <div className="glass ml-auto flex items-center gap-1 rounded-full p-1">
                  <button
                    type="button"
                    aria-label="Atrás"
                    onClick={back}
                    disabled={navState.pos === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-white transition enabled:hover:bg-white/10 disabled:opacity-30"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label="Adelante"
                    onClick={forward}
                    disabled={navState.pos >= navState.history.length - 1}
                    className="flex h-9 w-9 items-center justify-center rounded-full text-white transition enabled:hover:bg-white/10 disabled:opacity-30"
                  >
                    <ArrowRight size={18} />
                  </button>
                </div>
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false} custom={navMode}>
              <motion.div
                key={viewKey}
                custom={navMode}
                style={{ x: dragX }}
                variants={variants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.22, ease: "easeOut" }}
              >
                {view.t === "home" ? <HomeView nav={nav} /> : null}
                {view.t === "search" ? (
                  <SearchView query={query} setQuery={setQuery} nav={nav} />
                ) : null}
                {view.t === "album" ? <AlbumView id={view.id} nav={nav} /> : null}
                {view.t === "artist" ? (
                  <ArtistView id={view.id} name={view.name} nav={nav} />
                ) : null}
                {view.t === "library" ? (
                  <LibraryView initialTab={view.tab} nav={nav} />
                ) : null}
                {view.t === "playlist" ? (
                  <PlaylistView id={view.id} nav={nav} />
                ) : null}
                {view.t === "about" ? <AboutView /> : null}
              </motion.div>
            </AnimatePresence>
          </main>

          <PlayerBar nav={nav} />
        </div>
      </div>

      <MobileNav
        index={pillIndexOf(view)}
        onSelect={(i) => {
          /* Tocar una pestaña también desliza el contenido en su dirección */
          const dir = Math.sign(i - pillIndexOf(view));
          applyMode(dir !== 0 ? { swipe: true, dir } : { swipe: false, dir: 0 });
          applyView(ROOT_TABS[i]);
        }}
      />

      {/* Overlays globales */}
      <NowPlaying nav={nav} />
      <LyricsOverlay nav={nav} />
      <QueueSheet />
      <CreatePlaylistDialog />
    </div>
  );
}
