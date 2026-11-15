"use client";

import { useState } from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAppStore } from "@/lib/store";
import type { Track } from "@/lib/types";

interface CreateDialogState {
  open: boolean;
  pendingTrack: Track | null;
  openCreate: (track?: Track) => void;
  close: () => void;
}

export const useCreateDialog = create<CreateDialogState>((set) => ({
  open: false,
  pendingTrack: null,
  openCreate: (track) => set({ open: true, pendingTrack: track ?? null }),
  close: () => set({ open: false, pendingTrack: null }),
}));

export const openCreateDialog = (track?: Track) =>
  useCreateDialog.getState().openCreate(track);

export function CreatePlaylistDialog() {
  const { open, pendingTrack, close } = useCreateDialog();
  const playlists = useAppStore((s) => s.playlists);
  const createPlaylist = useAppStore((s) => s.createPlaylist);
  const addToPlaylist = useAppStore((s) => s.addToPlaylist);
  const [name, setName] = useState("");
  const [prevOpen, setPrevOpen] = useState(false);

  /* Ajuste de estado durante el render (patrón recomendado por React) */
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setName(`Mi playlist #${playlists.length + 1}`);
  }

  const submit = () => {
    const id = createPlaylist(name);
    if (pendingTrack) addToPlaylist(id, pendingTrack);
    toast(pendingTrack ? "Playlist creada · pista añadida" : "Playlist creada", {
          });
    close();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? null : close())}>
      <DialogContent className="glass-deep rounded-2xl border-0 text-zinc-100 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-white">Nueva playlist</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
          }}
          className="rounded-full border-white/15 bg-black/30 text-white placeholder:text-zinc-500"
          placeholder="Mi playlist"
        />
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={close}
            className="text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            Cancelar
          </Button>
          <Button
            onClick={submit}
            className="bg-white text-black hover:bg-zinc-200"
          >
            Crear
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
