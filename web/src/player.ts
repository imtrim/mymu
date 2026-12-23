import { create } from "zustand";
import { persist, type PersistStorage } from "zustand/middleware";

import type { Track } from "@/api";

export type RepeatMode = "off" | "all" | "one";

type PlayerState = {
  queue: Track[];
  index: number;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  seekRequest: { time: number; id: number } | null;
  playTrack: (track: Track, queue?: Track[]) => void;
  playAt: (index: number) => void;
  playNext: (track: Track) => void;
  addToQueue: (track: Track) => void;
  removeAt: (index: number) => void;
  moveInQueue: (from: number, to: number) => void;
  clearQueue: () => void;
  setPlaying: (playing: boolean) => void;
  toggle: () => void;
  next: () => void;
  trackEnded: () => void;
  previous: () => void;
  setCurrentTime: (time: number) => void;
  setDuration: (duration: number) => void;
  setVolume: (volume: number) => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  reconcile: (fresh: Map<string, Track>, missing: Set<string>) => void;
};

type Persisted = Pick<PlayerState, "queue" | "index" | "volume" | "shuffle" | "repeat">;

function shuffleRest(queue: Track[], keep: number) {
  const current = queue[keep];
  const rest = queue.filter((_, position) => position !== keep);
  for (let position = rest.length - 1; position > 0; position -= 1) {
    const swap = Math.floor(Math.random() * (position + 1));
    [rest[position], rest[swap]] = [rest[swap], rest[position]];
  }
  return current ? [current, ...rest] : rest;
}

let lastPersisted: Persisted | null = null;

const playerStorage: PersistStorage<Persisted> = {
  getItem: (name) => {
    const raw = localStorage.getItem(name);
    if (!raw) {
      return null;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    const state = value.state;
    const previous = lastPersisted;
    if (
      previous &&
      previous.queue === state.queue &&
      previous.index === state.index &&
      previous.volume === state.volume &&
      previous.shuffle === state.shuffle &&
      previous.repeat === state.repeat
    ) {
      return;
    }
    lastPersisted = state;
    try {
      localStorage.setItem(name, JSON.stringify(value));
    } catch {
      return;
    }
  },
  removeItem: (name) => localStorage.removeItem(name),
};

export const usePlayer = create<PlayerState>()(
  persist(
    (set, get) => ({
      queue: [],
      index: 0,
      playing: false,
      currentTime: 0,
      duration: 0,
      volume: 0.8,
      shuffle: false,
      repeat: "off",
      seekRequest: null,

      playTrack: (track, queue) => {
        const baseQueue = queue && queue.length > 0 ? queue : [track];
        const found = Math.max(
          0,
          baseQueue.findIndex((item) => item.id === track.id),
        );
        const shuffle = get().shuffle && baseQueue.length > 1;
        const nextQueue = shuffle ? shuffleRest(baseQueue, found) : baseQueue;

        set({
          queue: nextQueue,
          index: shuffle ? 0 : found,
          playing: true,
          currentTime: 0,
          duration: 0,
        });
      },

      playAt: (index) => {
        const { queue } = get();
        if (index < 0 || index >= queue.length) {
          return;
        }
        set({ index, playing: true, currentTime: 0, duration: 0 });
      },

      playNext: (track) => {
        const { queue, index } = get();
        if (queue.length === 0) {
          get().playTrack(track);
          return;
        }
        const nextQueue = [...queue];
        nextQueue.splice(index + 1, 0, track);
        set({ queue: nextQueue });
      },

      addToQueue: (track) => {
        const { queue } = get();
        if (queue.length === 0) {
          get().playTrack(track);
          return;
        }
        set({ queue: [...queue, track] });
      },

      removeAt: (index) => {
        const { queue, index: current } = get();
        if (index < 0 || index >= queue.length) {
          return;
        }

        const nextQueue = queue.filter((_, position) => position !== index);
        if (nextQueue.length === 0) {
          set({ queue: [], index: 0, playing: false, currentTime: 0, duration: 0 });
          return;
        }

        if (index < current) {
          set({ queue: nextQueue, index: current - 1 });
          return;
        }

        if (index === current) {
          set({
            queue: nextQueue,
            index: Math.min(current, nextQueue.length - 1),
            currentTime: 0,
            duration: 0,
            playing: true,
          });
          return;
        }

        set({ queue: nextQueue });
      },

      moveInQueue: (from, to) => {
        const { queue, index } = get();
        if (from === to || from < 0 || to < 0 || from >= queue.length || to >= queue.length) {
          return;
        }
        const nextQueue = [...queue];
        const [moved] = nextQueue.splice(from, 1);
        nextQueue.splice(to, 0, moved);
        let nextIndex = index;
        if (from === index) {
          nextIndex = to;
        } else if (from < index && to >= index) {
          nextIndex = index - 1;
        } else if (from > index && to <= index) {
          nextIndex = index + 1;
        }
        set({ queue: nextQueue, index: nextIndex });
      },

      clearQueue: () =>
        set({ queue: [], index: 0, playing: false, currentTime: 0, duration: 0 }),

      setPlaying: (playing) => set({ playing }),

      toggle: () => {
        if (get().queue.length === 0) {
          return;
        }
        set({ playing: !get().playing });
      },

      next: () => {
        const { index, queue, repeat } = get();
        if (queue.length === 0) {
          return;
        }
        if (index + 1 < queue.length) {
          set({ index: index + 1, currentTime: 0, duration: 0, playing: true });
        } else if (repeat !== "off") {
          set({ index: 0, currentTime: 0, duration: 0, playing: true });
        } else {
          set({ playing: false });
        }
      },

      trackEnded: () => {
        if (get().repeat === "one" && get().queue.length > 0) {
          set({ currentTime: 0, playing: true, seekRequest: { time: 0, id: Date.now() } });
          return;
        }
        get().next();
      },

      previous: () => {
        const { index, currentTime, queue, repeat } = get();
        if (queue.length === 0) {
          return;
        }
        if (currentTime > 3 || (index === 0 && repeat === "off")) {
          set({ currentTime: 0, seekRequest: { time: 0, id: Date.now() } });
          return;
        }
        if (index > 0) {
          set({ index: index - 1, currentTime: 0, duration: 0, playing: true });
        } else if (repeat === "all") {
          set({ index: queue.length - 1, currentTime: 0, duration: 0, playing: true });
        }
      },

      setCurrentTime: (currentTime) => set({ currentTime }),
      setDuration: (duration) => set({ duration }),
      setVolume: (volume) => set({ volume }),

      toggleShuffle: () => {
        const { queue, index, shuffle } = get();
        if (queue.length <= 1) {
          set({ shuffle: !shuffle });
          return;
        }
        if (shuffle) {
          set({ shuffle: false });
          return;
        }
        set({ queue: shuffleRest(queue, index), index: 0, shuffle: true });
      },

      cycleRepeat: () => {
        const { repeat } = get();
        set({ repeat: repeat === "off" ? "all" : repeat === "all" ? "one" : "off" });
      },

      reconcile: (fresh, missing) => {
        const { queue, index } = get();
        const current = queue[index];
        const kept = queue.filter((track) => !missing.has(track.id));
        const nextQueue = kept.map((track) => fresh.get(track.id) ?? track);
        if (nextQueue.length === 0) {
          set({ queue: [], index: 0, playing: false, currentTime: 0, duration: 0 });
          return;
        }
        if (current && !missing.has(current.id)) {
          set({ queue: nextQueue, index: kept.indexOf(current) });
          return;
        }
        const before = queue.slice(0, index).filter((track) => !missing.has(track.id)).length;
        set({
          queue: nextQueue,
          index: Math.min(before, nextQueue.length - 1),
          playing: false,
          currentTime: 0,
          duration: 0,
        });
      },
    }),
    {
      name: "mc-player",
      storage: playerStorage,
      partialize: (state) => ({
        queue: state.queue,
        index: state.index,
        volume: state.volume,
        shuffle: state.shuffle,
        repeat: state.repeat,
      }),
    },
  ),
);
