import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

/**
 * true solo tras la hidratación en cliente (evita mismatch SSR/localStorage).
 */
export function useMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}
