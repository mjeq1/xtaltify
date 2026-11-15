"use client";

import { useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/lib/store";
import { fmtTime } from "@/components/mono/track-list";

/**
 * Fila de progreso (tiempo · slider · duración) con scrub local.
 *
 * La duración la publica SOLO el motor de audio (medida del stream real
 * y validada contra el catálogo): aquí no se inventa nada. Si el motor
 * aún no tiene una duración fiable (0), el total se oculta ("–:––") y
 * el slider queda inerte — antes se mostraba un "0:30" de la nada o,
 * peor, la duración basura que reportaban algunas instancias.
 *
 * Mientras se arrastra, el pulgar y el tiempo transcurrido muestran la
 * posición del dedo y el seek se hace UNA sola vez al soltar
 * (onValueCommit). Antes se lanzaba un seek por cada movimiento del
 * arrastre y el `timeupdate` del stream remoto (que mientras el seek
 * está en vuelo sigue reportando la posición ANTERIOR) devolvía el
 * pulgar hacia atrás: era el parpadeo del slider.
 */
export function ProgressRow({
  variant = "full",
  className,
}: {
  /** "full": vista Reproduciendo (franja táctil XXL) · "mobile": barra
   *  del reproductor en móvil · "desktop": barra en escritorio ·
   *  "lyrics": panel de controles de la vista de letras */
  variant?: "full" | "mobile" | "desktop" | "lyrics";
  className?: string;
}) {
  const progress = useAppStore((s) => s.progress);
  const duration = useAppStore((s) => s.duration);
  const [scrub, setScrub] = useState<number | null>(null);

  /* ── El scrub local SOLO existe con el dedo/puntero ABAJO ──

     Radix dispara el commit de TECLADO (onValueCommit) ANTES que el
     cambio (onValueChange): si el scrub se fijaba en cada cambio, tras
     usar las flechas el último onValueChange re-ponía scrub y la
     etiqueta/pulgar quedaban CONGELADOS en ese valor (no seguían a la
     canción) hasta el próximo arrastre. Con este testigo, el scrub
     únicamente vive mientras dura el gesto de arrastre real. */
  const dragging = useRef(false);
  const beginDrag = () => {
    dragging.current = true;
  };
  const endDrag = () => {
    dragging.current = false;
  };

  /* Duración fiable = la que midió el motor del stream real. 0 →
     desconocida: se muestra el tiempo transcurrido (real, del reloj del
     audio) pero NO un total inventado. */
  const known = duration > 0;
  const max = known ? duration : 1;
  const shown = scrub !== null
    ? known
      ? Math.min(scrub, max)
      : 0
    : known
      ? Math.min(progress, max)
      : progress;

  const gapCls =
    variant === "mobile"
      ? "gap-2.5"
      : variant === "desktop"
        ? "gap-2"
        : variant === "full"
          ? "gap-2.5"
          : "gap-3";
  const labelCls =
    variant === "mobile"
      ? "w-8 shrink-0 text-[10px] font-medium tabular-nums text-zinc-400"
      : variant === "desktop"
        ? "w-9 shrink-0 text-[11px] tabular-nums text-zinc-400"
        : variant === "full"
          ? "w-10 shrink-0 text-[11px] font-medium tabular-nums text-white/70"
          : "w-10 shrink-0 text-[11px] tabular-nums text-white/60";

  return (
    <div className={cn("flex w-full items-center", gapCls, className)}>
      <span className={cn(labelCls, "text-right")}>{fmtTime(shown)}</span>
      {known ? (
        <Slider
          value={[shown]}
          max={max}
          step={0.1}
          onPointerDown={beginDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onValueChange={(v) => {
            if (dragging.current) setScrub(v[0] ?? 0);
          }}
          onValueCommit={(v) => {
            dragging.current = false;
            setScrub(null);
            useAppStore.getState().seek(v[0] ?? 0);
          }}
          aria-label="Progreso de la canción"
          className={cn(
            "cursor-pointer",
            variant === "mobile" && "slider-thin h-9 flex-1",
            variant === "full" && "slider-full h-12 flex-1",
            variant === "desktop" && "flex-1",
            variant === "lyrics" && "slider-full h-12 flex-1"
          )}
        />
      ) : (
        /* Sin duración fiable: barra neutra (pista fina, sin pulgar, sin
           timestamps falsos). El tiempo transcurrido sigue siendo real. */
        <div
          aria-hidden
          className={cn(
            "h-1.5 flex-1 self-center overflow-hidden rounded-full bg-white/[0.14]",
            variant === "mobile" && "h-[5px]"
          )}
        />
      )}
      <span className={cn(labelCls, "text-left")}>
        {known ? fmtTime(max) : "–:––"}
      </span>
    </div>
  );
}
