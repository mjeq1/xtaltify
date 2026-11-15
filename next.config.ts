import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* Paquetes solo-servidor que no deben empaquetarse */
  serverExternalPackages: ["youtubei.js", "bgutils-js", "jsdom"],
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
