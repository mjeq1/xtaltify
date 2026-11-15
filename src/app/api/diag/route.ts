export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Diagnóstico de despliegue (temporal).
 *
 * En Vercel cada ruta API es una lambda independiente. Las rutas que
 * importan @/lib/ytm (youtubei.js / jsdom / bgutils-js externos) morían
 * con 500 vacío antes de ejecutar su handler. Esta ruta importa cada
 * eslabón EN VIVO dentro de un try/catch — y como es su propia lambda,
 * puede reportar el error exacto que mata a las demás.
 *
 * Los import() llevan especificadores LITERALES para que el bundler los
 * resuelva (un import con variable revienta con "expression is too
 * dynamic" y no diagnosticaría nada).
 */
export async function GET() {
  const diag: Record<string, unknown> = {
    node: process.version,
    vercel: process.env.VERCEL ? "sí" : "no",
    region: process.env.VERCEL_REGION ?? null,
  };

  const probes: Array<[string, () => Promise<unknown>]> = [
    ["jsdom", () => import("jsdom")],
    ["youtubei.js", () => import("youtubei.js")],
    ["bgutils-js/botguard", () => import("bgutils-js/botguard")],
    ["bgutils-js/webpo", () => import("bgutils-js/webpo")],
  ];

  for (const [name, load] of probes) {
    try {
      await load();
      diag[name] = "ok";
    } catch (e) {
      const err = e as Error;
      diag[name] = `${err.name}: ${err.message}`;
    }
  }

  try {
    const ytm = await import("@/lib/ytm");
    diag["lib/ytm"] = `ok (${Object.keys(ytm).length} exports)`;
  } catch (e) {
    const err = e as Error;
    diag["lib/ytm"] = `${err.name}: ${err.message}`;
    diag["lib/ytm-stack"] = (err.stack ?? "")
      .split("\n")
      .slice(0, 6)
      .join(" ⏎ ");
  }

  return Response.json(diag);
}
