import { useState } from "react";
import { Download, Heart, Pencil } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { api, ApiError } from "@/api";
import { useAuth } from "@/auth";
import { AlbumEditDialog } from "@/components/AlbumEditDialog";
import { Artwork } from "@/components/Artwork";
import { EntityAction, EntityHeader } from "@/components/EntityHeader";
import { TrackList } from "@/components/TrackList";
import { EntityPageSkeleton } from "@/components/ui/skeleton";
import { canEditTrack as canEditTrackPermission } from "@/permissions";
import { usePlayer } from "@/player";
import {
  invalidateLibraryData,
  shuffled,
  useAlbumDetail,
  useStarred,
  useToggleStar,
} from "@/queries";
import { useToast } from "@/toast";
import { tracksLabel } from "@/lib/plural";

export function AlbumPage() {
  const { albumId } = useParams<{ albumId: string }>();
  const albumQuery = useAlbumDetail(albumId);
  const album = albumQuery.data;
  const albumStarred = useStarred().albums.has(albumId ?? "");
  const toggleStarred = useToggleStar();
  const [editOpen, setEditOpen] = useState(false);
  const playTrack = usePlayer((state) => state.playTrack);
  const { user } = useAuth();
  const { toast } = useToast();
  const error = albumQuery.error
    ? albumQuery.error instanceof ApiError
      ? albumQuery.error.message
      : "Не удалось загрузить альбом"
    : null;

  const toggleAlbumStar = () => {
    if (!album) {
      return;
    }
    toggleStarred({ kind: "album", item: album }, albumStarred).catch(() =>
      toast("Не удалось обновить избранное", "error"),
    );
  };

  const play = (shuffle = false) => {
    if (!album || album.tracks.length === 0) {
      return;
    }
    const queue = shuffle ? shuffled(album.tracks) : album.tracks;
    playTrack(queue[0], queue);
  };

  if (error && !album) {
    return <div className="mc-surface p-8 text-center text-sm text-destructive">{error}</div>;
  }

  if (!album) {
    return (
      <EntityPageSkeleton />
    );
  }

  const totalDuration = Math.round(
    album.tracks.reduce((sum, track) => sum + (track.duration_ms ?? 0), 0) / 1000,
  );
  const minutes = Math.floor(totalDuration / 60);
  const canEdit =
    album.tracks.length > 0 && album.tracks.every((track) => canEditTrackPermission(user, track));

  return (
    <div className="space-y-6">
      <EntityHeader
        kind="Альбом"
        backdrop={album.artwork_id ? api.artworkUrl(album.id, 300) : null}
        title={album.title}
        backTo={`/artists/${album.album_artist_id}`}
        backLabel={album.album_artist}
        artwork={
          <Artwork
            size={600}
            albumId={album.artwork_id ? album.id : null}
            title={album.title}
            className="h-full w-full"
            iconClassName="h-12 w-12"
          />
        }
        meta={
          <span>
            <Link to={`/artists/${album.album_artist_id}`} className="hover:text-foreground">
              {album.album_artist}
            </Link>
            {album.year > 0 ? ` · ${album.year}` : ""} · {tracksLabel(album.track_count)} · {minutes} мин
          </span>
        }
        onPlay={() => play(false)}
        onShuffle={() => play(true)}
        playDisabled={album.tracks.length === 0}
        actions={
          <>
            <EntityAction
              icon={Heart}
              active={albumStarred}
              label={albumStarred ? "Убрать альбом из избранного" : "Добавить альбом в избранное"}
              onClick={toggleAlbumStar}
            />
            <EntityAction icon={Download} label="Скачать альбом" href={api.albumZipUrl(album.id)} />
            {canEdit && (
              <EntityAction icon={Pencil} label="Редактировать альбом" onClick={() => setEditOpen(true)} />
            )}
          </>
        }
      />

      <TrackList
        tracks={album.tracks}
        onPlay={(track, queue) => playTrack(track, queue)}
      />

      <AlbumEditDialog
        albumId={album.id}
        open={editOpen}
        onClose={() => setEditOpen(false)}
        onSaved={() => void invalidateLibraryData()}
      />
    </div>
  );
}
