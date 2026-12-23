import { useState } from "react";

import type { Track } from "@/api";
import { usePlayer } from "@/player";
import { fetchAlbum, fetchArtistTracks } from "@/queries";
import { useToast } from "@/toast";

export function usePlayCollection() {
  const [busyId, setBusyId] = useState<string | null>(null);
  const playTrack = usePlayer((state) => state.playTrack);
  const { toast } = useToast();

  const run = async (id: string, load: () => Promise<Track[]>, failure: string) => {
    setBusyId(id);
    try {
      const tracks = await load();
      if (tracks.length > 0) {
        playTrack(tracks[0], tracks);
      }
    } catch {
      toast(failure, "error");
    } finally {
      setBusyId((current) => (current === id ? null : current));
    }
  };

  return {
    busyId,
    playAlbum: (albumId: string) =>
      run(albumId, async () => (await fetchAlbum(albumId)).tracks, "Couldn't play album"),
    playArtist: (artistId: string) =>
      run(artistId, () => fetchArtistTracks(artistId), "Couldn't play artist"),
  };
}
