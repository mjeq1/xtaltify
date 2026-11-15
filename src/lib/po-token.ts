/**
 * Generador de PO Tokens (Proof of Origin) de YouTube vía BotGuard.
 *
 * YouTube exige PO tokens para reproducir contenido musical desde IPs de
 * datacenter. El flujo (idéntico al de bgutil-ytdlp-pot-provider):
 *  1. Se descarga la home de YouTube y se extraen el ytcfg y el reto (ytAtN).
 *  2. Se ejecuta el intérprete de BotGuard en una JSDOM.
 *  3. Se hace snapshot del reto y se intercambia por un integrity token.
 *  4. Se crean PO tokens ligados a un "content binding" (visitor data o videoId).
 *
 * Solo servidor. El minter se cachea (TTL ~12 h) y cada token ~6 h.
 */
import { BotGuardClient } from "bgutils-js/botguard";
import { WebPoMinter } from "bgutils-js/webpo";
import {
  buildURL,
  getHeaders,
  USER_AGENT,
  parseLooseJSON,
} from "bgutils-js/utils";

/* NOTA: jsdom NO se importa aquí estáticamente. Su cadena de
   subdependencias (html-encoding-sniffer → @exodus/bytes) mataba la
   carga del grafo completo de @/lib/ytm en las lambdas de Vercel
   (require() de un módulo ESM). Se carga en vivo en createMinter() y,
   si el entorno no lo soporta, el fallo queda acotado a la minta de PO
   tokens (que ya degrada devolviendo null). */

const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

let minterPromise: Promise<WebPoMinter> | null = null;
const tokenCache = new Map<string, { token: string; expires: number }>();

async function createMinter(): Promise<WebPoMinter> {
  /* Carga diferida de jsdom: ver la nota de imports arriba. */
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("", {
    url: "https://www.youtube.com",
    referrer: "https://www.youtube.com/",
    userAgent: USER_AGENT,
  });

  const pageResponse = await fetch("https://www.youtube.com", {
    headers: {
      accept: "*/*",
      "accept-language": "en-US,en;q=0.7",
      "user-agent": USER_AGENT,
    },
  });
  const pageHtml = await pageResponse.text();

  const ytConfig = pageHtml.match(/ytcfg\.set\(({.+?})\);/s)?.[1];
  if (!ytConfig) throw new Error("ytcfg no encontrado");
  (dom.window as unknown as Record<string, unknown>).yt = {
    config_: JSON.parse(ytConfig),
  };

  Object.assign(globalThis, {
    yt: (dom.window as unknown as Record<string, unknown>).yt,
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
    origin: dom.window.origin,
  });
  if (!("navigator" in globalThis)) {
    Object.defineProperty(globalThis, "navigator", {
      value: (dom.window as unknown as { navigator: Navigator }).navigator,
    });
  }

  const attMatch = pageHtml.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/);
  if (!attMatch) throw new Error("reto de atestación no encontrado");
  const attestation = parseLooseJSON(attMatch[1]) as {
    R?: { bgChallenge?: any };
  };
  const challenge = attestation?.R?.bgChallenge;
  if (!challenge?.program) throw new Error("bgChallenge no disponible");

  const interpreterUrl: string =
    challenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
  const interpreterResp = await fetch(`https:${interpreterUrl}`);
  const interpreterJs = await interpreterResp.text();
  if (interpreterJs) new Function(interpreterJs)();
  else throw new Error("no se pudo cargar el VM de BotGuard");

  const bgClient = await BotGuardClient.create({
    program: challenge.program,
    globalName: challenge.globalName,
    globalObject: globalThis,
  });

  const webPoSignalOutput: unknown[] = [];
  const botguardResponse = await bgClient.snapshot({ webPoSignalOutput });

  const integrityResp = await fetch(buildURL("GenerateIT"), {
    method: "POST",
    headers: getHeaders(),
    body: JSON.stringify([REQUEST_KEY, botguardResponse]),
  });
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] =
    (await integrityResp.json()) as [string, number, number, string];

  if (!integrityToken) throw new Error("integrity token vacío");

  return WebPoMinter.create(
    { integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken },
    webPoSignalOutput as never
  );
}

async function getMinter(): Promise<WebPoMinter> {
  if (!minterPromise) {
    minterPromise = createMinter().catch((err) => {
      minterPromise = null;
      throw err;
    });
  }
  return minterPromise;
}

/** Mint (con caché) de un PO token ligado al contentBinding dado. */
export async function getPoToken(contentBinding: string): Promise<string | null> {
  try {
    const hit = tokenCache.get(contentBinding);
    if (hit && hit.expires > Date.now()) return hit.token;

    const minter = await getMinter();
    const token = await minter.mintAsWebsafeString(contentBinding);
    if (!token) return null;
    tokenCache.set(contentBinding, {
      token,
      expires: Date.now() + TOKEN_TTL_MS,
    });
    return token;
  } catch {
    /* Sin PO token la resolución degrada a yt-dlp normal */
    return null;
  }
}
