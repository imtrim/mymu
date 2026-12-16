import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Heart, Upload } from "lucide-react";
import { useParams } from "react-router-dom";

import { api, ApiError } from "@/api";
import { Artwork } from "@/components/Artwork";
import { EntityAction, EntityHeader } from "@/components/EntityHeader";
import { AlbumCard } from "@/components/MediaCard";
import { TrackList } from "@/components/TrackList";
import { EntityPageSkeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/auth";
import { usePlayer } from "@/player";
import { qk, shuffled, useStarred, useToggleStar } from "@/queries";
import { usePlayCollection } from "@/hooks/usePlayCollection";
import { can, canAnyLibrary, P } from "@/permissions";
import { useToast } from "@/toast";
import { albumsLabel, tracksLabel } from "@/lib/plural";

export function ArtistPage() {
  const { artistId = "" } = useParams<{ artistId: string }>();
  const artistQuery = useQuery({ queryKey: qk.artist(artistId), queryFn: () => api.artist(artistId) });
  const albumsQuery = useQuery({
    queryKey: qk.artistAlbums(artistId),
    queryFn: () => api.albums(artistId),
  });
  const tracksQuery = useQuery({
    queryKey: qk.artistTracks(artistId),
    queryFn: () => api.artistTracks(artistId),
  });
  const albums = albumsQuery.data ?? [];
  const tracks = tracksQuery.data ?? [];
  const detail = artistQuery.data;
  const artist =
    detail && tracksQuery.data
      ? { id: detail.id, name: detail.name, album_count: detail.albums.length, track_count: tracks.length }
      : null;
  const starred = useStarred().artists.has(artistId);
  const toggleStarred = useToggleStar();
  const { busyId, playAlbum } = usePlayCollection();
  const [artworkVersion, setArtworkVersion] = useState(0);
  const playTrack = usePlayer((state) => state.playTrack);
  const { toast } = useToast();
  const { user } = useAuth();
  const artworkInput = useRef<HTMLInputElement>(null);
  const canEditArtwork =
    can(user, P.MANAGE_LIBRARIES) || canAnyLibrary(user, P.LIBRARY_EDIT_TAGS);
  const failure = artistQuery.error ?? albumsQuery.error ?? tracksQuery.error;
  const error = failure
    ? failure instanceof ApiError
      ? failure.message
      : "Не удалось загрузить исполнителя"
    : null;

  const playAll = (shuffle = false) => {
    if (tracks.length === 0) {
      return;
    }
    const queue = shuffle ? shuffled(tracks) : tracks;
    playTrack(queue[0], queue);
  };

  const toggleStar = () => {
    if (!artist) {
      return;
    }
    toggleStarred({ kind: "artist", item: artist }, starred).catch(() =>
      toast("Не удалось обновить избранное", "error"),
    );
  };

  if (error && !artist) {
    return <div className="mc-surface p-8 text-center text-sm text-destructive">{error}</div>;
  }

  if (!artist) {
    return (
      <EntityPageSkeleton round />
    );
  }

  const popular = tracks.slice(0, 5);
  const coverAlbum = albums.find((album) => album.artwork_id);

  return (
    <div className="space-y-7">
      <EntityHeader
        kind="Исполнитель"
        title={artist.name}
        backdrop={coverAlbum ? api.artworkUrl(coverAlbum.id, 300) : null}
        backTo="/library?view=artists"
        backLabel="Исполнители"
        rounded
        artwork={
          <Artwork
            url={`${api.artistArtworkUrl(artist.id)}${artworkVersion ? `?v=${artworkVersion}` : ""}`}
            title={artist.name}
            size={600}
            className="h-full w-full"
          />
        }
        meta={
          <span>
            {albumsLabel(artist.album_count)} · {tracksLabel(artist.track_count)}
          </span>
        }
        onPlay={() => playAll(false)}
        onShuffle={() => playAll(true)}
        playDisabled={tracks.length === 0}
        actions={
          <>
            <EntityAction
              icon={Heart}
              active={starred}
              label={starred ? "Убрать из избранного" : "В избранное"}
              onClick={toggleStar}
            />
            {canEditArtwork && (
              <>
                <input
                  ref={artworkInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const result = String(reader.result);
                      const base64 = result.split(",")[1] ?? "";
                      void api
                        .setArtistArtwork(artist.id, {
                          artwork_base64: base64,
                          artwork_mime: file.type || "image/jpeg",
                        })
                        .then(() => setArtworkVersion(Date.now()))
                        .catch(() => toast("Не удалось загрузить обложку", "error"));
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <EntityAction
                  icon={Upload}
                  label="Загрузить обложку исполнителя"
                  onClick={() => artworkInput.current?.click()}
                />
              </>
            )}
          </>
        }
      />

      {popular.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">Популярное</h2>
          <TrackList
            tracks={popular}
            onPlay={(track, queue) => playTrack(track, queue)}
          />
        </section>
      )}

      {albums.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">Альбомы</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {albums.map((album) => (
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

      {albums.length === 0 && tracks.length === 0 && (
        <div className="mc-surface p-8 text-center text-sm text-muted-foreground">
          У этого исполнителя пока нет доступных треков.
        </div>
      )}
    </div>
  );
}
