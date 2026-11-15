/**
 * Arranque del servidor (Next.js instrumentation).
 *
 * Se ejecuta UNA vez al iniciar el proceso del servidor, antes de que
 * responda cualquier ruta. Aquí se corrige un problema de conectividad
 * que rompía todos los fetch salientes del servidor contra hosts con
 * IPv6 (api.piped.private.coffee, api.invidious.io, …):
 *
 *  - Node ≥ 20 activa «autoSelectFamily» (happy eyeballs): intenta
 *    IPv6 y, si no responde en 250 ms, añade IPv4. En redes sin ruta
 *    IPv6 (como este entorno de despliegue) el intento v6 se queda
 *    colgado y el fetch entero muere con ETIMEDOUT en ~300 ms —
 *    «YouTube Music (Piped) no respondió: Fallo de red» — aunque el
 *    host responda perfectamente por IPv4 (curl sí funciona porque
 *    hace fallback por sí solo).
 *
 *  - Con autoSelectFamily desactivado y «ipv4first», la conexión usa
 *    directamente la primera dirección IPv4 del host: mismo
 *    comportamiento estable que curl. Los hosts solo-IPv6 siguen
 *    funcionando (su resolución no devuelve IPv4).
 *
 * Verificado: fetch a api.piped.private.coffee pasa de ETIMEDOUT
 * (300 ms) a 200 OK (~1 s) con estos dos ajustes.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    /* Los specifiers se construyen en runtime para que el bundler no
       intente resolver node:net/node:dns al empaquetar este archivo
       también para el Edge Runtime (warning «node module in edge
       runtime»); en el runtime de Node el import funciona igual. */
    const netSpec = "node:net";
    const dnsSpec = "node:dns";
    const net = (await import(netSpec)) as typeof import("node:net");
    const dns = (await import(dnsSpec)) as typeof import("node:dns");
    if (typeof net.setDefaultAutoSelectFamily === "function") {
      net.setDefaultAutoSelectFamily(false);
    }
    dns.setDefaultResultOrder("ipv4first");
  } catch {
    /* Node sin estos ajustadores: se continúa con el comportamiento
       por defecto (la app sigue funcionando donde IPv6 esté sano). */
  }
}
