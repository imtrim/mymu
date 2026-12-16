import { Heart } from "lucide-react";

import { ApiError } from "@/api";
import { AlbumCard, ArtistCard } from "@/components/MediaCard";
import { TrackList } from "@/components/TrackList";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { CardGridSkeleton, TrackListSkeleton } from "@/components/ui/skeleton";
import { usePlayCollection } from "@/hooks/usePlayCollection";
import { usePlayer } from "@/player";
import { useFavorites } from "@/queries";

export function FavoritesPage() {
  const favoritesQuery = useFavorites();
  const favorites = favoritesQuery.data;
  const playTrack = usePlayer((state) => state.playTrack);
  const { busyId, playAlbum, playArtist } = usePlayCollection();
  const error = favoritesQuery.error
    ? favoritesQuery.error instanceof ApiError
      ? favoritesQuery.error.message
      : "Не удалось загрузить избранное"
    : null;

  if (error && !favorites) {
    return <div className="mc-surface p-8 text-center text-sm text-destructive">{error}</div>;
  }

  if (!favorites) {
    return (
      <div className="space-y-8">
        <PageHeader title="Избранное" />
        <TrackListSkeleton rows={5} />
        <CardGridSkeleton count={6} />
      </div>
    );
  }

  const hasFavorites =
    favorites.tracks.length > 0 ||
    favorites.albums.length > 0 ||
    favorites.artists.length > 0;

  return (
    <div className="space-y-7">
      <PageHeader
        title="Избранное"
        description="Треки, альбомы и исполнители, которые вы отметили."
      />

      {!hasFavorites && (
        <EmptyState
          icon={<Heart className="h-5 w-5" />}
          title="Пока пусто"
          description="Нажимайте на сердечко у треков, альбомов и исполнителей."
        />
      )}

      {favorites.tracks.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">
            Треки <span className="text-base font-normal text-muted-foreground">{favorites.tracks.length}</span>
          </h2>
          <TrackList
            tracks={favorites.tracks}
            onPlay={(track, queue) => playTrack(track, queue)}
          />
        </section>
      )}

      {favorites.albums.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">
            Альбомы <span className="text-base font-normal text-muted-foreground">{favorites.albums.length}</span>
          </h2>
          <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6">
            {favorites.albums.map((album) => (
              <AlbumCard
                key={album.id}
                album={album}
                busy={busyId === album.id}
                onPlay={() => void playAlbum(album.id)}
              />
            ))}
          </div>
        </section>
      )}

      {favorites.artists.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">
            Исполнители{" "}
            <span className="text-base font-normal text-muted-foreground">{favorites.artists.length}</span>
          </h2>
          <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6">
            {favorites.artists.map((artist) => (
              <ArtistCard
                key={artist.id}
                artist={artist}
                busy={busyId === artist.id}
                onPlay={() => void playArtist(artist.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
