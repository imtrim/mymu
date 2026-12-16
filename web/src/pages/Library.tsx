import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  Disc3,
  Grid2X2,
  History,
  List,
  ListMusic,
  Loader2,
  MicVocal,
  Music2,
  Play,
  Search,
  Shapes,
  Upload,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import { api, ApiError, type Album, type Artist, type Page, type Track } from "@/api";
import { useAuth } from "@/auth";
import { Artwork } from "@/components/Artwork";
import { AlbumCard, ArtistCard } from "@/components/MediaCard";
import { TrackList } from "@/components/TrackList";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { CardGridSkeleton, Skeleton, TrackListSkeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { canAnyLibrary, P } from "@/permissions";
import { usePlayCollection } from "@/hooks/usePlayCollection";
import { usePlayer } from "@/player";
import { qk } from "@/queries";
import { cn } from "@/lib/utils";
import { albumsLabel, artistsLabel, tracksLabel } from "@/lib/plural";

type View = "albums" | "artists" | "tracks" | "genres";
type Sort = "name" | "year" | "artist";

const PAGE_SIZE = 100;

const viewLabels: Record<View, string> = {
  albums: "Альбомы",
  artists: "Исполнители",
  tracks: "Треки",
  genres: "Жанры",
};

function LibraryMenu({ canUpload }: { canUpload: boolean }) {
  const recentQuery = useQuery({ queryKey: qk.albums, queryFn: () => api.albums() });
  const recent = (recentQuery.data ?? []).slice(0, 12);
  const rows = [
    { to: "/playlists", label: "Плейлисты", icon: ListMusic },
    { to: "/library?view=artists", label: "Исполнители", icon: MicVocal },
    { to: "/library?view=albums", label: "Альбомы", icon: Disc3 },
    { to: "/library?view=tracks", label: "Треки", icon: Music2 },
    { to: "/library?view=genres", label: "Жанры", icon: Shapes },
    { to: "/history", label: "История", icon: History },
    ...(canUpload ? [{ to: "/upload", label: "Загрузка", icon: Upload }] : []),
  ];

  return (
    <div className="space-y-7 md:hidden">
      <PageHeader title="Библиотека" />
      <nav className="grid grid-cols-2 gap-2.5">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <Link
              key={row.to}
              to={row.to}
              className="mc-surface flex h-[88px] flex-col justify-between p-3.5 transition-transform duration-200 active:scale-[0.97]"
            >
              <Icon className="h-[22px] w-[22px]" />
              <span className="text-[15px] font-semibold">{row.label}</span>
            </Link>
          );
        })}
      </nav>
      {recent.length > 0 && (
        <section>
          <h2 className="mc-section-title mb-3">Недавно добавлено</h2>
          <div className="grid grid-cols-2 gap-x-3 gap-y-5">
            {recent.map((album) => (
              <AlbumCard key={album.id} album={album} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function LibraryPage() {
  const [libraryFilter, setLibraryFilter] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<Sort>("name");
  const [params, setParams] = useSearchParams();
  const rawView = params.get("view");
  const genreFilter = params.get("genre");
  const menu = !rawView;
  const view: View =
    rawView === "artists" || rawView === "tracks" || rawView === "genres" ? rawView : "albums";
  const playTrack = usePlayer((state) => state.playTrack);
  const { user } = useAuth();
  const { busyId, playAlbum, playArtist } = usePlayCollection();
  const canUpload = canAnyLibrary(user, P.LIBRARY_UPLOAD);
  const libraryId = libraryFilter || undefined;

  const libraries = useQuery({ queryKey: qk.libraries, queryFn: api.libraries }).data ?? [];
  const genresQuery = useQuery({
    queryKey: qk.genres(libraryId),
    queryFn: () => api.genres(libraryId),
  });
  const genres = genresQuery.data ?? [];
  const counts = useQuery({
    queryKey: ["library", "counts"],
    queryFn: async () => {
      const [albumPage, artistPage, trackPage] = await Promise.all([
        api.albumsPage({ limit: 1, offset: 0, sort: "name" }),
        api.artistsPage({ limit: 1, offset: 0 }),
        api.tracksPage({ limit: 1, offset: 0 }),
      ]);
      return { albums: albumPage.total, artists: artistPage.total, tracks: trackPage.total };
    },
  }).data;

  const listParams = { sort, libraryId, genreId: genreFilter ?? undefined };
  const pages = useInfiniteQuery({
    queryKey: qk.libraryPage(view, view === "albums" ? listParams : { ...listParams, sort: undefined }),
    enabled: view !== "genres",
    initialPageParam: 0,
    queryFn: ({ pageParam }): Promise<Page<(Album | Artist | Track)[]>> => {
      const page = { limit: PAGE_SIZE, offset: pageParam, libraryId };
      if (view === "albums") {
        return api.albumsPage({ ...page, sort });
      }
      if (view === "artists") {
        return api.artistsPage(page);
      }
      return api.tracksPage({ ...page, genreId: genreFilter ?? undefined });
    },
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });

  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const albums = view === "albums" ? (items as Album[]) : [];
  const artists = view === "artists" ? (items as Artist[]) : [];
  const tracks = view === "tracks" ? (items as Track[]) : [];
  const lastTotal = pages.data?.pages.at(-1)?.total;
  const albumTotal = (view === "albums" && !libraryId ? lastTotal : undefined) ?? counts?.albums ?? 0;
  const artistTotal = (view === "artists" && !libraryId ? lastTotal : undefined) ?? counts?.artists ?? 0;
  const trackTotal =
    (view === "tracks" && !libraryId && !genreFilter ? lastTotal : undefined) ?? counts?.tracks ?? 0;
  const loading = view === "genres" ? genresQuery.isPending : pages.isPending;
  const failure = view === "genres" ? genresQuery.error : pages.error;
  const error = failure
    ? failure instanceof ApiError
      ? failure.message
      : "Не удалось загрузить библиотеку"
    : null;
  const current = view === "genres" ? genres : items;
  const canLoadMore = view !== "genres" && pages.hasNextPage;
  const activeGenre = genres.find((genre) => genre.id === genreFilter)?.name;
  const { fetchNextPage, isFetchingNextPage } = pages;

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !canLoadMore || isFetchingNextPage) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void fetchNextPage();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [canLoadMore, isFetchingNextPage, fetchNextPage, view]);
  const viewLabel = viewLabels[view];

  return (
    <>
    {menu && <LibraryMenu canUpload={canUpload} />}
    <div className={cn("space-y-5", menu && "hidden md:block")}>
      <PageHeader
        title={rawView ? viewLabel : "Библиотека"}
        description={`${artistsLabel(artistTotal)} · ${albumsLabel(albumTotal)}`}
        actions={
          canUpload ? (
            <Button asChild variant="outline" className="hidden md:inline-flex">
              <Link to="/upload">
                <Upload className="mr-2 h-4 w-4" />
                Загрузить
              </Link>
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs
          value={view}
          onChange={(next) => setParams({ view: next })}
          items={[
            { value: "albums", label: "Альбомы", count: albumTotal },
            { value: "artists", label: "Исполнители", count: artistTotal },
            { value: "tracks", label: "Треки", count: trackTotal },
            { value: "genres", label: "Жанры", count: genres.length },
          ]}
          className="hidden md:block md:min-w-0 md:flex-1"
        />
        <div className="no-scrollbar -mx-4 flex items-center gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
          {libraries.length > 1 && (
            <Select
              value={libraryFilter}
              onChange={(event) => setLibraryFilter(event.target.value)}
              aria-label="Библиотека"
              className="w-44 shrink-0"
            >
              <option value="">Все библиотеки</option>
              {libraries.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
            </Select>
          )}
          {view === "albums" && (
            <Select
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
              aria-label="Сортировка"
              className="w-44 shrink-0"
            >
              <option value="name">По названию</option>
              <option value="year">По году</option>
              <option value="artist">По исполнителю</option>
            </Select>
          )}
          {(view === "albums" || view === "artists") && (
            <div className="ml-auto flex shrink-0 rounded-full bg-muted p-1">
              <button
                type="button"
                onClick={() => setLayout("grid")}
                className={cn(
                  "rounded-full p-1.5 text-muted-foreground",
                  layout === "grid" && "bg-background text-foreground shadow-sm",
                )}
                aria-label="Сетка"
              >
                <Grid2X2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setLayout("list")}
                className={cn(
                  "rounded-full p-1.5 text-muted-foreground",
                  layout === "list" && "bg-background text-foreground shadow-sm",
                )}
                aria-label="Список"
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {activeGenre && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          Жанр: <span className="text-foreground">{activeGenre}</span>
          <Button variant="ghost" size="sm" onClick={() => setParams({ view: "tracks" })}>
            Сбросить
          </Button>
        </div>
      )}

      {error && !loading && (
        <div className="mc-surface border-destructive/30 p-4 text-sm text-destructive">{error}</div>
      )}

      {loading ? (
        view === "tracks" ? (
          <TrackListSkeleton rows={10} />
        ) : view === "genres" ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {Array.from({ length: 8 }).map((_, index) => (
              <Skeleton key={index} className="h-[72px] rounded-xl" />
            ))}
          </div>
        ) : (
          <CardGridSkeleton count={12} round={view === "artists"} />
        )
      ) : current.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title="Здесь пока пусто"
          description="Загрузите музыку или запустите скан библиотеки."
        />
      ) : view === "tracks" ? (
        <div>
          <TrackList
            tracks={tracks}
            onPlay={(track, queue) => playTrack(track, queue)}
          />
        </div>
      ) : view === "genres" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {genres.map((genre) => (
            <button
              key={genre.id}
              type="button"
              onClick={() => setParams({ view: "tracks", genre: genre.id })}
              className="mc-surface p-4 text-left transition-colors hover:bg-muted/50"
            >
              <p className="truncate text-sm font-medium">{genre.name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{tracksLabel(genre.track_count)}</p>
            </button>
          ))}
        </div>
      ) : layout === "grid" ? (
        <div
          className={cn(
            "grid gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6",
            view === "artists" ? "grid-cols-3" : "grid-cols-2",
          )}
        >
          {view === "albums"
            ? albums.map((album) => (
                <AlbumCard
                  key={album.id}
                  album={album}
                  busy={busyId === album.id}
                  onPlay={() => void playAlbum(album.id)}
                />
              ))
            : artists.map((artist) => (
                <ArtistCard
                  key={artist.id}
                  artist={artist}
                  busy={busyId === artist.id}
                  onPlay={() => void playArtist(artist.id)}
                />
              ))}
        </div>
      ) : (
        <div className="divide-y divide-border/60 md:mc-surface md:overflow-hidden">
          {view === "albums"
            ? albums.map((album) => (
                <div
                  key={album.id}
                  className="group flex items-center gap-3 py-2 hover:bg-muted/50 md:px-3"
                >
                  <Artwork
                    albumId={album.artwork_id ? album.id : null}
                    title={album.title}
                    className="h-12 w-12 shrink-0 rounded-md md:h-10 md:w-10"
                    iconClassName="h-4 w-4"
                  />
                  <Link to={`/albums/${album.id}`} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{album.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {album.album_artist}
                      {album.year > 0 ? ` · ${album.year}` : ""}
                    </p>
                  </Link>
                  <span className="hidden text-xs text-muted-foreground sm:block">
                    {tracksLabel(album.track_count)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => void playAlbum(album.id)}
                    aria-label={`Играть ${album.title}`}
                  >
                    {busyId === album.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              ))
            : artists.map((artist) => (
                <div
                  key={artist.id}
                  className="group flex items-center gap-3 py-2 hover:bg-muted/50 md:px-3"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground md:h-10 md:w-10">
                    {artist.name.slice(0, 1).toUpperCase()}
                  </span>
                  <Link to={`/artists/${artist.id}`} className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{artist.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {albumsLabel(artist.album_count)} · {tracksLabel(artist.track_count)}
                    </p>
                  </Link>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => void playArtist(artist.id)}
                    aria-label={`Играть ${artist.name}`}
                  >
                    {busyId === artist.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              ))}
        </div>
      )}

      {canLoadMore && !loading && (
        <div ref={sentinelRef} className="flex justify-center py-4">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      )}
    </div>
    </>
  );
}
