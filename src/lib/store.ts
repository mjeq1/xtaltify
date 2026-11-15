"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AudioQuality } from "@/lib/hifi/types";
import type { Playlist, RepeatMode, Track } from "@/lib/types";

/* Referencia al elemento <audio> gestionado por el engine (client only). */
let audioEl: HTMLAudioElement | null = null;
export const registerAudio = (el: HTMLAudioElement | null) => {
  audioEl = el;
};
/** Acceso de lectura al <audio> activo (sincronía de letras, visualizador…). */
export const getAudioEl = (): HTMLAudioElement | null => audioEl;

/** Escritura defensiva de currentTime: con un stream roto (elemento en
 *  estado de error pese a readyState >= 1) la asignación LANZA
 *  InvalidStateError y mataba TODO el flujo posterior — p. ej. el seek
 *  del atajo de teclado/slider no llegaba a actualizar el progreso del
 *  store. El progreso en el store siempre se actualiza; el medio real
 *  solo si acepta la orden. */
function safeMediaSeek(el: HTMLAudioElement | null, t: number): void {
  if (!el) return;
  try {
    el.currentTime = t;
  } catch {
    /* stream roto/cargando: el store mantiene la posición */
  }
}

interface AppState {
  /* Reproductor */
  queue: Track[];
  index: number;
  playing: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  muted: boolean;
  progress: number;
  duration: number;
  /** Se incrementa en CADA orden explícita de reproducción (aunque
   *  sea la misma pista y el estado ya diga "playing"): el motor lo
   *  usa para reintentar el play() — p. ej. cuando iOS bloqueó el
   *  primer intento asíncrono y el usuario vuelve a tocar la fila. */
  playRequest: number;
  /** Señal para el motor: la pista actual llegó por avance automático
   *  (evento `ended` de la anterior) y no por elección manual. Si su
   *  stream resulta irrecuperable, el motor salta a la siguiente en
   *  vez de dejar la cola parada. No se persiste. */
  autoAdvance: boolean;

  /* Biblioteca (persistida) */
  likes: Track[];
  recents: Track[];
  playlists: Playlist[];

  /* UI */
  queueOpen: boolean;
  /** Vista de letras a pantalla completa (estilo Apple Music) */
  lyricsOpen: boolean;
  nowPlayingOpen: boolean;
  /** El stream se está resolviendo/buferando */
  buffering: boolean;

  /* Preferencias */
  quality: AudioQuality;

  /** Info del stream resuelto (calidad real, kHz, bits) */
  streamInfo: {
    quality?: string;
    bitDepth?: number;
    sampleRate?: number;
  } | null;

  /* Acciones del reproductor */
  playTracks: (tracks: Track[], startIndex?: number) => void;
  togglePlay: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  jumpTo: (i: number) => void;
  removeFromQueue: (i: number) => void;
  addToQueue: (t: Track) => void;
  playNext: (t: Track) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setProgress: (p: number) => void;
  setDuration: (d: number) => void;
  seek: (t: number) => void;
  restart: () => void;
  /** Sustituye la portada de una pista (p. ej. la miniatura de vídeo
   *  16:9 por la carátula cuadrada hi-res resuelta vía /api/cover) en
   *  cola, recientes, me gusta y playlists, para que toda la UI la
   *  muestre sin bordes de relleno. */
  upgradeArtwork: (trackId: string, artwork: string) => void;

  /* Biblioteca */
  toggleLike: (t: Track) => void;
  createPlaylist: (name: string) => string;
  addToPlaylist: (playlistId: string, t: Track) => void;
  removeFromPlaylist: (playlistId: string, trackId: string) => void;
  deletePlaylist: (playlistId: string) => void;

  /* UI */
  setQueueOpen: (open: boolean) => void;
  setLyricsOpen: (open: boolean) => void;
  setNowPlayingOpen: (open: boolean) => void;
  setQuality: (q: AudioQuality) => void;
  setStreamInfo: (
    info: { quality?: string; bitDepth?: number; sampleRate?: number } | null
  ) => void;
}

const MAX_RECENTS = 24;

function pushRecent(list: Track[], t: Track): Track[] {
  const filtered = list.filter((x) => x.id !== t.id);
  return [t, ...filtered].slice(0, MAX_RECENTS);
}

/** Copia persistible de una pista: SIN `streamUrl`. Las URLs de audio
 *  (blob: de la sesión, googlevideo firmadas ~6 h) mueren al recargar o
 *  al expirar; si se guardaban en Me gusta / Recientes / Playlists, al
 *  día siguiente el motor las usaba tal cual («URL directa») y la cola
 *  quedaba colgada sin error ni salto — la canción "no sonaba". Ahora
 *  solo viajan los metadatos: el stream se resuelve fresco al tocar. */
function persistableTrack(t: Track): Track {
  if (!t.streamUrl) return t;
  const { streamUrl: _dead, ...meta } = t;
  return meta as Track;
}

const persistableList = (list: Track[]): Track[] => list.map(persistableTrack);

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      queue: [],
      index: 0,
      playing: false,
      shuffle: false,
      repeat: "off",
      volume: 0.85,
      muted: false,
      progress: 0,
      duration: 0,
      playRequest: 0,
      autoAdvance: false,

      likes: [],
      recents: [],
      playlists: [],

      queueOpen: false,
      lyricsOpen: false,
      nowPlayingOpen: false,
      buffering: false,
      quality: "HI_RES_LOSSLESS",
      streamInfo: null,

      playTracks: (tracks, startIndex = 0) => {
        if (tracks.length === 0) return;
        const idx = Math.min(Math.max(startIndex, 0), tracks.length - 1);
        set((s) => ({
          queue: tracks,
          index: idx,
          playing: true,
          progress: 0,
          playRequest: s.playRequest + 1,
          autoAdvance: false,
          /* Una cola NUEVA arranca en ORDEN (álbum/playlist/artista de
             arriba a abajo). Antes heredaba el aleatorio activo — que
             además se persiste entre sesiones — y "un álbum recién
             puesto sonaba random". El botón Aleatorio de cada vista y
             el toggle del reproductor siguen ahí para barajar. */
          shuffle: false,
        }));
        const current = tracks[idx];
        if (current) set((s) => ({ recents: pushRecent(s.recents, current) }));
      },

      togglePlay: () => {
        const { queue, playing } = get();
        if (queue.length === 0) return;
        set({ playing: !playing });
      },

      next: (auto = false) => {
        const { queue, index, shuffle, repeat } = get();
        if (queue.length === 0) return;
        if (repeat === "one" && auto) {
          safeMediaSeek(audioEl, 0);
          set({ playing: true, progress: 0, autoAdvance: true });
          void audioEl?.play().catch(() => undefined);
          return;
        }
        let ni: number;
        if (shuffle && queue.length > 1) {
          do {
            ni = Math.floor(Math.random() * queue.length);
          } while (ni === index);
        } else {
          ni = index + 1;
        }
        if (ni >= queue.length) {
          if (repeat === "all") {
            ni = 0;
          } else {
            safeMediaSeek(audioEl, 0);
            set({ playing: false, progress: 0 });
            return;
          }
        }
        set({ index: ni, playing: true, progress: 0, autoAdvance: !!auto });
        const current = queue[ni];
        if (current) set((s) => ({ recents: pushRecent(s.recents, current) }));
      },

      prev: () => {
        const { queue, index, progress } = get();
        if (queue.length === 0) return;
        if (progress > 3) {
          safeMediaSeek(audioEl, 0);
          set({ progress: 0 });
          return;
        }
        const ni = index > 0 ? index - 1 : queue.length - 1;
        set({ index: ni, playing: true, progress: 0, autoAdvance: false });
        const current = queue[ni];
        if (current) set((s) => ({ recents: pushRecent(s.recents, current) }));
      },

      jumpTo: (i) => {
        const { queue } = get();
        if (i < 0 || i >= queue.length) return;
        /* playRequest también aquí: saltar a la pista YA activa (p. ej.
           desde la cola) reintentará el play() si estaba bloqueado. */
        set((s) => ({
          index: i,
          playing: true,
          progress: 0,
          playRequest: s.playRequest + 1,
          autoAdvance: false,
        }));
        const current = queue[i];
        if (current) set((s) => ({ recents: pushRecent(s.recents, current) }));
      },

      removeFromQueue: (i) => {
        const { queue, index } = get();
        if (i < 0 || i >= queue.length) return;
        const q = queue.filter((_, idx) => idx !== i);
        let ni = index;
        if (i < index) ni = index - 1;
        else if (i === index) ni = Math.min(index, q.length - 1);
        set({ queue: q, index: ni });
      },

      addToQueue: (t) => {
        const { queue } = get();
        set({ queue: [...queue, t] });
      },

      playNext: (t) => {
        const { queue, index } = get();
        const q = [...queue];
        q.splice(index + 1, 0, t);
        set({ queue: q });
      },

      toggleShuffle: () => set((s) => ({ shuffle: !s.shuffle })),

      cycleRepeat: () => {
        const order: RepeatMode[] = ["off", "all", "one"];
        const { repeat } = get();
        set({ repeat: order[(order.indexOf(repeat) + 1) % order.length] });
      },

      setVolume: (v) => {
        const vol = Math.min(Math.max(v, 0), 1);
        set({ volume: vol, muted: vol === 0 });
        if (audioEl) audioEl.volume = vol;
      },

      toggleMute: () => {
        const { muted, volume } = get();
        set({ muted: !muted });
        if (audioEl) audioEl.volume = !muted ? 0 : volume;
      },

      setProgress: (p) => set({ progress: p }),
      setDuration: (d) => set({ duration: d }),

      seek: (t) => {
        /* Solo se busca sobre un medio ya cargado: durante el cambio de
           pista (stream resolviéndose) el <audio> aún no tiene los
           metadatos de la NUEVA canción y escribir currentTime ahí
           caía en el recurso anterior. Además se CLAMPA a la duración
           conocida: el progreso jamás puede superar el final real de
           la canción (era otra fuente de timestamps que "crecían"). */
        const d = get().duration;
        const target = d > 0 ? Math.min(Math.max(t, 0), d) : Math.max(t, 0);
        if (audioEl && audioEl.readyState >= 1) safeMediaSeek(audioEl, target);
        set({ progress: target });
      },

      restart: () => {
        safeMediaSeek(audioEl, 0);
        set({ progress: 0, playing: true });
        void audioEl?.play().catch(() => undefined);
      },

      upgradeArtwork: (trackId, artwork) => {
        if (!trackId || !artwork) return;
        const patch = (t: Track) =>
          t.id === trackId && t.artwork !== artwork ? { ...t, artwork } : t;
        set((s) => {
          const queue = s.queue.map(patch);
          const changed = queue.some((t, i) => t !== s.queue[i]);
          if (!changed) return {};
          return {
            queue,
            recents: s.recents.map(patch),
            likes: s.likes.map(patch),
            playlists: s.playlists.map((pl) => ({
              ...pl,
              tracks: pl.tracks.map(patch),
            })),
          };
        });
      },

      /* Biblioteca */
      toggleLike: (t) => {
        const { likes } = get();
        if (likes.some((x) => x.id === t.id)) {
          set({ likes: likes.filter((x) => x.id !== t.id) });
        } else {
          set({ likes: [t, ...likes] });
        }
      },

      createPlaylist: (name) => {
        const id =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `pl-${Date.now()}`;
        const playlist: Playlist = {
          id,
          name: name.trim() || "Mi playlist",
          createdAt: Date.now(),
          tracks: [],
        };
        set((s) => ({ playlists: [playlist, ...s.playlists] }));
        return id;
      },

      addToPlaylist: (playlistId, t) => {
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === playlistId && !p.tracks.some((x) => x.id === t.id)
              ? { ...p, tracks: [...p.tracks, t] }
              : p
          ),
        }));
      },

      removeFromPlaylist: (playlistId, trackId) => {
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === playlistId
              ? { ...p, tracks: p.tracks.filter((x) => x.id !== trackId) }
              : p
          ),
        }));
      },

      deletePlaylist: (playlistId) => {
        set((s) => ({
          playlists: s.playlists.filter((p) => p.id !== playlistId),
        }));
      },

      /* UI */
      setQueueOpen: (open) => set({ queueOpen: open }),
      setLyricsOpen: (open) => set({ lyricsOpen: open }),
      setNowPlayingOpen: (open) => set({ nowPlayingOpen: open }),
      setQuality: (q) => set({ quality: q }),
      setStreamInfo: (info) => set({ streamInfo: info }),
    }),
    {
      name: "monocromo-v2",
      version: 1,
      skipHydration: true,
      /* Limpieza de datos viejos: versiones anteriores persistieron
         pistas con streamUrl muerta (blob:/googlevideo expirada) en
         recents/likes/playlists — se eliminan al rehidratar. */
      migrate: (persisted: unknown) => {
        const p = persisted as Partial<AppState> | undefined;
        if (!p) return {} as Partial<AppState>;
        const clean: Partial<AppState> = { ...p };
        if (Array.isArray(clean.recents)) clean.recents = persistableList(clean.recents);
        if (Array.isArray(clean.likes)) clean.likes = persistableList(clean.likes);
        if (Array.isArray(clean.playlists))
          clean.playlists = clean.playlists.map((pl) => ({
            ...pl,
            tracks: Array.isArray(pl.tracks) ? persistableList(pl.tracks) : [],
          }));
        return clean;
      },
      partialize: (s) => ({
        likes: persistableList(s.likes),
        recents: persistableList(s.recents),
        playlists: s.playlists.map((pl) => ({
          ...pl,
          tracks: persistableList(pl.tracks),
        })),
        volume: s.volume,
        shuffle: s.shuffle,
        repeat: s.repeat,
        quality: s.quality,
      }),
    }
  )
);

/* Selectores de conveniencia */
export const selectCurrent = (s: AppState): Track | undefined =>
  s.queue[s.index];
export const selectIsLiked = (id: string) => (s: AppState) =>
  s.likes.some((x) => x.id === id);
