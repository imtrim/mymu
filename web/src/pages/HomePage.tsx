import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Library, Pause, Play } from "lucide-react";
import { Link } from "react-router-dom";

import { api, ApiError } from "@/api";
import { Artwork } from "@/components/Artwork";
import { AlbumCard, ArtistCard } from "@/components/MediaCard";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { RailSkeleton, Skeleton } from "@/components/ui/skeleton";
import { usePlayer } from "@/player";
import { qk, shuffled, useFavorites } from "@/queries";

function SectionHeader({ title, to }: { title: string; to?: string }) {
  if (!to) {
    return <h2 className="mc-section-title mb-3">{title}</h2>;
  }
  return (
    <Link to={to} className="mc-section-title mb-3 inline-flex items-center gap-1">
      {title}
      <ChevronRight className="h-5 w-5 text-muted-foreground" />
    </Link>
  );
}

const rail = "no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:gap-4 md:px-0";
const railItem = "w-[42vw] max-w-44 shrink-0 snap-start sm:w-40";

function NowPlayingProgress() {
  const progress = usePlayer((state) =>
    state.duration > 0 ? Math.min(100, Math.round((state.currentTime / state.duration) * 200) / 2) : 0,
  );
  return (
    <div className="mt-2 h-1 overflow-hidden rounded-full bg-foreground/10">
      <div className="h-full bg-foreground transition-[width] duration-300" style={{ width: `${progress}%` }} />
    </div>
  );
}

export function HomePage() {
  const albumsQuery = useQuery({ queryKey: qk.albums, queryFn: () => api.albums() });
  const recentQuery = useQuery({
    queryKey: qk.recentAlbums,
    queryFn: () => api.albumsPage({ limit: 12, offset: 0, sort: "recent" }),
  });
  const favoritesQuery = useFavorites();
  const artistsQuery = useQuery({ queryKey: qk.artists, queryFn: () => api.artists() });
  const albums = albumsQuery.data ?? [];
  const recentAlbums = recentQuery.data?.items ?? albums.slice(0, 12);
  const favorites = favoritesQuery.data ?? null;
  const artists = artistsQuery.data ?? [];
  const loading =
    albumsQuery.isLoading || favoritesQuery.isLoading || artistsQuery.isLoading;
  const error =
    albumsQuery.error ?? favoritesQuery.error ?? artistsQuery.error;

  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const track = queue[index] ?? null;

  const randomAlbums = useMemo(() => shuffled(albums).slice(0, 10), [albums]);


  return (
    <div className="space-y-8">
      <PageHeader title="Home" description="Keep listening, discover something new, or revisit your favorites." />

      {error && (
        <div className="mc-surface p-4 text-sm text-destructive">
          {error instanceof ApiError ? error.message : "Couldn't load Home"}
        </div>
      )}

      {loading ? (
        <div className="space-y-8" role="status" aria-label="Loading">
          <section>
            <Skeleton className="mb-3 h-6 w-48" />
            <RailSkeleton />
          </section>
          <section>
            <Skeleton className="mb-3 h-6 w-36" />
            <RailSkeleton round />
          </section>
        </div>
      ) : albums.length === 0 ? (
        <EmptyState
          icon={<Library className="h-5 w-5" />}
          title="Your Library is empty"
          description="Upload music or run a scan in Admin."
          action={
            <Button asChild>
              <Link to="/library">Open Library</Link>
            </Button>
          }
        />
      ) : (
        <>
          {track && (
            <section>
              <SectionHeader title="Continue listening" />
              <div className="mc-surface flex items-center gap-3 p-3">
                <Artwork
                  albumId={track.album_id}
                  title={track.album ?? track.title}
                  className="h-14 w-14 shrink-0 rounded-lg md:h-20 md:w-20"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold md:text-lg">{track.title}</p>
                  <p className="truncate text-[13px] text-muted-foreground md:text-sm">
                    {track.artist ?? "Unknown artist"}
                    {track.album ? ` · ${track.album}` : ""}
                  </p>
                  <NowPlayingProgress />
                </div>
                <Button
                  size="icon"
                  className="h-11 w-11 shrink-0 rounded-full"
                  onClick={() => setPlaying(!playing)}
                  aria-label={playing ? "Pause" : "Resume"}
                >
                  {playing ? (
                    <Pause className="h-4 w-4 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4 fill-current" />
                  )}
                </Button>
              </div>
            </section>
          )}

          <section>
            <SectionHeader title="Recently added" to="/library?view=albums" />
            <div className={rail}>
              {recentAlbums.map((album) => (
                <AlbumCard key={album.id} album={album} className={railItem} />
              ))}
            </div>
          </section>

          {favorites && (favorites.albums.length > 0 || favorites.artists.length > 0) && (
            <section>
              <SectionHeader title="Favorites" to="/favorites" />
              <div className={rail}>
                {favorites.albums.slice(0, 10).map((album) => (
                  <AlbumCard key={album.id} album={album} className={railItem} />
                ))}
                {favorites.artists.slice(0, 10).map((artist) => (
                  <ArtistCard key={artist.id} artist={artist} className={railItem} />
                ))}
              </div>
            </section>
          )}

          {artists.length > 0 && (
            <section>
              <SectionHeader title="Artists" to="/library?view=artists" />
              <div className={rail}>
                {artists.slice(0, 12).map((artist) => (
                  <ArtistCard key={artist.id} artist={artist} className="w-[30vw] max-w-36 shrink-0 snap-start sm:w-32" />
                ))}
              </div>
            </section>
          )}

          <section>
            <SectionHeader title="Random albums" />
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5">
              {randomAlbums.map((album) => (
                <AlbumCard key={album.id} album={album} />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
