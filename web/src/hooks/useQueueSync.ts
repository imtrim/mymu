import { useEffect } from "react";

import { api, type Track } from "@/api";
import { usePlayer } from "@/player";

const CHUNK = 1000;

export async function syncQueue() {
  const ids = [...new Set(usePlayer.getState().queue.map((track) => track.id))];
  if (ids.length === 0) {
    return;
  }
  const fresh = new Map<string, Track>();
  for (let start = 0; start < ids.length; start += CHUNK) {
    const { tracks } = await api.lookupTracks(ids.slice(start, start + CHUNK));
    for (const track of tracks) {
      fresh.set(track.id, track);
    }
  }
  const missing = new Set(ids.filter((id) => !fresh.has(id)));
  usePlayer.getState().reconcile(fresh, missing);
}

export function useQueueSync(userId: string | undefined) {
  useEffect(() => {
    if (userId) {
      void syncQueue().catch(() => undefined);
    }
  }, [userId]);
}
