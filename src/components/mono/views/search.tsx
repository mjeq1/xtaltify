"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Music, Play, Search, X } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useAsync } from "@/hooks/use-audio-engine";
import { useAppStore } from "@/lib/store";
import {
  search as hifiSearch,
  suggest as hifiSuggest,
  type SearchResults,
} from "@/lib/hifi/client";
import type { Track } from "@/lib/types";
import type { Nav } from "@/components/mono/nav";
import { AlbumCard, ArtistCard, PlaylistCard, SectionHeader } from "@/components/mono/cards";
import { TrackList } from "@/components/mono/track-list";
import { HiResImg } from "@/components/mono/hires-img";

type Tab = "todo" | "song" | "album" | "artist";

/** Máx. títulos en el desplegable de sugerencias. */
const SUGGEST_LIMIT = 8;

/** Debounce corto para las sugerencias en vivo. */
const SUGGEST_DEBOUNCE_MS = 180;

export function SearchView({
  query,
  setQuery,
  nav,
}: {
  query: string;
  setQuery: (q: string) => void;
  nav: Nav;
}) {
  const [tab, setTab] = useState<Tab>("todo");
  const inputRef = useRef<HTMLInputElement>(null);
  /* Contenedor input + desplegable: un toque DENTRO nunca cierra el
     desplegable (el click de la sugerencia tiene que poder dispararse). */
  const boxRef = useRef<HTMLDivElement>(null);

  /* La búsqueda completa SOLO se lanza con Enter: mientras se escribe
     aparece únicamente el desplegable de sugerencias bajo el buscador;
     los resultados completos (tabs, secciones) llegan al enviar. */
  const [submitted, setSubmitted] = useState<string | null>(null);

  /* Sugerencias de títulos en vivo: su propio debounce corto para
     que el desplegable respire mientras el usuario escribe. */
  const [tipQuery, setTipQuery] = useState(query);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setTipQuery(query), SUGGEST_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const tipTrimmed = tipQuery.trim();
  const suggestLoader = useCallback(
    (signal?: AbortSignal) =>
      tipTrimmed.length >= 2
        ? hifiSuggest(tipTrimmed, signal)
        : Promise.resolve([] as Track[]),
    [tipTrimmed]
  );
  const { data: tips } = useAsync<Track[]>(
    tipTrimmed.length >= 2 ? suggestLoader : null,
    [tipTrimmed]
  );

  /* Piped devuelve versiones repetidas (audio oficial, video, lyric…):
     colapsar por título+artista y quedarse con las primeras. */
  const suggestions = useMemo(() => {
    if (!tips) return [];
    const seen = new Set<string>();
    const out: Track[] = [];
    for (const t of tips) {
      const key = `${t.title.trim().toLowerCase()}¦${t.artist.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(t);
      if (out.length >= SUGGEST_LIMIT) break;
    }
    return out;
  }, [tips]);

  /* El desplegable vive mientras se escribe; se cierra al enviar con
     Enter (hasta que el texto vuelva a cambiar) o con un toque FUERA
     del buscador. */
  const showSuggestions =
    focused &&
    query.trim().length >= 2 &&
    query.trim() !== dismissed &&
    suggestions.length > 0;

  /* ── Cierre del desplegable ──
     Antes se cerraba en onBlur y la sugerencia llevaba
     onPointerDown={preventDefault} para que el blur no ganara la
     carrera. En WebKit/iOS cancelar pointerdown SUPRIME el click:
     el toque cerraba el desplegable y la canción no sonaba. Ahora el
     desplegable solo se cierra con un toque fuera del buscador
     (el blur ya no cierra nada, así que el click siempre llega). */
  useEffect(() => {
    if (!showSuggestions) return;
    const onDocPointerDown = (e: PointerEvent) => {
      if (boxRef.current?.contains(e.target as Node)) return;
      setFocused(false);
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onDocPointerDown, true);
  }, [showSuggestions]);

  /* ── Resultados completos: solo para el texto ENVIADO con Enter ──
     Si el usuario sigue editando (query ≠ submitted), se ocultan y
     vuelve a mandar el buscador con su desplegable. */
  const trimmed = (submitted ?? "").trim();
  const showFullResults =
    submitted !== null && submitted.length >= 2 && query.trim() === submitted;

  const loader = useCallback(
    (signal?: AbortSignal) =>
      trimmed.length >= 2 ? hifiSearch(trimmed, signal) : Promise.resolve(null),
    [trimmed]
  );

  const { data, loading, error } = useAsync<SearchResults | null>(
    trimmed.length >= 2 ? loader : null,
    [trimmed]
  );
  const hasResults =
    !!data &&
    (data.tracks.length > 0 || data.albums.length > 0 || data.artists.length > 0);

  /* Enter: enviar la búsqueda — se cierra el desplegable, baja el
     teclado y aparecen los resultados completos debajo. */
  const submit = useCallback(() => {
    const q = query.trim();
    setSubmitted(q.length >= 2 ? q : null);
    setDismissed(q.length >= 2 ? q : query.trim());
    setTab("todo");
    inputRef.current?.blur();
  }, [query]);

  /* Un toque en una sugerencia reproduce la canción al instante (la
     lista completa de sugerencias queda como cola de contexto). */
  const playSuggestion = useCallback(
    (t: Track, i: number) => {
      useAppStore.getState().playTracks(suggestions, i);
      /* Se cierra el desplegable (sin marcar `dismissed`: al volver a
         enfocar el buscador reaparece para elegir otra canción). */
      setFocused(false);
      inputRef.current?.blur();
      /* Y se dejan los RESULTADOS COMPLETOS a la vista: antes, al
         cerrarse el desplegable, la página se quedaba solo con el
         buscador (parecía que la búsqueda "había desaparecido"). */
      const q = query.trim();
      if (q.length >= 2) setSubmitted(q);
      toast(`Reproduciendo «${t.title}»`, { icon: "▶" });
    },
    [suggestions, query]
  );

  return (
    <div className="px-5 pt-4 pb-12 sm:px-8">
      {/* Input de búsqueda: cristal, fijo bajo la barra superior.
          Sin banda negra: el propio input difumina lo que pasa por
          detrás y el fondo ambiental se ve a través. */}
      <div className="sticky z-20 -mx-4 mb-5 px-4 pt-1 pb-3 sm:-mx-6 sm:px-6" style={{ top: `calc(max(env(safe-area-inset-top), 0.6rem) + 3.65rem)` }}>
        <div ref={boxRef} className="relative max-w-xl">
          <Search
            size={18}
            className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-zinc-400"
          />
          <input
            ref={inputRef}
            /* type="text" a propósito: type="search" dibuja una ✕ nativa
               propia en Chrome/Edge/Windows y Android que se duplicaba con
               la nuestra. enterKeyHint mantiene la tecla "Buscar" en el
               teclado móvil. */
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setDismissed(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                setFocused(false);
                inputRef.current?.blur();
              }
            }}
            onFocus={() => setFocused(true)}
            /* OJO: no cerrar el desplegable en onBlur. En Android el
               toque mueve el foco a la sugerición ANTES del click y en
               iOS el teclado se cierra igual: el cierre real vive en el
               listener de toque-fuera de arriba. */
            placeholder="¿Qué quieres escuchar?"
            aria-label="Buscar canciones, álbumes y artistas"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showSuggestions}
            aria-controls="search-suggestions"
            autoComplete="off"
            enterKeyHint="search"
            autoFocus
            className="glass-input h-12 w-full rounded-full pr-11 pl-11 text-[15px] font-medium text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              aria-label="Limpiar búsqueda"
              onClick={() => {
                setQuery("");
                setSubmitted(null);
                setDismissed(null);
                inputRef.current?.focus();
              }}
              className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <X size={16} />
            </button>
          ) : null}

          {/* Desplegable de sugerencias de títulos mientras se escribe.
              Cristal igual que el input, anclado bajo este y por encima
              del contenido (z-30). Un toque reproduce la canción. */}
          {showSuggestions ? (
            <ul
              id="search-suggestions"
              role="listbox"
              aria-label="Sugerencias de títulos"
              className="glass-deep absolute top-full left-0 z-30 mt-2 max-h-[min(56vh,24rem)] w-full list-none overflow-y-auto overscroll-contain rounded-2xl p-1.5 shadow-2xl shadow-black/50"
            >
              {suggestions.map((t, i) => (
                <li key={t.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    /* Sin preventDefault en pointerdown: WebKit/iOS
                       suprime el click si se cancela y la canción no
                       sonaba con un solo toque. */
                    onClick={() => playSuggestion(t, i)}
                    className="group/sug flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none active:bg-white/15"
                  >
                    {t.artwork ? (
                      <HiResImg
                        src={t.artwork}
                        px={120}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-md object-cover"
                      />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white/10 text-zinc-400">
                        <Music size={16} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-white">
                        {t.title}
                      </span>
                      <span className="block truncate text-xs text-zinc-400">
                        {t.artist}
                      </span>
                    </span>
                    <span
                      aria-hidden
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white opacity-0 transition group-hover/sug:opacity-100 group-focus-visible/sug:opacity-100 max-md:opacity-100"
                    >
                      <Play size={13} fill="currentColor" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>

      {!showFullResults ? (
        /* Sin enviar (o editando de nuevo): solo manda el buscador con
           su desplegable de sugerencias; aquí no se pinta nada más. */
        null
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-14 rounded-lg bg-white/5" />
          ))}
        </div>
      ) : error ? (
        <div className="py-10 text-center">
          <p className="text-sm text-zinc-400">{error}</p>
        </div>
      ) : !hasResults ? (
        <div className="py-10 text-center">
          <p className="text-lg font-bold text-white">
            No hay resultados para «{trimmed}»
          </p>
        </div>
      ) : (
        <>
          {/* El root de Tabs es flex-col: items-center centra los chips
              horizontalmente */}
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as Tab)}
            className="mb-5 items-center"
          >
            <TabsList className="glass h-9 gap-0.5 rounded-full border-0 p-1">
              {(
                [
                  ["todo", "Todo"],
                  ["song", "Canciones"],
                  ["album", "Álbumes"],
                  ["artist", "Artistas"],
                ] as Array<[Tab, string]>
              ).map(([v, label]) => (
                <TabsTrigger
                  key={v}
                  value={v}
                  className="h-7 rounded-full px-3 text-xs font-semibold text-zinc-400 data-[state=active]:bg-white data-[state=active]:text-black"
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>

          {tab === "todo" ? (
            <div className="space-y-8">
              {data && data.tracks.length > 0 ? (
                <section aria-label="Canciones">
                  <SectionHeader title="Canciones" />
                  <TrackList tracks={data.tracks.slice(0, 5)} nav={nav} showIndex={false} />
                </section>
              ) : null}
              {data && data.albums.length > 0 ? (
                <section aria-label="Álbumes">
                  <SectionHeader title="Álbumes" />
                  <div className="flex flex-wrap gap-1">
                    {data.albums.map((a) => (
                      <AlbumCard key={a.id} album={a} nav={nav} />
                    ))}
                  </div>
                </section>
              ) : null}
              {data && data.artists.length > 0 ? (
                <section aria-label="Artistas">
                  <SectionHeader title="Artistas" />
                  <div className="flex flex-wrap gap-1">
                    {data.artists.map((a) => (
                      <ArtistCard key={a.id} artist={a} nav={nav} />
                    ))}
                  </div>
                </section>
              ) : null}
              {data && data.playlists && data.playlists.length > 0 ? (
                <section aria-label="Playlists">
                  <SectionHeader title="Playlists" />
                  <div className="flex flex-wrap gap-1">
                    {data.playlists.map((p) => (
                      <PlaylistCard key={p.id} playlist={p} nav={nav} />
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {tab === "song" ? (
            <section aria-label="Resultados de canciones">
              <TrackList
                tracks={data?.tracks ?? []}
                nav={nav}
                showIndex={false}
                showAlbum
              />
            </section>
          ) : null}

          {tab === "album" ? (
            <section aria-label="Resultados de álbumes">
              <div className="flex flex-wrap gap-1">
                {(data?.albums ?? []).map((a) => (
                  <AlbumCard key={a.id} album={a} nav={nav} />
                ))}
              </div>
            </section>
          ) : null}

          {tab === "artist" ? (
            <section aria-label="Resultados de artistas">
              <div className="flex flex-wrap gap-1">
                {(data?.artists ?? []).map((a) => (
                  <ArtistCard key={a.id} artist={a} nav={nav} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
