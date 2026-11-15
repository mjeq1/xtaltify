/**
 * Pistas de navegación a álbumes (solo cliente).
 *
 * Las tarjetas de álbum conocen su título y artista, pero la navegación
 * solo lleva el ID — y los álbumes de la búsqueda vía Piped llegan con
 * IDs OLAK5uy_ que youtubei.js no acepta. Al tocar una tarjeta se
 * guarda aquí esa pista para que getAlbum pueda resolver el álbum por
 * nombre+artista en el servidor aunque el ID no sirva.
 */

export interface AlbumHint {
  title: string;
  artist?: string;
}

const MAX = 60;
const STORE_KEY = "xt.album-hints";

/** Carga los hints de sessionStorage: tras una recarga (o reconexión
 *  HMR cuando muere el dev server) el Map en memoria renace vacío y
 *  el usuario perdía la resolución por pista de los álbumes abiertos. */
function loadHints(): Map<string, AlbumHint> {
  const m = new Map<string, AlbumHint>();
  if (typeof window === "undefined") return m;
  try {
    const raw = window.sessionStorage.getItem(STORE_KEY);
    if (raw) {
      for (const [id, hint] of JSON.parse(raw) as [string, AlbumHint][]) {
        if (id && hint?.title) m.set(id, hint);
      }
    }
  } catch {
    /* sessionStorage no disponible o corrupto: arrancamos vacío */
  }
  return m;
}

function persistHints() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      STORE_KEY,
      JSON.stringify([...hints.entries()])
    );
  } catch {
    /* cuota llena u ocupado: no es fatal */
  }
}

const hints = loadHints();

/** Guarda la pista de un álbum justo antes de navegar a él. */
export function rememberAlbumHint(id: string | undefined, hint: AlbumHint) {
  if (!id || !hint.title) return;
  if (hints.size >= MAX) {
    const oldest = hints.keys().next().value;
    if (oldest !== undefined) hints.delete(oldest);
  }
  hints.set(id, hint);
  persistHints();
}

export function getAlbumHint(id: string | undefined): AlbumHint | undefined {
  if (!id) return undefined;
  return hints.get(id);
}
