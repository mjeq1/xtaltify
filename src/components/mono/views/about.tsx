"use client";

import {
  AudioLines,
  ExternalLink,
  Heart,
  Instagram,
  Search,
  Sparkles,
} from "lucide-react";

const INSTAGRAM_URL = "https://www.instagram.com/xtalj";
const INSTAGRAM_HANDLE = "@xtalj";

const FEATURES = [
  {
    icon: Search,
    title: "Explora sin límites",
    desc: "Busca canciones, álbumes y artistas de todo el mundo en segundos.",
  },
  {
    icon: AudioLines,
    title: "Letras sincronizadas",
    desc: "Sigue la letra de tus canciones en tiempo real, sílaba a sílaba.",
  },
  {
    icon: Heart,
    title: "Tu biblioteca",
    desc: "Guarda tus favoritos, crea playlists y retoma lo que dejaste escuchando.",
  },
  {
    icon: Sparkles,
    title: "Diseño de cristal líquido",
    desc: "Una interfaz luminosa y fluida, pensada primero para el móvil.",
  },
] as const;

const THANKS = [
  { name: "Next.js", desc: "Framework web de React" },
  { name: "React", desc: "Biblioteca de interfaces" },
  { name: "TypeScript", desc: "JavaScript con tipos" },
  { name: "Tailwind CSS", desc: "Estilos utility-first" },
  { name: "youtubei.js", desc: "Cliente de YouTube Music" },
  { name: "bgutils-js", desc: "Utilidades de streaming" },
  { name: "am-lyrics", desc: "Letras sincronizadas" },
  { name: "lucide-react", desc: "Iconos de código abierto" },
  { name: "framer-motion", desc: "Animaciones de interfaz" },
  { name: "Radix UI", desc: "Primitivos accesibles" },
  { name: "shadcn/ui", desc: "Componentes reutilizables" },
  { name: "vaul", desc: "Paneles deslizables" },
  { name: "zustand", desc: "Gestión de estado" },
  { name: "sonner", desc: "Notificaciones" },
  { name: "sharp", desc: "Procesamiento de imágenes" },
  { name: "Inter · Google Fonts", desc: "Tipografía" },
  { name: "Bun", desc: "Runtime de JavaScript" },
  { name: "Cloudflare", desc: "Red global y despliegue" },
] as const;

/** Sección Acerca de: encabezado, Instagram, textos genéricos,
 *  agradecimientos al open source y derechos reservados. */
export function AboutView() {
  const year = new Date().getFullYear();

  return (
    <div className="px-5 pt-3 pb-12 sm:px-8">
      <div className="mx-auto max-w-3xl">
        {/* ── Encabezado ── */}
        <header className="pt-6 sm:pt-8">
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
            xtalj
          </h1>
          <p className="mt-1 text-sm font-medium text-zinc-300 sm:text-base">
            Creador y desarrollador de xtaltify
          </p>
        </header>

        {/* ── Instagram ── */}
        <a
          href={INSTAGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="glass group relative mt-4 flex items-center gap-3.5 rounded-2xl p-4"
        >
          {/* Realce al pasar el cursor: capa superpuesta. NUNCA un filter
              (brightness) sobre un elemento .glass: invalida el
              backdrop-filter y hace parpadear el borde degradado. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-2xl bg-white/[0.08] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
          />
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-[#f58529] via-[#dd2a7b] to-[#8134af] shadow-lg ring-2 ring-white/30">
            <Instagram
              size={22}
              strokeWidth={2.5}
              className="text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.65)]"
            />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold text-white">
              {INSTAGRAM_HANDLE}
            </span>
            <span className="block text-xs text-zinc-400">
              Sígueme en Instagram
            </span>
          </span>
          <ExternalLink size={16} className="shrink-0 text-zinc-500" />
        </a>

        {/* ── Características ── */}
        <section className="glass mt-4 rounded-2xl p-5 sm:p-7">
          <ul className="space-y-4">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <li key={f.title} className="flex items-start gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-zinc-200 ring-1 ring-white/10">
                    <Icon size={18} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-bold text-white">
                      {f.title}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-zinc-400 sm:text-[13px]">
                      {f.desc}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        {/* ── Agradecimientos ── */}
        <section className="glass mt-4 rounded-2xl p-5 sm:p-7">
          <h2 className="text-lg font-black tracking-tight text-white sm:text-xl">
            Agradecimientos
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-zinc-400 sm:text-[15px]">
            xtaltify existe gracias al trabajo generoso de la comunidad del
            software libre. Gracias a todos estos repositorios y
            herramientas:
          </p>
          <ul className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {THANKS.map((t) => (
              <li
                key={t.name}
                className="flex items-baseline justify-between gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 ring-1 ring-white/[0.06]"
              >
                <span className="min-w-0 truncate text-sm font-bold text-white">
                  {t.name}
                </span>
                <span className="shrink-0 text-[11px] text-zinc-500">
                  {t.desc}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs leading-relaxed text-zinc-500">
            Y gracias a ti, por estar aquí y por escuchar música en xtaltify.
          </p>
        </section>

        {/* ── Pie ── */}
        <footer className="mt-8 space-y-2 text-center">
          <p className="text-xs font-semibold text-zinc-400">
            © {year} xtalj.com — Todos los derechos reservados.
          </p>
          <p className="mx-auto max-w-md text-[11px] leading-relaxed text-zinc-600">
            xtaltify es un proyecto independiente y no está afiliado a
            YouTube, YouTube Music ni a ninguna otra plataforma. La música
            pertenece a sus respectivos artistas y propietarios.
          </p>
        </footer>
      </div>
    </div>
  );
}
