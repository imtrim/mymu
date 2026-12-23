import { useMemo } from "react";
import {
  QueryClient,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { api, type Album, type Artist, type Favorites, type Track } from "@/api";
import { syncQueue } from "@/hooks/useQueueSync";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 30 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export const qk = {
  favorites: ["favorites"] as const,
  playlists: ["playlists"] as const,
  playlist: (id: string) => ["playlist", id] as const,
  albums: ["albums"] as const,
  recentAlbums: ["albums", "recent"] as const,
  album: (id: string) => ["album", id] as const,
  artists: ["artists"] as const,
  artist: (id: string) => ["artist", id] as const,
  artistAlbums: (id: string) => ["artist", id, "albums"] as const,
  artistTracks: (id: string) => ["artist", id, "tracks"] as const,
  history: ["history"] as const,
  libraries: ["libraries"] as const,
  genres: (libraryId?: string) => ["genres", libraryId ?? "all"] as const,
  libraryPage: (view: string, params: Record<string, unknown>) => ["library", view, params] as const,
  search: (query: string) => ["search", query] as const,
  sessions: ["account", "sessions"] as const,
  tokens: ["account", "tokens"] as const,
  subsonic: ["account", "subsonic"] as const,
  admin: {
    all: ["admin"] as const,
    status: ["admin", "status"] as const,
    stats: ["admin", "stats"] as const,
    jobs: ["admin", "jobs"] as const,
    storages: ["admin", "storages"] as const,
    libraries: ["admin", "libraries"] as const,
    users: ["admin", "users"] as const,
    audit: ["admin", "audit"] as const,
  },
};

export function useFavorites() {
  return useQuery({ queryKey: qk.favorites, queryFn: api.favorites });
}

export function usePlaylists() {
  return useQuery({ queryKey: qk.playlists, queryFn: api.playlists });
}

export function useAlbumDetail(albumId: string | undefined) {
  return useQuery({
    queryKey: qk.album(albumId ?? ""),
    queryFn: () => api.album(albumId!),
    enabled: Boolean(albumId),
  });
}

export function fetchAlbum(albumId: string) {
  return queryClient.fetchQuery({ queryKey: qk.album(albumId), queryFn: () => api.album(albumId) });
}

export async function fetchArtistTracks(artistId: string) {
  const albums = await queryClient.fetchQuery({
    queryKey: qk.artistAlbums(artistId),
    queryFn: () => api.albums(artistId),
  });
  const details = await Promise.all(albums.map((album) => fetchAlbum(album.id)));
  return details.flatMap((detail) => detail.tracks);
}

type StarTarget =
  | { kind: "track"; item: Track }
  | { kind: "album"; item: Album }
  | { kind: "artist"; item: Artist };

const starCalls = {
  track: { star: api.starTrack, unstar: api.unstarTrack, list: "tracks" },
  album: { star: api.starAlbum, unstar: api.unstarAlbum, list: "albums" },
  artist: { star: api.starArtist, unstar: api.unstarArtist, list: "artists" },
} as const;

export function useStarred() {
  const favorites = useFavorites().data;
  return useMemo(
    () => ({
      tracks: new Set(favorites?.tracks.map((item) => item.id)),
      albums: new Set(favorites?.albums.map((item) => item.id)),
      artists: new Set(favorites?.artists.map((item) => item.id)),
    }),
    [favorites],
  );
}

export function useToggleStar() {
  const client = useQueryClient();
  return async (target: StarTarget, starred: boolean) => {
    const calls = starCalls[target.kind];
    await client.cancelQueries({ queryKey: qk.favorites });
    const previous = client.getQueryData<Favorites>(qk.favorites);
    if (previous) {
      const list = previous[calls.list] as { id: string }[];
      const next = starred
        ? list.filter((item) => item.id !== target.item.id)
        : [target.item, ...list.filter((item) => item.id !== target.item.id)];
      client.setQueryData<Favorites>(qk.favorites, { ...previous, [calls.list]: next } as Favorites);
    }
    try {
      await (starred ? calls.unstar(target.item.id) : calls.star(target.item.id));
    } catch (caught) {
      if (previous) {
        client.setQueryData(qk.favorites, previous);
      }
      throw caught;
    } finally {
      void client.invalidateQueries({ queryKey: qk.favorites });
    }
  };
}

export function invalidateLibraryData() {
  void syncQueue().catch(() => undefined);
  const keep: QueryKey[] = [qk.sessions, qk.tokens, qk.subsonic];
  return queryClient.invalidateQueries({
    predicate: (query) =>
      !keep.some((key) => JSON.stringify(key) === JSON.stringify(query.queryKey)),
  });
}

export function shuffled<T>(items: T[]) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}
