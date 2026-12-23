import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Music2, Sparkles } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { api, ApiError, type SearchResults } from "@/api";
import { AlbumCard, ArtistCard } from "@/components/MediaCard";
import { SearchBox } from "@/components/search/SearchBox";
import { useSearchState } from "@/components/search/useSearchState";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { TrackList } from "@/components/TrackList";
import { RailSkeleton, TrackListSkeleton } from "@/components/ui/skeleton";
import { usePlayCollection } from "@/hooks/usePlayCollection";
import { usePlayer } from "@/player";
import { qk } from "@/queries";
import { tracksLabel } from "@/lib/plural";
import { filterText, fromParams, toParams } from "@/lib/search";

const emptyResults: SearchResults = { artists: [], albums: [], tracks: [] };

export function SearchPage() {
  const [params] = useSearchParams();
  const [state, setState] = useSearchState();
  const key = toParams(fromParams(params)).toString();
  const [debouncedKey, setDebouncedKey] = useState(key);
  const { busyId, playAlbum, playArtist } = usePlayCollection();
  const playTrack = usePlayer((state) => state.playTrack);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedKey(key), 250);
    return () => window.clearTimeout(timer);
  }, [key]);

  const searchQuery = useQuery({
    queryKey: qk.search(debouncedKey),
    queryFn: () => api.search(new URLSearchParams(debouncedKey)),
    enabled: debouncedKey.length > 0,
    placeholderData: keepPreviousData,
  });
  const results = debouncedKey ? (searchQuery.data ?? emptyResults) : emptyResults;
  const genresQuery = useQuery({ queryKey: qk.genres(), queryFn: () => api.genres() });
  const genres = genresQuery.data ?? [];
  const loading = searchQuery.isFetching;
  const error = searchQuery.error instanceof ApiError ? searchQuery.error.message : null;

  const hasResults =
    results.artists.length > 0 || results.albums.length > 0 || results.tracks.length > 0;
  const active = key.length > 0;
  const described = fromParams(params);
  const description = [
    described.text.trim() ? `«${described.text.trim()}»` : null,
    ...described.filters.map((filter) => filterText(filter)),
  ]
    .filter(Boolean)
    .join(", ");
  const rail =
    "no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:grid md:grid-cols-4 md:gap-4 md:overflow-visible md:px-0 lg:grid-cols-5";

  return (
    <div className="space-y-6">
      <PageHeader title="Search" />

      <SearchBox
        state={state}
        onChange={setState}
        placeholder="Artists, albums, tracks"
        className="md:hidden"
        fieldClassName="min-h-11 rounded-xl bg-muted"
      />

      {error && <div className="mc-surface p-4 text-sm text-destructive">{error}</div>}

      {!active && genres.length > 0 && (
        <section>
          <h2 className="mc-section-title mb-3">Genres</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {genres.map((genre) => (
              <Link
                key={genre.id}
                to={`/search?genre=${encodeURIComponent(genre.name)}`}
                className="mc-surface relative flex h-[88px] flex-col justify-between overflow-hidden p-3.5 transition-transform duration-200 active:scale-[0.97]"
              >
                <span
                  className="pointer-events-none absolute -right-2 -top-4 select-none text-[72px] font-black leading-none text-foreground/[0.06]"
                  aria-hidden="true"
                >
                  {genre.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="text-[13px] tabular-nums text-muted-foreground">
                  {tracksLabel(genre.track_count)}
                </span>
                <span className="relative truncate text-[15px] font-semibold">{genre.name}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!active && genres.length === 0 && !error && (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" />}
          title="What do you want to hear?"
          description="Search by title, artist or album. Filters: artist:, album:, genre:, year:, format:, has:"
        />
      )}

      {loading && !hasResults && active && (
        <div className="space-y-6">
          <RailSkeleton round count={4} />
          <TrackListSkeleton rows={5} />
        </div>
      )}

      {!loading && !error && active && !hasResults && (
        <EmptyState
          icon={<Music2 className="h-5 w-5" />}
          title="Nothing found"
          description={description ? `No results for ${description}.` : "Try a different query."}
        />
      )}

      {active && results.artists.length > 0 && (
        <section>
          <h2 className="mc-section-title mb-3">Artists</h2>
          <div className={rail}>
            {results.artists.map((artist) => (
              <ArtistCard
                key={artist.id}
                artist={artist}
                busy={busyId === artist.id}
                onPlay={() => void playArtist(artist.id)}
                className="w-[30vw] max-w-36 shrink-0 snap-start md:w-auto md:max-w-none"
              />
            ))}
          </div>
        </section>
      )}

      {active && results.albums.length > 0 && (
        <section>
          <h2 className="mc-section-title mb-3">Albums</h2>
          <div className={rail}>
            {results.albums.map((album) => (
              <AlbumCard
                key={album.id}
                album={album}
                busy={busyId === album.id}
                onPlay={() => void playAlbum(album.id)}
                className="w-[42vw] max-w-44 shrink-0 snap-start md:w-auto md:max-w-none"
              />
            ))}
          </div>
        </section>
      )}

      {active && results.tracks.length > 0 && (
        <section>
          <h2 className="mc-section-title mb-1 md:mb-3">Tracks</h2>
          <TrackList tracks={results.tracks} onPlay={(track, queue) => playTrack(track, queue)} />
        </section>
      )}
    </div>
  );
}
