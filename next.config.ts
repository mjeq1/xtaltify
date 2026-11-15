import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* Standalone es el modo de self-hosting (sandbox/preview, npm start).
     En Vercel NO debe activarse: Vercel empaqueta sus propias funciones a
     partir de .next y el modo standalone interfiere con su trazado de los
     serverExternalPackages (las lambdas morían con 500 vacío en todas las
     rutas /api/* que importan youtubei.js/jsdom). */
  ...(process.env.VERCEL ? {} : { output: "standalone" as const }),
  /* Paquetes solo-servidor que no deben empaquetarse */
  serverExternalPackages: ["youtubei.js", "bgutils-js", "jsdom"],
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
