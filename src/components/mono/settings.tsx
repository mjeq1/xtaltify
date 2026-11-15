"use client";

import { useCallback, useState } from "react";
import { Loader2, Music, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useAppStore } from "@/lib/store";
import { QUALITY_LABELS, QUALITY_ORDER } from "@/lib/hifi/types";
import { clearHomeCache } from "@/lib/hifi/client";
import { ytmPing } from "@/lib/ytm/client";

type FuenteEstado = {
  status: "idle" | "testing" | "ok" | "error";
  detail?: string;
};

export function SettingsDialog() {
  const open = useAppStore((s) => s.settingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const quality = useAppStore((s) => s.quality);
  const setQuality = useAppStore((s) => s.setQuality);

  const [ytmState, setYtmState] = useState<FuenteEstado>({ status: "idle" });

  const runYtmTest = useCallback(async () => {
    setYtmState({ status: "testing" });
    const res = await ytmPing();
    if (res.ok) {
      setYtmState({
        status: "ok",
        detail: `${res.ms} ms${
          res.base ? ` · ${res.base.replace(/^https:\/\//, "")}` : ""
        }`,
      });
      clearHomeCache();
      toast.success("YouTube Music operativo", {
        description: `Búsqueda y catálogo listos${
          res.full
            ? " · audio directo desde tu navegador"
            : " · audio pendiente (instancia lenta)"
        }`,
        duration: 6000,
      });
    } else {
      setYtmState({ status: "error", detail: res.error });
      toast.error("YouTube Music no respondió", { description: res.error });
    }
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="glass-deep max-h-[85vh] overflow-y-auto rounded-2xl border-0 text-zinc-100 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-bold text-white">
            <Music size={18} /> Ajustes
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            Fuente de música y preferencias de reproducción.
          </DialogDescription>
        </DialogHeader>

        {/* YouTube Music */}
        <section className="rounded-lg border border-white/10 bg-black/20 p-4">
          <div className="mb-2 flex items-center gap-2">
            <p className="text-sm font-bold text-white">Fuente de música</p>
            {ytmState.status === "ok" ? (
              <span className="ml-auto flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400" /> Operativa
                {ytmState.detail ? ` · ${ytmState.detail}` : ""}
              </span>
            ) : ytmState.status === "error" ? (
              <span className="ml-auto flex items-center gap-1.5 text-[11px] font-semibold text-red-300">
                <span className="h-2 w-2 rounded-full bg-red-400" /> Sin conexión
              </span>
            ) : null}
          </div>
          <p className="mb-3 text-xs leading-relaxed text-zinc-400">
            <span className="font-semibold text-zinc-200">YouTube Music</span>{" "}
            alimenta el catálogo: la búsqueda pasa por nuestro servidor y el
            audio se sirve directamente en tu navegador desde instancias
            públicas. Si una falla, la app prueba otra automáticamente.
          </p>
          <Button
            onClick={() => void runYtmTest()}
            disabled={ytmState.status === "testing"}
            variant="outline"
            className="h-8 rounded-full border-white/20 bg-transparent px-3 text-xs font-semibold text-white hover:bg-white/10"
          >
            {ytmState.status === "testing" ? (
              <Loader2 size={13} className="mr-1 animate-spin" />
            ) : (
              <RefreshCw size={13} className="mr-1" />
            )}
            Comprobar conexión
          </Button>
        </section>

        {/* Calidad */}
        <section className="rounded-lg border border-white/10 bg-black/20 p-4">
          <p className="mb-1 text-sm font-bold text-white">Calidad preferida</p>
          <p className="mb-3 text-xs text-zinc-500">
            Se aplica cuando la fuente de respaldo ofrece varias opciones; en
            YouTube Music se reproduce siempre la mejor pista disponible.
          </p>
          <Select
            value={quality}
            onValueChange={(v) => setQuality(v as typeof quality)}
          >
            <SelectTrigger className="w-full border-white/15 bg-zinc-900 text-sm text-white">
              <SelectValue placeholder="Elige calidad" />
            </SelectTrigger>
            <SelectContent className="glass-deep border-0 text-zinc-100">
              {QUALITY_ORDER.map((q) => (
                <SelectItem key={q} value={q} className="text-sm">
                  {QUALITY_LABELS[q]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </section>

        <p className="px-1 text-[11px] leading-relaxed text-zinc-600">
          Monocromo reproduce sin anuncios y no almacena tu biblioteca en
          ningún servidor: todo vive en tu navegador.
        </p>
      </DialogContent>
    </Dialog>
  );
}
