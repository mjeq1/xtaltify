<p align="center">
  <img src="assets/banner.png" alt="xtaltify banner">
</p>

<h1 align="center">xtaltify</h1>

<p align="center">
  <strong>Reproductor de música minimalista para la web.</strong><br>
  Busca canciones, álbumes y artistas, crea playlists y escucha con letras sincronizadas.
</p>

<p align="center">
  <a href="https://xtalj.com"><img src="https://img.shields.io/badge/Web-xtalj.com-E11D48?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Sitio web xtalj.com"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4">
  <img src="https://img.shields.io/badge/Bun-runtime-F9F9F9?logo=bun&logoColor=black" alt="Bun">
</p>

## Descripción

**xtaltify** es un reproductor de música web con una interfaz oscura de cristal líquido, pensada primero para móvil. Permite explorar música, reproducir pistas, guardar favoritos, crear playlists y ver letras sincronizadas sin salir de la aplicación.

Puedes usarlo en [xtalj.com](https://xtalj.com).

## Características

- **Búsqueda global**: encuentra canciones, álbumes y artistas.
- **Letras sincronizadas**: sigue la letra mientras suena la canción.
- **Biblioteca local**: guarda favoritos, playlists, recientes y volumen en el navegador.
- **Reproductor completo**: barra de reproducción, cola, vista de reproducción actual y controles de audio.
- **Diseño líquido**: interfaz oscura con efectos de cristal, animaciones suaves y navegación por pestañas.
- **Móvil primero**: gestos táctiles, navegación inferior y adaptación a pantallas pequeñas.
- **Sin cuenta ni base de datos**: tu biblioteca vive en el almacenamiento local del navegador.

## Tecnologías

| Capa | Herramientas |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| Lenguaje | TypeScript 5 |
| Estilos | Tailwind CSS 4, shadcn/ui, Radix UI |
| Estado | Zustand con persistencia local |
| Animación | Framer Motion |
| Audio y metadatos | youtubei.js, bgutils-js |
| Letras | am-lyrics, API interna de letras |
| Imágenes | sharp, rutas API para portadas |
| Iconos | lucide-react |
| Runtime | Bun |

## Requisitos

- Node.js **24.x**.
- [Bun](https://bun.sh/) para instalar dependencias y ejecutar los scripts.
- `bash` para los scripts de desarrollo y build (Linux, macOS o WSL).

No se necesitan variables de entorno para desarrollo local.

## Inicio rápido

```bash
# Instalar dependencias
bun install

# Desarrollo
bun run dev

# Build de producción
bun run build

# Ejecutar el build
bun run start

# Revisar el código
bun run lint
```

`bun run dev` usa `scripts/dev-supervisor.sh`. `bun run build` ejecuta el build de Next.js y, en modo self-hosting, completa la carpeta standalone con los archivos estáticos y `public/`.

## Despliegue

- **Vercel**: el proyecto se despliega en Vercel sin configuración extra. `next.config.ts` detecta `VERCEL` y omite `output: "standalone"`.
- **Self-hosting**: `bun run build` genera `.next/standalone`, y `bun run start` inicia `.next/standalone/server.js`.

## Estructura del proyecto

```text
xtaltify/
├── assets/
│   └── banner.png
├── public/
│   ├── logo.svg
│   ├── xtaltify.png
│   └── ...
├── scripts/
│   ├── build.sh
│   └── dev-supervisor.sh
├── src/
│   ├── app/
│   │   ├── api/          # Rutas de búsqueda, stream, letras, portadas, radio...
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components/
│   │   ├── mono/         # Reproductor, vistas, cola, letras, navegación
│   │   └── ui/           # Componentes shadcn/ui
│   ├── hooks/            # Motor de audio y hooks de interfaz
│   └── lib/              # Store, clientes de música, letras, portadas
├── package.json
└── next.config.ts
```

## Créditos

xtaltify existe gracias al trabajo de la comunidad de software libre: Next.js, React, TypeScript, Tailwind CSS, youtubei.js, bgutils-js, am-lyrics, lucide-react, framer-motion, Radix UI, shadcn/ui, vaul, Zustand, sonner, sharp, Inter y Bun.

## Autor

**xtalj**

- Web: [xtalj.com](https://xtalj.com)
- Instagram: [@xtalj](https://www.instagram.com/xtalj)

## Aviso legal

xtaltify es un proyecto independiente y no está afiliado a YouTube, YouTube Music ni a ninguna otra plataforma. La música pertenece a sus respectivos artistas y propietarios.
