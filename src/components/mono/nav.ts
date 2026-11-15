export type View =
  | { t: "home" }
  | { t: "search" }
  | { t: "album"; id: string }
  | { t: "artist"; id?: string; name: string }
  | { t: "library"; tab?: "likes" | "recents" | "playlists" }
  | { t: "playlist"; id: string }
  | { t: "about" };

export type Nav = (v: View) => void;
