import { create } from "zustand";

import type { FullscreenPanel } from "@/components/FullscreenPlayer";

type Expanded = { panel?: FullscreenPanel | null };

type PlayerUiState = {
  expanded: Expanded | null;
  expand: (state?: Expanded) => void;
  collapse: () => void;
  quality: string;
  setQuality: (quality: string) => void;
};

function readQuality() {
  try {
    return localStorage.getItem("mc-quality") ?? "original";
  } catch {
    return "original";
  }
}

export const qualityOptions = [
  { value: "original", label: "Оригинал" },
  { value: "320", label: "MP3 320" },
  { value: "192", label: "MP3 192" },
  { value: "128", label: "MP3 128" },
];

export const usePlayerUi = create<PlayerUiState>()((set) => ({
  expanded: null,
  expand: (state = {}) => set({ expanded: state }),
  collapse: () => set({ expanded: null }),
  quality: readQuality(),
  setQuality: (quality) => {
    set({ quality });
    try {
      localStorage.setItem("mc-quality", quality);
    } catch {
      return;
    }
  },
}));
