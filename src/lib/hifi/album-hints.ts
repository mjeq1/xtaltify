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
const hints = new Map<string, AlbumHint>();

/** Guarda la pista de un álbum justo antes de navegar a él. */
export function rememberAlbumHint(id: string | undefined, hint: AlbumHint) {
  if (!id || !hint.title) return;
  if (hints.size >= MAX) {
    const oldest = hints.keys().next().value;
    if (oldest !== undefined) hints.delete(oldest);
  }
  hints.set(id, hint);
}

export function getAlbumHint(id: string | undefined): AlbumHint | undefined {
  if (!id) return undefined;
  return hints.get(id);
}
