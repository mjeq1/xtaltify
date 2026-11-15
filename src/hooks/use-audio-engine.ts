"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { HifiError, resolveStream } from "@/lib/hifi/client";
import { tracksProxyStreamUrl } from "@/lib/tracks/client";
import { ytmRetryStream } from "@/lib/ytm/client";
import { parseYtmId } from "@/lib/ytm/types";
import { registerAudio, useAppStore } from "@/lib/store";
import { isVideoThumbUrl, mediaSessionArtwork } from "@/lib/img";
import type { Track } from "@/lib/types";

/**
 * Motor de reproducción: crea DOS <audio> (doble búfer), los sincroniza
 * con el store, resuelve la URL del stream bajo demanda (instancias
 * hifi-api), registra Media Session (controles del sistema) y atajos de
 * teclado. Montar UNA sola vez, en la raíz de la app.
 *
 * ── Doble búfer (precarga real) ──
 * Un elemento (`curEl`) reproduce la pista actual; el otro (`idleEl`)
 * mantiene cargándose la SIGUIENTE pista de la cola. Al cambiar de
 * canción (evento `ended`, botón siguiente, salto automático por error)
 * los roles se INTERCAMBIAN si el inactivo ya tiene ese stream: la
 * nueva canción arranca al instante, sin esperar ni la resolución de la
 * URL ni el búfer inicial. El elemento que sale queda libre para
 * precargar la que viene.
 *
 * Antes solo se pre-resolvía la URL: el <audio> seguía pagando el búfer
 * inicial (1–3 s de silencio entre canciones con instancias lentas).
 */
/** Miniaturas de VÍDEO (directas de ytimg o envueltas en el proxy de
 *  Piped) usadas como portada: 16:9/4:3 con columnas de relleno de
 *  color horneadas a los lados — al recortarlas en cuadrado se ven
 *  “bordes de color” que no son de la portada. */

const coverCacheKey = (id: string) => `cover:${id}`;

/** Aplica la portada resuelta a la pista ACTUAL (si sigue siendo la
 *  misma) y refresca el Media Session para que el centro de control
 *  del SO también la muestre. */
function applyCover(track: Track, artwork: string) {
  const st = useAppStore.getState();
  const cur = st.queue[st.index];
  if (!cur || cur.id !== track.id || cur.artwork === artwork) return;
  st.upgradeArtwork(track.id, artwork);
  if (typeof navigator !== "undefined" && "mediaSession" in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: cur.title,
        artist: cur.artist,
        album: cur.album ?? "",
        artwork: mediaSessionArtwork(artwork),
      });
    } catch {
      /* MediaMetadata no disponible */
    }
  }
}

/** Resuelve (o recupera de caché) una portada CUADRADA en alta
 *  resolución cuando la pista usa una miniatura de vídeo. Fire-and-forget:
 *  nunca bloquea la reproducción; la UI se actualiza sola (reproductor,
 *  cola, mini-reproductor, centro de control). */
function upgradeCover(track: Track) {
  if (!track.artwork || !isVideoThumbUrl(track.artwork)) return;
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(coverCacheKey(track.id));
  } catch {
    /* almacenamiento no disponible */
  }
  if (cached === "1") return; // ya se buscó y no hay carátula mejor
  if (cached) {
    applyCover(track, cached);
    return;
  }
  const qs = new URLSearchParams({ title: track.title, artist: track.artist });
  if (track.album) qs.set("album", track.album);
  fetch(`/api/cover?${qs.toString()}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { artwork?: string | null } | null) => {
      const artwork = d?.artwork ?? null;
      try {
        localStorage.setItem(coverCacheKey(track.id), artwork ?? "1");
      } catch {
        /* caché llena o no disponible */
      }
      if (artwork) applyCover(track, artwork);
    })
    .catch(() => undefined);
}

export function useAudioEngine() {
  useEffect(() => {
    const elA = new Audio();
    const elB = new Audio();
    elA.preload = "auto";
    elB.preload = "auto";
    let curEl = elA;
    let idleEl = elB;
    registerAudio(curEl);

    const store = useAppStore;
    const initialVolume = store.getState().muted ? 0 : store.getState().volume;
    elA.volume = initialVolume;
    elB.volume = initialVolume;

    /* WAV PCM válido de ~2 ms de silencio (1 canal, 16 bits, 8 kHz,
       16 muestras) para desbloquear los <audio> en iOS. Los data-URI
       truncados disparan el evento `error` y con él toasts espurios
       de "No se pudo cargar el audio". */
    const SILENT_WAV =
      "data:audio/wav;base64,UklGRkQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==";

    let lastErrorToast = 0;
    let resolveToken = 0;
    /* Pistas ytm con un reintento en curso (evita bucles de onError) */
    const retryingTracks = new Set<string>();
    const isRetrying = (id: string) => retryingTracks.has(id);
    const markRetrying = (id: string) => {
      retryingTracks.add(id);
      setTimeout(() => retryingTracks.delete(id), 30_000);
    };
    const clearRetrying = (id: string) => retryingTracks.delete(id);

    /* URL que el motor asignó al elemento ACTIVO para la pista actual.
       Los eventos (timeupdate, loadedmetadata, ended…) que lleguen de un
       recurso ANTERIOR — o del elemento inactivo — se ignoran: antes,
       mientras la nueva pista resolvía su stream, la canción saliente
       seguía sonando y sus timeupdate escribían SU reloj en el progreso
       de la nueva — el timestamp "heredaba" (iba sumando) el de las
       canciones anteriores. */
    let activeSrc = "";
    const fromActiveSrc = () => curEl.src === activeSrc;
    const hasRealSrcEl = (el: HTMLAudioElement) =>
      !!el.src && el.src !== SILENT_WAV;
    const hasRealSrc = () => hasRealSrcEl(curEl);

    /* ── Precarga: armar el elemento inactivo ──
       Asignar el src (con preload="auto") hace que el navegador empiece
       a descargar/bufferizar YA la siguiente pista. Nunca load(): en
       iOS pierde el desbloqueo del elemento (ver onGesture).

       `armedUrl` recuerda la URL EXACTA con la que se armó: idleEl.src
       devuelve siempre la forma ABSOLUTA, así que comparar contra una
       URL relativa del catálogo nunca casaría y el src se re-asignaría
       (re-descarga) en cada prefetchNext. */
    let armedUrl = "";
    /* URLs cuya precarga falló hace poco: no se re-arman en bucle
       (una instancia que devuelva una URL muerta haría
       armar→error→resolver→armar… sin parar). 30 s de castigo. */
    const failedArms = new Set<string>();
    const absUrl = (u: string) => {
      try {
        return new URL(u, document.baseURI).href;
      } catch {
        return u;
      }
    };
    const armIdle = (url: string | null | undefined) => {
      if (!url || url === SILENT_WAV) return;
      if (armedUrl === url) return; // ya está armado con este stream
      if (failedArms.has(absUrl(url))) return; // acaba de fallar: no insistir
      idleEl.pause();
      idleEl.src = url;
      armedUrl = url;
    };
    /* Vuelve al estado "vacío" sin perder el desbloqueo de iOS: el wav
       silencioso no ocupa red y libera el búfer del stream anterior. */
    const disarmIdle = () => {
      armedUrl = "";
      if (idleEl.src === "" || idleEl.src === SILENT_WAV) return;
      idleEl.pause();
      idleEl.src = SILENT_WAV;
    };

    /* ── Intercambio de búfer ──
       Si el inactivo YA tiene cargándose exactamente el stream que la
       nueva pista necesita, los elementos intercambian roles: la nueva
       canción sale del búfer ya caliente. Si no, se carga en el activo
       (camino normal). En ambos casos activeSrc queda fijado desde la
       URL ABSOLUTA del elemento (una URL relativa del catálogo nunca
       igualaría curEl.src, que el DOM devuelve absoluta). */
    const adoptSrc = (url: string) => {
      if (armedUrl === url && hasRealSrcEl(idleEl)) {
        const old = curEl;
        curEl = idleEl;
        idleEl = old;
        armedUrl = ""; // el que entra ya no es una precarga
        /* El que sale queda pausado (el que entra nunca sonaba). */
        idleEl.pause();
        /* La vista de letras / visualizador leen el <audio> activo. */
        registerAudio(curEl);
        activeSrc = curEl.src;
        return;
      }
      curEl.src = url;
      activeSrc = curEl.src;
    };

    /* ── Duración honesta del slider ──
       Fuente de verdad en cascada:
        1. Duración REAL del stream (loadedmetadata/durationchange)
           cuando es sana y está de acuerdo con el catálogo.
        2. Si el stream CONTRADICE al catálogo (la canción de 2 min
           cuyo stream "dura" 7: la instancia sirvió audio de otro
           video o con la cabecera rota) → el catálogo manda: se
           muestra su duración y un guardián en onTime hace de `ended`
           al terminar la canción REAL. Antes de rendirse se reintenta
           UNA vez con otra URL de la misma pista.
        3. Streams webm/opus sin duración en cabecera reportan
           Infinity → NO se sondea (el seek "al final" que se probó
           dejaba la carga colgada para siempre): se conserva la
           duración del catálogo y el guardián del punto 2 corta si
           hace falta. */
    const MAX_SANE_DURATION = 12 * 60 * 60;
    const catalogDuration = (): number => {
      const st = store.getState();
      const track = st.queue[st.index];
      return track?.durationMs ? track.durationMs / 1000 : 0;
    };
    const contradicts = (real: number, meta: number) =>
      meta > 0 &&
      Math.abs(real - meta) > 30 &&
      Math.max(real, meta) / Math.min(real, meta) > 1.25;

    /* Pistas cuyo stream ya se reintentó por contradecir al catálogo
       (evita bucles si TODAS las URLs de la pista traen audio largo). */
    const durationRetried = new Set<string>();

    const applyRealDuration = (d: number) => {
      if (!fromActiveSrc()) return;
      if (!Number.isFinite(d) || d <= 0 || d > MAX_SANE_DURATION) return;
      const st = store.getState();
      const track = st.queue[st.index];
      const metaDur = track?.durationMs ? track.durationMs / 1000 : 0;
      if (metaDur <= 0 || !contradicts(d, metaDur)) {
        /* Sin catálogo o de acuerdo con él: la realidad manda. */
        st.setDuration(d);
        return;
      }
      /* El stream mide otra cosa que la canción (audio de otro video
         o cabecera rota de la instancia). Una sola vez: reintentar con
         otra URL (variante local= proxied u otra instancia). */
      const ytm = track ? parseYtmId(track.id) : null;
      if (track && ytm?.kind === "track" && !durationRetried.has(track.id)) {
        durationRetried.add(track.id);
        window.setTimeout(() => durationRetried.delete(track.id), 60_000);
        void ytmRetryStream(ytm.raw, curEl.src)
          .then((alt) => {
            const now = store.getState();
            const nowTrack = now.queue[now.index];
            if (!alt || !nowTrack || nowTrack.id !== track.id) return;
            nowTrack.streamUrl = alt.url;
            adoptSrc(alt.url);
            if (now.playing) void curEl.play().catch(() => undefined);
          })
          .catch(() => undefined);
        return;
      }
      /* Ya se reintentó o no es pista ytm: el catálogo es la verdad —
         el guardián de onTime avanzará la cola al final REAL. */
      st.setDuration(metaDur);
    };
    /* Saltos automáticos consecutivos por pistas irrecuperables: sin
       tope, una cola en bucle con todas las URLs muertas giraría
       para siempre. */
    let autoSkips = 0;

    /** Pista actual irrecuperable: si llegó por avance automático
     *  (cola sonando), salta a la siguiente en vez de dejar la cola
     *  muerta; si fue elección manual, se detiene con el aviso. */
    const failCurrent = (track: Track | undefined) => {
      const st = store.getState();
      const stillCurrent = !!track && st.queue[st.index]?.id === track.id;
      if (
        stillCurrent &&
        st.playing &&
        st.autoAdvance &&
        st.queue.length > 1 &&
        autoSkips < 3
      ) {
        autoSkips += 1;
        toast("Pista no disponible", {
          description: "Saltando a la siguiente…",
        });
        st.next(true);
        return;
      }
      autoSkips = 0;
      store.setState({ playing: false, buffering: false });
      const now = Date.now();
      if (now - lastErrorToast > 3000) {
        lastErrorToast = now;
        toast.error("No se pudo cargar el audio", {
          description:
            "Las fuentes de audio no responden desde tu red. Reintenta en unos minutos.",
        });
      }
    };

    /** play() con honestidad: si el navegador lo bloquea
     *  (NotAllowedError, típico de iOS cuando el play llega tras un
     *  await y no dentro del gesto), el estado "playing" sería una
     *  mentira (ecualizador animado sin sonido) — se pausa el estado
     *  para que el UI refleje la realidad. */
    const tryPlay = (token: number) => {
      void curEl.play().catch((err: unknown) => {
        if (
          (err as DOMException | null)?.name === "NotAllowedError" &&
          token === resolveToken
        ) {
          store.setState({ playing: false });
        }
      });
    };

    /* Info de calidad ya resuelta por id de pista: al avanzar la cola
       por el camino DIRECTO (URL cacheada en la pista por el prefetch),
       la etiqueta FLAC/Hi-Res del centro de control se restaura sin
       re-resolver nada. Tamaño acotado: sesiones largas no deben
       acumular entradas sin fin. */
    const resolvedInfo = new Map<
      string,
      { quality?: string; bitDepth?: number; sampleRate?: number }
    >();
    const rememberInfo = (
      id: string,
      info: { quality?: string; bitDepth?: number; sampleRate?: number }
    ) => {
      if (resolvedInfo.size > 200) resolvedInfo.clear();
      resolvedInfo.set(id, info);
    };

    /* Precalienta la pista que SIGUE en la cola: resuelve su URL si
       hace falta y la CARGA en el elemento inactivo (búfer caliente).

       CRÍTICO para el avance automático con el sitio en segundo plano
       (iOS): `ended` dispara `next()` → `ensureStream`. Si la siguiente
       pista no tenía URL, ese camino esperaba una resolución de red
       mientras NADA sonaba → iOS suspendía la página a mitad del await
       y la canción siguiente no arrancaba hasta volver a abrir el sitio.

       Con el prefetch resolviendo Y armando el búfer, `ended` → swap →
       play() es 100 % síncrono (sin red en el camino crítico) y la
       siguiente canción sale al instante. */
    const prefetchNext = () => {
      const st = store.getState();
      const nextTrack = st.queue[st.index + 1];
      if (!nextTrack) {
        /* Última de la cola: el inactivo suelta su búfer. */
        disarmIdle();
        return;
      }
      const direct = nextTrack.streamUrl ?? nextTrack.preview;
      if (direct) {
        armIdle(direct);
        return;
      }
      void resolveStream(nextTrack, st.quality)
        .then((resolved) => {
          /* La cola pudo cambiar mientras resolvía: solo se cachea si
             SIGUE siendo la siguiente de la actual. */
          const now = useAppStore.getState();
          if (now.queue[now.index + 1]?.id !== nextTrack.id) return;
          nextTrack.streamUrl = resolved.url;
          rememberInfo(nextTrack.id, {
            quality: resolved.quality,
            bitDepth: resolved.bitDepth,
            sampleRate: resolved.sampleRate,
          });
          armIdle(resolved.url);
        })
        .catch(() => undefined);
    };

    /* Resuelve el stream de la pista actual (bajo demanda) */
    const ensureStream = async (track: Track, wantPlay: boolean) => {
      const token = ++resolveToken;
      const quality = store.getState().quality;

      // Si la pista ya trae URL directa (resuelta y cacheada antes), úsala.
      // Info de calidad recordada (prefetch o reproducción anterior):
      // sin esto, el avance automático por camino directo dejaba la
      // etiqueta de calidad vacía hasta el próximo cambio manual.
      const direct = track.streamUrl ?? track.preview;
      if (direct) {
        adoptSrc(direct); // intercambia al búfer precargado si coincide
        store.getState().setStreamInfo(resolvedInfo.get(track.id) ?? null);
        if (wantPlay) tryPlay(token);
        prefetchNext();
        return;
      }

      store.setState({ buffering: true, streamInfo: null });
      try {
        const resolved = await resolveStream(track, quality);
        if (token !== resolveToken) return; // cambió de pista mientras resolvía
        adoptSrc(resolved.url);
        rememberInfo(track.id, {
          quality: resolved.quality,
          bitDepth: resolved.bitDepth,
          sampleRate: resolved.sampleRate,
        });
        store.getState().setStreamInfo({
          quality: resolved.quality,
          bitDepth: resolved.bitDepth,
          sampleRate: resolved.sampleRate,
        });
        // cachea en la pista para siguientes usos
        track.streamUrl = resolved.url;
        if (wantPlay) tryPlay(token);
        prefetchNext();
      } catch (err) {
        if (token !== resolveToken) return;
        failCurrent(track);
      }
    };

    /* Sincronización track / play / volumen */
    const unsub = store.subscribe((state, prev) => {
      const current = state.queue[state.index];
      const prevTrack = prev.queue[prev.index];

      /* Cambio de pista solo si cambia el ID (o la identidad con id
         distinto): upgradeArtwork sustituye el objeto de la pista que
         SUENA por otro nuevo con la carátula resuelta (mismo id) y, si
         esto contaba como cambio de pista, el motor pausaba y re-cargaba
         el stream de la canción ACTUAL (corte de audio + progreso a 0)
         cada vez que una portada se mejoraba a los ~2 s de empezar. */
      if (current !== prevTrack && current?.id !== prevTrack?.id) {
        if (current) {
          /* Corta INMEDIATAMENTE la pista saliente: antes seguía
             sonando (y reportando su reloj vía timeupdate) hasta que
             la nueva terminaba de resolver el stream — hasta 5 s de
             dos canciones a la vez y el progreso heredado.
             (El inactivo NO se toca: si tiene la siguiente pista
             precargada, es justamente el que va a entrar.) */
          if (!curEl.paused) curEl.pause();
          /* Invalida el recurso anterior: sus eventos tardíos ya no
             pueden tocar el progreso/duración de la nueva pista. */
          activeSrc = "";
          onTime.lastPrefetch = 0;
          store.getState().setStreamInfo(null);
          /* Duración provisional desde los metadatos del catálogo si
             existen; si no, 0 (desconocida): la UI no mostrará total
             hasta medir el stream real — nunca más el "0:30"
             inventado ni la duración de la pista anterior. */
          const metaDur = current.durationMs ? current.durationMs / 1000 : 0;
          store.setState({ duration: metaDur, progress: 0 });
          void ensureStream(current, state.playing);
          /* Portada cuadrada: si la pista trae una miniatura de vídeo,
             se sustituye por la carátula oficial (caché local = al
             instante; si no, llega un instante después). */
          upgradeCover(current);
          const shown =
            store.getState().queue[store.getState().index] ?? current;
          if ("mediaSession" in navigator) {
            try {
              navigator.mediaSession.metadata = new MediaMetadata({
                title: shown.title,
                artist: shown.artist,
                album: shown.album ?? "",
                /* Alta resolución + varios tamaños: el centro de control
                   del celular muestra la portada grande y nítida. */
                artwork: mediaSessionArtwork(shown.artwork),
              });
            } catch {
              /* MediaMetadata no disponible */
            }
          }
        }
      } else if (state.playing !== prev.playing) {
        if (state.playing) {
          if (!hasRealSrc() && current) void ensureStream(current, true);
          else void curEl.play().catch(() => undefined);
        } else curEl.pause();
      } else if (state.playRequest !== prev.playRequest) {
        /* El usuario volvió a ordenar reproducir la MISMA pista (toque
           repetido en la fila/sugerencia): el estado ya decía playing,
           pero el play() asíncrono pudo ser bloqueado (iOS) o haber
           fallado — se relanza sin esperar nada. */
        if (current) {
          if (!hasRealSrc()) void ensureStream(current, true);
          else void curEl.play().catch(() => undefined);
        }
      } else {
        /* La cola cambió sin cambiar la pista actual ("reproducir a
           continuación", añadir/quitar de la cola): la precarga debe
           apuntar YA a la nueva siguiente, no esperar al 40 % de la
           canción. armIdle es idempotente: en los timeupdate (que
           disparan este subscribe 4×/s) la comparación de ids ni
           siquiera entra, y sin reproducción activa no se precarga
           nada (añadir a la cola en pausa no descarga audio). */
        const nextId = state.queue[state.index + 1]?.id;
        const prevNextId = prev.queue[prev.index + 1]?.id;
        if (state.playing && nextId !== prevNextId) prefetchNext();
      }

      if (state.volume !== prev.volume || state.muted !== prev.muted) {
        const v = state.muted ? 0 : state.volume;
        elA.volume = v;
        elB.volume = v;
      }
    });

    /* Eventos de los elementos audio: SOLO los del recurso activo.
       Un timeupdate/ended de la pista anterior, de la sonda silenciosa
       o del elemento de precarga ya no puede alterar el estado de la
       actual. */
    const isCur = (e: Event) => e.currentTarget === curEl;

    const onTime = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      const t = curEl.currentTime;
      store.getState().setProgress(t);
      /* Guardián de fin de canción: si el stream dura MÁS que la
         canción del catálogo (la instancia sirvió audio de otro
         video), `ended` llegaría tarde (a los 7 min de un tema de 2):
         la canción REAL ya terminó — se avanza la cola aquí, con un
         margen de 2 s, exactamente como haría `ended`. Solo actúa
         cuando stream y catálogo se contradicen (con duraciones de
         acuerdo, `ended` natural llega antes que este umbral). */
      const metaDur = catalogDuration();
      const realDur = Number.isFinite(curEl.duration) ? curEl.duration : 0;
      if (metaDur > 0 && realDur > 0 && contradicts(realDur, metaDur)) {
        if (t >= metaDur + 2) {
          onTime.lastPrefetch = 0;
          store.getState().next(true);
          return;
        }
      }
      /* Respaldo a mitad de canción: si la cola cambió después del
         arranque, precalienta aquí la nueva siguiente pista. */
      if (
        curEl.duration > 0 &&
        curEl.currentTime > curEl.duration * 0.4 &&
        curEl.currentTime - (onTime.lastPrefetch ?? 0) > 5
      ) {
        onTime.lastPrefetch = curEl.currentTime;
        prefetchNext();
      }
    };
    onTime.lastPrefetch = 0;

    const onMeta = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      const d = curEl.duration;
      /* webm/opus sin duración en cabecera → Infinity: NO sondear (el
         seek "al final" dejaba la carga colgada). Se queda con la
         duración provisional del catálogo fijada al cambiar de pista. */
      if (Number.isFinite(d) && d > 0) applyRealDuration(d);
      if ("mediaSession" in navigator && Number.isFinite(d) && d > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration: store.getState().duration || curEl.duration,
            playbackRate: curEl.playbackRate,
            position: curEl.currentTime,
          });
        } catch {
          /* ignorar */
        }
      }
    };
    const onEnded = (e: Event) => {
      if (!isCur(e)) return;
      /* La sonda silenciosa del desbloqueo también dispara `ended`:
       no es una canción — nunca debe avanzar la cola. */
      if (curEl.src === SILENT_WAV) return;
      if (!fromActiveSrc()) return;
      onTime.lastPrefetch = 0;
      store.getState().next(true);
    };
    const onWaiting = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      store.setState({ buffering: true });
    };
    const onCanPlay = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      store.setState({ buffering: false });
    };
    const onPlaying = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      /* Una pista sonando de verdad: se rearma el contador de saltos
         automáticos por pistas no disponibles. */
      autoSkips = 0;
      store.setState({ buffering: false });
    };
    const onError = (e: Event) => {
      const el = e.currentTarget as HTMLAudioElement;

      /* ── Error del elemento INACTIVO (la precarga) ──
         La URL de la siguiente pista murió mientras se bufferizaba:
         se limpia el elemento para no intercambiar nunca a un recurso
         roto, se invalida la URL cacheada de esa pista y se reintenta
         la resolución (quizá otra instancia sí responda). Silencioso:
         el usuario aún está escuchando la canción actual. */
      if (el !== curEl) {
        const st = store.getState();
        const nextTrack = st.queue[st.index + 1];
        /* Comparación NORMALIZADA: el.src es siempre absoluta y la URL
           cacheada en la pista puede venir relativa del catálogo — sin
           normalizar, una URL muerta nunca se descartaba y se rearma
           en bucle (armar→error→resolver→armar…). */
        if (
          nextTrack?.streamUrl &&
          absUrl(nextTrack.streamUrl) === el.src
        ) {
          nextTrack.streamUrl = undefined;
        }
        failedArms.add(el.src);
        window.setTimeout(() => failedArms.delete(el.src), 30_000);
        el.pause();
        el.src = SILENT_WAV;
        armedUrl = "";
        prefetchNext();
        return;
      }

      /* La sonda silenciosa del desbloqueo no es un error real: si el
         navegador la rechaza, se ignora sin toasts ni cambios. */
      if (curEl.src === SILENT_WAV) return;
      if (!fromActiveSrc()) return; // error de un recurso ya sustituido
      const current = store.getState().queue[store.getState().index];
      const src = curEl.src;

      // Reintento 1: FLAC directo de la fuente oficial caído → proxy nuestro
      if (src && src.startsWith("https://tracks.monochrome.st/") && !src.includes("/api/tracks/")) {
        const proxied = tracksProxyStreamUrl(src);
        if (proxied && current) {
          current.streamUrl = proxied;
          adoptSrc(proxied); // el recurso reintentado es el nuevo activo
          if (store.getState().playing) {
            void curEl.play().catch(() => undefined);
          }
          return;
        }
      }

      // Reintento 2: audio de YouTube Music caído → variante proxied por
      // la instancia (local=true) y, si hace falta, otra instancia.
      const ytm = current ? parseYtmId(current.id) : null;
      if (ytm && ytm.kind === "track" && current && !isRetrying(current.id)) {
        markRetrying(current.id);
        store.setState({ buffering: true });
        void ytmRetryStream(ytm.raw, src)
          .then((alt) => {
            const st = store.getState();
            const nowTrack = st.queue[st.index];
            if (!nowTrack || nowTrack.id !== current.id) return; // cambió de pista
            if (alt) {
              nowTrack.streamUrl = alt.url;
              adoptSrc(alt.url); // el recurso reintentado es el nuevo activo
              if (st.playing) void curEl.play().catch(() => undefined);
              return;
            }
            // Ningún reintento funcionó
            failCurrent(nowTrack);
          })
          .catch(() => undefined)
          .finally(() => clearRetrying(current.id));
        return;
      }

      if (current?.streamUrl) current.streamUrl = undefined;
      failCurrent(current);
    };

    const onDurationChange = (e: Event) => {
      if (!isCur(e) || !fromActiveSrc()) return;
      const d = curEl.duration;
      if (Number.isFinite(d) && d > 0) applyRealDuration(d);
    };

    for (const el of [elA, elB]) {
      el.addEventListener("timeupdate", onTime);
      el.addEventListener("loadedmetadata", onMeta);
      el.addEventListener("durationchange", onDurationChange);
      el.addEventListener("ended", onEnded);
      el.addEventListener("waiting", onWaiting);
      el.addEventListener("canplay", onCanPlay);
      el.addEventListener("playing", onPlaying);
      el.addEventListener("error", onError);
    }

    /* ── Desbloqueo de los <audio> en el primer gesto (iOS/Safari) ──
       En iOS el play() debe ocurrir DENTRO del gesto del usuario: un
       play() asíncrono — como el que llega tras resolver el stream
       por red — lo bloquea con NotAllowedError y la canción "no suena
       hasta el segundo toque". Con cada click/tecla:
       1. Si el estado dice que debe sonar y el <audio> activo está
          pausado con fuente cargada → play() AHORA, dentro del gesto.
       2. Si aún no hay nada → se reproduce un wav silencioso una vez
          POR ELEMENTO: ambos quedan desbloqueados. El inactivo lo
          NECESITA: su play() tras el intercambio (dentro del evento
          `ended`, no de un gesto) sería bloqueado por iOS sin esto. */
    const unlocked = new WeakSet<HTMLAudioElement>();
    const unlockEl = (el: HTMLAudioElement) => {
      if (unlocked.has(el)) return;
      unlocked.add(el);
      el.src = SILENT_WAV;
      void el
        .play()
        .then(() => {
          /* El wav queda cargado y EN PAUSA. NI removeAttribute("src")
             NI load(): load() devuelve el elemento a su estado inicial
             y en iOS PIERDE el desbloqueo — el play() asíncrono del
             primer tema volvía a bloquearse (había que tocar dos veces
             y la cola no avanzaba sola). Un src nuevo simplemente
             sustituye a este; el elemento ya queda desbloqueado. */
          if (el.src === SILENT_WAV) el.pause();
        })
        .catch(() => undefined);
    };
    const onGesture = () => {
      if (curEl.paused) {
        if (hasRealSrc()) {
          /* Pista cargada que debería sonar pero quedó bloqueada:
             reintentar dentro del gesto (esto también desbloquea). */
          if (store.getState().playing)
            void curEl.play().catch(() => undefined);
        } else {
          unlockEl(curEl);
        }
      }
      /* El inactivo solo se desbloquea si está "vacío": si ya tiene un
         stream precargándose, tocarlo rompería la precarga. Tras el
         primer intercambio cada elemento tiene historial de audio real
         y iOS ya no lo bloquea. */
      if (idleEl.paused && !hasRealSrcEl(idleEl)) unlockEl(idleEl);
    };
    document.addEventListener("click", onGesture, true);
    window.addEventListener("keydown", onGesture, true);

    /* Media Session: controles del SO */
    if ("mediaSession" in navigator) {
      const ms = navigator.mediaSession;
      const safe = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
        try {
          fn(...args);
        } catch {
          /* ignorar */
        }
      };
      ms.setActionHandler("play", safe(() => store.setState({ playing: true })));
      ms.setActionHandler("pause", safe(() => store.setState({ playing: false })));
      ms.setActionHandler("previoustrack", safe(() => store.getState().prev()));
      ms.setActionHandler("nexttrack", safe(() => store.getState().next()));
      ms.setActionHandler(
        "seekto",
        safe((details: MediaSessionActionDetails) => {
          const t = (details as { seekTime?: number }).seekTime;
          if (typeof t === "number") store.getState().seek(t);
        })
      );
    }

    /* Atajos de teclado */
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      )
        return;
      const s = store.getState();
      switch (e.key) {
        case " ":
          e.preventDefault();
          s.togglePlay();
          break;
        case "ArrowRight":
          if (e.shiftKey) s.next();
          else {
            /* Duración conocida → no pasar del final; si no, avanza
               libre (el seek lo aplica sobre el stream real). */
            const d = s.duration;
            s.seek(d > 0 ? Math.min(s.progress + 5, d) : s.progress + 5);
          }
          break;
        case "ArrowLeft":
          if (e.shiftKey) s.prev();
          else s.seek(Math.max(s.progress - 5, 0));
          break;
        case "ArrowUp":
          e.preventDefault();
          s.setVolume(s.volume + 0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          s.setVolume(s.volume - 0.05);
          break;
        case "m":
        case "M":
          s.toggleMute();
          break;
      }
    };
    window.addEventListener("keydown", onKey);

    /* Diagnóstico SOLO en desarrollo (tests con agent-browser / consola):
       estado del doble búfer y del store. La condición se evalúa en
       tiempo de compilación: en el build de producción la rama
       desaparece por completo. */
    if (process.env.NODE_ENV !== "production") {
      const w = window as unknown as { __xtaltify?: unknown };
      w.__xtaltify = {
        store: useAppStore,
        audio: () => ({
          cur: curEl === elA ? "A" : "B",
          idle: idleEl === elA ? "A" : "B",
          curSrc: curEl.src,
          idleSrc: idleEl.src,
          curReady: curEl.readyState,
          idleReady: idleEl.readyState,
          idleBufferedEnd: idleEl.buffered.length
            ? idleEl.buffered.end(idleEl.buffered.length - 1)
            : 0,
          curPlaying: !curEl.paused,
        }),
      };
    }

    return () => {
      unsub();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onGesture, true);
      window.removeEventListener("keydown", onGesture, true);
      for (const el of [elA, elB]) {
        el.removeEventListener("timeupdate", onTime);
        el.removeEventListener("loadedmetadata", onMeta);
        el.removeEventListener("durationchange", onDurationChange);
        el.removeEventListener("ended", onEnded);
        el.removeEventListener("waiting", onWaiting);
        el.removeEventListener("canplay", onCanPlay);
        el.removeEventListener("playing", onPlaying);
        el.removeEventListener("error", onError);
        el.pause();
        el.src = "";
      }
      registerAudio(null);
      if (process.env.NODE_ENV !== "production") {
        delete (window as unknown as { __xtaltify?: unknown }).__xtaltify;
      }
    };
  }, []);
}

/* ───────── Carga async para vistas cliente ───────── */

type ApiResult<T> =
  | { key: string; ok: true; data: T }
  | { key: string; ok: false; error: string };

function messageForError(err: unknown): string {
  if (err instanceof HifiError) return err.message;
  if ((err as Error)?.name === "AbortError") return "Cancelada.";
  return "Algo salió mal. Inténtalo de nuevo.";
}

/**
 * Ejecuta un loader asíncrono con clave de dependencias.
 * `loader` debe ser estable (useCallback/useMemo) para evitar bucles.
 */
export function useAsync<T>(
  loader: ((signal?: AbortSignal) => Promise<T>) | null,
  deps: unknown[] = []
) {
  const [result, setResult] = useState<ApiResult<T> | null>(null);
  const [nonce, setNonce] = useState(0);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  const key = loader ? `${deps.map(String).join("¦")}#${nonce}` : null;

  useEffect(() => {
    if (!loader || !key) return;
    const ctrl = new AbortController();
    const currentKey = key;
    loader(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted)
          setResult({ key: currentKey, ok: true, data });
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name === "AbortError") return;
        if (!ctrl.signal.aborted)
          setResult({ key: currentKey, ok: false, error: messageForError(err) });
      });
    return () => ctrl.abort();
  }, [key]);

  const current = result && result.key === key ? result : null;
  const data = current && current.ok ? current.data : null;
  const error = current && !current.ok ? current.error : null;
  const loading = !!key && !current;

  return { data, loading, error, refetch };
}
