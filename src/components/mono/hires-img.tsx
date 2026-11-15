"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { directImg, hiResImg, isVideoThumbUrl, proxiedImg } from "@/lib/img";
import { cn } from "@/lib/utils";

/* useLayoutEffect no existe en el servidor (Next prerenderiza los
   componentes cliente): en SSR se degrada a useEffect sin warning. */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/* GIF 1×1 TRANSPARENTE. La carga de un data URI siempre tiene éxito
   (no toca la red): es el src TERMINAL cuando toda la cadena de
   respaldo falla. Sin esto el <img> queda en estado roto y iOS pinta
   su "?" ENCIMA del fondo del elemento — el shimmer no lo tapa
   porque el glifo lo dibuja el motor, no el CSS. Con el píxel, el
   elemento queda "cargado" (transparente) y solo se ve el shimmer. */
const TRANSPARENT_PX =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/**
 * <img> de portada en ALTA resolución para usos grandes (fondo de letras,
 * cabeceras de álbum/artista/playlist) — y también para las filas de
 * listas: cualquier portada de la app pasa por aquí.
 *
 * Cadena de respaldo en onError:
 *   · Portadas normales (álbumes, avatares):
 *       1. CDN directo (hi-res): la vía rápida, sin intermediarios
 *       2. hi-res vía proxy same-origin (nuestro servidor baja del CDN)
 *       3. portada original vía proxy
 *       4. URL en crudo
 *   · Miniaturas de VÍDEO: primero el proxy (recorte cuadrado del
 *     servidor, sin bandas de relleno) y de respaldo la cruda.
 *
 * `px` pide al CDN exactamente ese lado en píxeles físicos (por defecto
 * 1080). Pásalo como tamañoDeRender × devicePixelRatio para que cada
 * píxel de la imagen sea un píxel físico de la pantalla: nitidez exacta
 * sin descargar resolución de más.
 *
 * Mientras carga (toda la cadena, incluidos los respaldos) lleva la
 * clase `img-loading`: un shimmer sutil definido en globals.css. La
 * portada pinta encima en cuanto llega y la clase se retira.
 *
 * Si TODA la cadena falla, el src termina en un píxel transparente:
 * el <img> no queda en estado roto (iOS pintaría su "?" encima del
 * fondo) y el shimmer queda como estado final limpio.
 */
export function HiResImg({
  src,
  alt = "",
  className,
  eager = false,
  px,
  style,
  "aria-hidden": ariaHidden,
}: {
  src: string;
  alt?: string;
  className?: string;
  /** true para precargar ya (fondo de letras); por defecto lazy */
  eager?: boolean;
  /** Lado en px físicos que se pide al CDN (por defecto 1080) */
  px?: number;
  /** Estilos inline (p. ej. tamaño medido) */
  style?: React.CSSProperties;
  /** Marcas decorativas (fondos) para lectores de pantalla */
  "aria-hidden"?: boolean | "true" | "false";
}) {
  /* Cadena de respaldo: directa → proxy hi-res → proxy → cruda.
     Las miniaturas de vídeo van primero al proxy (recorte cuadrado);
     el resto carga directo del CDN. Sin duplicados. */
  const chain = (
    isVideoThumbUrl(directImg(src))
      ? [proxiedImg(hiResImg(src, px)), proxiedImg(src), src]
      : [
          directImg(hiResImg(src, px)),
          proxiedImg(hiResImg(src, px)),
          proxiedImg(src),
          src,
        ]
  ).filter((v, i, a) => !!v && a.indexOf(v) === i);
  const primary = chain[0];

  /* ── Shimmer de carga ────────────────────────────────────────────── */
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  /* Cadena de respaldo AGOTADA. Ref (no state) porque se escribe y
     consulta dentro de handlers/efectos: el píxel transparente
     dispara un onLoad que NO debe quitar el shimmer. */
  const failedRef = useRef(false);

  /* El <img> se REUTILIZA al cambiar de canción/álbum (misma fila, otra
     portada): hay que volver a "cargando". Se hace DURANTE el render
     (patrón documentado de React para estado derivado de props) para que
     el shimmer salga en el primer fotograma del nuevo src, sin un
     fotograma intermedio con el estado viejo. */
  const prevSrcRef = useRef(primary);
  if (prevSrcRef.current !== primary) {
    prevSrcRef.current = primary;
    failedRef.current = false;
    setLoaded(false);
  }

  /* Dos casos que NINGÚN evento cubre porque ocurren antes de que
     React enganche los handlers (hidratación):
     a) Imagen de caché que ya terminó → su onLoad se perdió.
     b) Imagen ROTA antes de hidratar → su onError se perdió y iOS ya
        está pintando el "?". Se distingue de una lazy que aún no
        arrancó porque currentSrc está VACÍA hasta que la carga
        empieza; una rota tiene la URL fallida en currentSrc.
        Se CONTINÚA la cadena desde donde quedó (el proxy puede
        seguir funcionando) y solo al agotarla se pone el píxel. */
  useIsomorphicLayoutEffect(() => {
    const el = imgRef.current;
    if (!el || !el.complete) return;
    if (el.naturalWidth > 0) {
      if (!failedRef.current) setLoaded(true);
      return;
    }
    if (!el.currentSrc || el.src === TRANSPARENT_PX) return;
    const cur = el.getAttribute("src") ?? "";
    const next = chain[chain.indexOf(cur) + 1];
    if (next) {
      el.src = next;
    } else {
      failedRef.current = true;
      el.src = TRANSPARENT_PX;
    }
  }, [primary]);

  return (
    <img
      ref={imgRef}
      src={primary}
      alt={alt}
      aria-hidden={ariaHidden}
      /* img-loading va PRIMERO en cn(): twMerge no la toca (clase
         desconocida) y, al vivir fuera de @layer en globals.css, su
         fondo gana a cualquier bg-* del caller mientras carga. Al
         cargar, la clase desaparece y la portada pinta encima. */
      className={cn(!loaded && "img-loading", className)}
      style={style}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={(e) => {
        /* El píxel transparente también "carga": si la cadena falló,
           el shimmer se queda (failedRef) — eso es lo que evita el
           "?" de iOS. naturalWidth > 0 descarga cargas 0×0 px. */
        if (failedRef.current) return;
        if (e.currentTarget.naturalWidth > 0) setLoaded(true);
      }}
      onError={(e) => {
        const el = e.currentTarget;
        const cur = el.getAttribute("src") ?? "";
        const idx = chain.indexOf(cur);
        const next = chain[idx + 1];
        if (next) {
          el.src = next;
        } else {
          /* Cadena AGOTADA: píxel transparente para que el <img> no
             quede roto — iOS pintaría su "?" encima del shimmer. */
          failedRef.current = true;
          el.src = TRANSPARENT_PX;
        }
      }}
    />
  );
}
