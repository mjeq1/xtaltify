"use client";

import { useRef } from "react";
import {
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
} from "framer-motion";
import { Heart, Home, Info, ListMusic, Search } from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { icon: Home, label: "Inicio" },
  { icon: Search, label: "Buscar" },
  { icon: Heart, label: "Me gusta" },
  { icon: ListMusic, label: "Playlists" },
  { icon: Info, label: "Acerca de" },
] as const;

/**
 * Barra inferior de cristal líquido con píldora deslizante:
 * - La píldora activa se desliza entre pestañas (animación de muelle).
 * - La propia barra se puede arrastrar horizontalmente para cambiar de
 *   pestaña, igual que deslizar el contenido.
 */
export function MobileNav({
  index,
  onSelect,
}: {
  index: number;
  onSelect: (i: number) => void;
}) {
  const reducedMotion = useReducedMotion();
  /* Desplazamiento horizontal de la píldora mientras se arrastra la barra */
  const pillDrag = useMotionValue(0);
  const gesture = useRef({
    x0: 0,
    y0: 0,
    t0: 0,
    dx: 0,
    locked: null as null | "h" | "v",
  });
  const suppressClick = useRef(false);

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    const g = gesture.current;
    g.x0 = t.clientX;
    g.y0 = t.clientY;
    g.t0 = Date.now();
    g.dx = 0;
    g.locked = null;
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const g = gesture.current;
    const t = e.touches[0];
    const dx = t.clientX - g.x0;
    const dy = t.clientY - g.y0;
    if (g.locked === null) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        g.locked = "h";
        pillDrag.stop();
      } else if (Math.abs(dy) > 10) {
        g.locked = "v";
        return;
      } else {
        return;
      }
    }
    if (g.locked !== "h") return;
    g.dx = dx;
    /* resistencia: la píldora persigue el dedo sin salir de su carril */
    pillDrag.set(dx * 0.3);
  };

  const onTouchEnd = () => {
    const g = gesture.current;
    if (g.locked === "h") {
      const dt = Math.max(1, Date.now() - g.t0);
      const velocity = g.dx / dt; // px/ms
      const step = g.dx < 0 ? 1 : -1;
      const next = Math.min(ITEMS.length - 1, Math.max(0, index + step));
      const commit =
        Math.abs(g.dx) > 56 || (Math.abs(velocity) > 0.45 && Math.abs(g.dx) > 24);
      if (commit && next !== index) {
        onSelect(next);
        suppressClick.current = true;
        window.setTimeout(() => (suppressClick.current = false), 350);
      }
      animate(pillDrag, 0, { duration: 0.32, ease: [0.22, 0.9, 0.3, 1] });
    }
    g.locked = null;
    g.dx = 0;
  };

  return (
    <nav
      aria-label="Navegación principal"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:hidden"
    >
      {/* touch-none en la barra: sin esto el navegador puede robarse el
          gesto (scroll u overscroll) y cancelar el touchmove antes de que
          se detecte el arrastre horizontal de la píldora. */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        className="glass pointer-events-auto relative grid w-full max-w-sm touch-none grid-cols-5 rounded-full p-1.5"
      >
        {/* Píldora de cristal deslizante: 1 slot exacto (20% menos padding) */}
        <motion.span
          aria-hidden
          className="absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem)/5)]"
          animate={{ x: `${index * 100}%` }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: "spring", stiffness: 520, damping: 44 }
          }
        >
          <motion.span
            className="block h-full w-full rounded-full bg-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]"
            style={{ x: pillDrag }}
          />
        </motion.span>

        {ITEMS.map((item, i) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                if (suppressClick.current) return;
                onSelect(i);
              }}
              aria-current={i === index ? "page" : undefined}
              className={cn(
                "relative z-10 flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1 text-[10px] font-semibold transition",
                i === index
                  ? "text-white"
                  : "text-zinc-400 active:bg-white/10"
              )}
            >
              <Icon size={20} />
              {item.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
