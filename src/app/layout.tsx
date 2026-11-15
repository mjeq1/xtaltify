import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

/* Inter en TODA la interfaz: la variable se aplica al <body> y el tema
   (globals.css) la enlaza como --font-sans, así que heredan absolutamente
   todos los textos (vistas, reproductor, cola, hojas, toasts…).
   next/font la sirve self-hosted desde nuestro origen: sin red externa
   en producción y sin parpadeo de fuente del sistema. */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin", "latin-ext"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "xtaltify",
  description:
    "Reproductor de música minimalista: busca canciones, álbumes y artistas, crea playlists y escucha.",
  applicationName: "xtaltify",
  keywords: ["música", "reproductor", "streaming", "playlists", "xtaltify"],
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className="dark" suppressHydrationWarning>
      <body
        className={`${inter.variable} antialiased bg-black text-zinc-100`}
      >
        {children}
        <Toaster
          theme="dark"
          position="bottom-center"
          offset={{ bottom: 170 }}
          toastOptions={{
            style: {
              /* Mismo material esmerilado que .glass-deep: capa oscura
                 + blur básico 20px para que se vea sobre cualquier fondo. */
              background: "rgba(24, 24, 27, 0.72)",
              border: "1px solid rgba(255,255,255,0.14)",
              backdropFilter: "blur(20px) saturate(150%)",
              WebkitBackdropFilter: "blur(20px) saturate(1.5)",
              color: "#f4f4f5",
            },
          }}
        />
      </body>
    </html>
  );
}
