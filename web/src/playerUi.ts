import { create } from "zustand";

import type { FullscreenPanel } from "@/components/FullscreenPlayer";

type Expanded = { panel?: FullscreenPanel | null };

export type ServedQuality = { trackId: string; quality: string; ready: boolean };

type PlayerUiState = {
  expanded: Expanded | null;
  expand: (state?: Expanded) => void;
  collapse: () => void;
  quality: string;
  setQuality: (quality: string) => void;
  served: ServedQuality | null;
  setServed: (served: ServedQuality | null) => void;
};

export const qualityOptions = [
  { value: "original", label: "Original" },
  { value: "mp3-320", label: "MP3 320" },
  { value: "mp3-192", label: "MP3 192" },
  { value: "mp3-128", label: "MP3 128" },
];

export function qualityLabel(value: string) {
  return qualityOptions.find((option) => option.value === value)?.label ?? value;
}

function readQuality() {
  try {
    const stored = localStorage.getItem("mc-quality") ?? "original";
    const migrated = /^\d+$/.test(stored) ? `mp3-${stored}` : stored;
    return qualityOptions.some((option) => option.value === migrated) ? migrated : "original";
  } catch {
    return "original";
  }
}

export const usePlayerUi = create<PlayerUiState>()((set) => ({
  expanded: null,
  expand: (state = {}) => set({ expanded: state }),
  collapse: () => set({ expanded: null }),
  quality: readQuality(),
  served: null,
  setServed: (served) => set({ served }),
  setQuality: (quality) => {
    set({ quality });
    try {
      localStorage.setItem("mc-quality", quality);
    } catch {
      return;
    }
  },
}));
