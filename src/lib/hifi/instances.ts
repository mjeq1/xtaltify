"use client";

/**
 * Gestor de instancias API (estilo monochrome).
 *
 * - Lista por defecto: instancias públicas listadas en INSTANCES.md del
 *   proyecto monochrome (api.monochrome.tf, Lucida/qqdl, Kinoplus).
 * - El usuario puede añadir/quitar/reordenar las suyas desde Configuración.
 * - Failover: las peticiones rotan entre instancias ante 429/5xx/errores de red.
 * - Todo se persiste en localStorage.
 */

export type InstanceKind = "user" | "official" | "lucida" | "kinoplus";

export interface ApiInstance {
  /** URL base, p. ej. https://wolf.qqdl.site */
  url: string;
  kind: InstanceKind;
  /** Versión reportada por la instancia (cacheada tras un test) */
  version?: string;
  /** Resultado del último test de conexión */
  lastStatus?: "ok" | "error" | "testing";
  lastLatencyMs?: number;
  lastError?: string;
  lastTestedAt?: number;
  /** Fallos consecutivos recientes (para de-priorizar, no para eliminar) */
  failures?: number;
}

export const INSTANCE_KIND_LABELS: Record<InstanceKind, string> = {
  user: "Tuya",
  official: "Monochrome",
  lucida: "Lucida",
  kinoplus: "Kinoplus",
};

/**
 * Instancias públicas hifi-api de INSTANCES.md.
 *
 * Vacía a partir de noviembre de 2026: el ecosistema hifi-api cerró
 * (dominios estacionados o DNS muerto) y monochrome migró a su API
 * tracks.monochrome.st, integrada en la app como fuente principal
 * (ver src/lib/tracks). Los usuarios pueden añadir instancias propias
 * si alguien vuelve a alojar una compatible.
 */
export const DEFAULT_INSTANCES: ApiInstance[] = [];

const STORAGE_KEY = "monocromo-instances-v1";

interface PersistedState {
  user: ApiInstance[];
  disabledDefaults: string[];
}

const listeners = new Set<() => void>();
let snapshot: ApiInstance[] = [];
let state: PersistedState = {
  user: [],
  disabledDefaults: [],
};

function isBrowser() {
  return typeof window !== "undefined";
}

function persist() {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* almacenamiento lleno o bloqueado */
  }
}

export function computeSnapshot(): ApiInstance[] {
  const defaults = DEFAULT_INSTANCES.filter(
    (i) => !state.disabledDefaults.includes(i.url)
  );
  return [...state.user, ...defaults];
}

function emit() {
  snapshot = computeSnapshot();
  for (const l of listeners) l();
}

export const instances = {
  load() {
    if (!isBrowser()) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        state = {
          user: Array.isArray(parsed.user) ? parsed.user : [],
          disabledDefaults: Array.isArray(parsed.disabledDefaults)
            ? parsed.disabledDefaults
            : [],
        };
      }
    } catch {
      /* JSON corrupto: ignorar y usar valores por defecto */
    }
    emit();
  },

  getAll(): ApiInstance[] {
    return snapshot;
  },

  /** Instancias ordenadas para failover: las sanas primero. */
  getOrdered(): ApiInstance[] {
    const list = [...snapshot];
    list.sort((a, b) => (a.failures ?? 0) - (b.failures ?? 0));
    return list;
  },

  add(url: string): boolean {
    let clean = url.trim().replace(/\/+$/, "");
    if (!clean) return false;
    if (!/^https?:\/\//i.test(clean)) clean = `https://${clean}`;
    if (snapshot.some((i) => i.url === clean)) return false;
    state.user = [...state.user, { url: clean, kind: "user" }];
    persist();
    emit();
    return true;
  },

  remove(url: string) {
    const inst = snapshot.find((i) => i.url === url);
    if (!inst) return;
    if (inst.kind === "user") {
      state.user = state.user.filter((i) => i.url !== url);
    } else {
      state.disabledDefaults = [...state.disabledDefaults, url];
    }
    persist();
    emit();
  },

  /** Restaura las instancias por defecto (las marcadas como deshabilitadas). */
  restoreDefaults() {
    state.disabledDefaults = [];
    persist();
    emit();
  },

  hasDisabledDefaults(): boolean {
    return state.disabledDefaults.length > 0;
  },

  move(url: string, dir: -1 | 1) {
    const idx = state.user.findIndex((i) => i.url === url);
    if (idx === -1) return;
    const target = idx + dir;
    if (target < 0 || target >= state.user.length) return;
    const arr = [...state.user];
    [arr[idx], arr[target]] = [arr[target], arr[idx]];
    state.user = arr;
    persist();
    emit();
  },

  recordSuccess(url: string, latencyMs?: number, version?: string) {
    const upd = (i: ApiInstance): ApiInstance => ({
      ...i,
      lastStatus: "ok",
      lastLatencyMs: latencyMs,
      lastError: undefined,
      lastTestedAt: Date.now(),
      failures: 0,
      version: version ?? i.version,
    });
    state.user = state.user.map((i) => (i.url === url ? upd(i) : i));
    // También refrescamos la caché en memoria (snapshot)
    snapshot = snapshot.map((i) => (i.url === url ? upd(i) : i));
    persist();
    emit();
  },

  recordFailure(url: string, error: string) {
    const upd = (i: ApiInstance): ApiInstance => ({
      ...i,
      lastStatus: "error",
      lastError: error,
      lastTestedAt: Date.now(),
      failures: (i.failures ?? 0) + 1,
    });
    state.user = state.user.map((i) => (i.url === url ? upd(i) : i));
    snapshot = snapshot.map((i) => (i.url === url ? upd(i) : i));
    emit(); // no persistimos failures para no gastar escrituras
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  getSnapshot(): ApiInstance[] {
    return snapshot;
  },
};

/* Carga inicial en cliente */
if (isBrowser()) instances.load();
