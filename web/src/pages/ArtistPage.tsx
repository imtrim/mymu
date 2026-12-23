import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Heart, ImageDown, Play, Shuffle, Upload } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { api, ApiError, type Album, type Track } from "@/api";
import { Artwork } from "@/components/Artwork";
import { EntityAction } from "@/components/EntityHeader";
import { AlbumCard } from "@/components/MediaCard";
import { TrackList } from "@/components/TrackList";
import { Button } from "@/components/ui/button";
import { EntityPageSkeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/auth";
import { usePageTitle } from "@/pageChrome";
import { usePlayer } from "@/player";
import { qk, shuffled, useStarred, useToggleStar } from "@/queries";
import { usePlayCollection } from "@/hooks/usePlayCollection";
import { can, canAnyLibrary, P } from "@/permissions";
import { useToast } from "@/toast";
import { albumsLabel, tracksLabel } from "@/lib/plural";
import { cn } from "@/lib/utils";

const POPULAR = 5;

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
  const tracks = useMemo(() => tracksQuery.data ?? [], [tracksQuery.data]);
  const albums = useMemo(
    () =>
      [...(albumsQuery.data ?? [])].sort(
        (left, right) => right.year - left.year || left.title.localeCompare(right.title),
      ),
    [albumsQuery.data],
  );
  const appearsOn = useMemo(() => guestAlbums(tracks, artistId), [tracks, artistId]);
  const detail = artistQuery.data;
  const artist =
    detail && tracksQuery.data
      ? { id: detail.id, name: detail.name, album_count: detail.albums.length, track_count: tracks.length }
      : null;
  const starred = useStarred().artists.has(artistId);
  const toggleStarred = useToggleStar();
  const { busyId, playAlbum } = usePlayCollection();
  const [artworkVersion, setArtworkVersion] = useState(0);
  const [showAll, setShowAll] = useState(false);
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
      : "Couldn't load artist"
    : null;
  usePageTitle(detail?.name);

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
      toast("Couldn't update Favorites", "error"),
    );
  };

  const findPhoto = (artistId: string) =>
    void api
      .findArtistArtwork(artistId)
      .then(() => {
        toast("Searching Deezer and Wikimedia for a photo");
        for (const delay of [4000, 12000]) {
          window.setTimeout(() => {
            setArtworkVersion(Date.now());
            void artistQuery.refetch();
          }, delay);
        }
      })
      .catch((caught) =>
        toast(caught instanceof ApiError ? caught.message : "Couldn't start photo search", "error"),
      );

  const uploadPhoto = (artistId: string, file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result).split(",")[1] ?? "";
      void api
        .setArtistArtwork(artistId, { artwork_base64: base64, artwork_mime: file.type || "image/jpeg" })
        .then(() => {
          setArtworkVersion(Date.now());
          void artistQuery.refetch();
        })
        .catch(() => toast("Couldn't upload photo", "error"));
    };
    reader.readAsDataURL(file);
  };

  if (error && !artist) {
    return <div className="mc-surface p-8 text-center text-sm text-destructive">{error}</div>;
  }

  if (!artist || !detail) {
    return <EntityPageSkeleton round />;
  }

  const hasPhoto = Boolean(detail.artwork_id);
  const photoUrl = api.artistArtworkUrl(artist.id, artworkVersion || detail.artwork_id, 600);
  const coverAlbum = albums.find((album) => album.artwork_id);
  const latest = albums[0];
  const popular = showAll ? tracks : tracks.slice(0, POPULAR);
  const meta = [
    artist.album_count > 0 ? albumsLabel(artist.album_count) : null,
    tracksLabel(artist.track_count),
  ]
    .filter(Boolean)
    .join(" · ");

  const actions = (
    <>
      <EntityAction
        icon={Heart}
        active={starred}
        label={starred ? "Remove from Favorites" : "Add to Favorites"}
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
              if (file) uploadPhoto(artist.id, file);
            }}
          />
          <EntityAction
            icon={Upload}
            label="Upload artist photo"
            onClick={() => artworkInput.current?.click()}
          />
          <EntityAction icon={ImageDown} label="Find artist photo" onClick={() => findPhoto(artist.id)} />
        </>
      )}
    </>
  );

  return (
    <div className="space-y-9">
      <ArtistHero
        name={artist.name}
        meta={meta}
        photo={hasPhoto ? photoUrl : null}
        backdrop={coverAlbum ? api.artworkUrl(coverAlbum.id, 300) : null}
        onPlay={() => playAll(false)}
        onShuffle={() => playAll(true)}
        playDisabled={tracks.length === 0}
        actions={actions}
      />

      {(latest || tracks.length > 0) && (
        <div className={cn("grid gap-8", latest && "lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]")}>
          {latest && (
            <section className="space-y-3">
              <h2 className="mc-section-title">Latest release</h2>
              <LatestRelease
                album={latest}
                busy={busyId === latest.id}
                onPlay={() => void playAlbum(latest.id)}
              />
            </section>
          )}
          {tracks.length > 0 && (
            <section className="min-w-0 space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="mc-section-title">Popular</h2>
                {tracks.length > POPULAR && (
                  <button
                    type="button"
                    onClick={() => setShowAll((current) => !current)}
                    className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {showAll ? "Show less" : `All tracks · ${tracks.length}`}
                  </button>
                )}
              </div>
              <TrackList tracks={popular} onPlay={(track, queue) => playTrack(track, queue)} />
            </section>
          )}
        </div>
      )}

      {albums.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">Albums</h2>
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

      {appearsOn.length > 0 && (
        <section className="space-y-3">
          <h2 className="mc-section-title">Appears on</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {appearsOn.map((album) => (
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
          This artist has no available tracks yet.
        </div>
      )}
    </div>
  );
}

function ArtistHero({
  name,
  meta,
  photo,
  backdrop,
  onPlay,
  onShuffle,
  playDisabled,
  actions,
}: {
  name: string;
  meta: string;
  photo: string | null;
  backdrop: string | null;
  onPlay: () => void;
  onShuffle: () => void;
  playDisabled: boolean;
  actions: ReactNode;
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = photo !== null && failed !== photo;

  return (
    <section className="relative">
      <div
        className="pointer-events-none absolute -inset-x-4 -top-24 bottom-0 overflow-hidden md:-inset-x-8"
        aria-hidden="true"
      >
        {showPhoto ? (
          <img
            key={photo}
            src={photo}
            alt=""
            onLoad={() => setLoaded(photo)}
            onError={() => setFailed(photo)}
            className={cn(
              "h-full w-full object-cover object-[50%_22%] transition-opacity duration-500",
              loaded === photo ? "opacity-100" : "opacity-0",
            )}
          />
        ) : (
          backdrop && (
            <img
              src={backdrop}
              alt=""
              className="h-full w-full scale-150 object-cover opacity-50 blur-3xl saturate-150"
            />
          )
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-background via-background/45 to-background/5" />
        {showPhoto && (
          <div className="absolute inset-0 hidden bg-gradient-to-r from-background/75 via-background/20 to-transparent md:block" />
        )}
      </div>

      <div
        className={cn(
          "relative flex flex-col justify-end",
          showPhoto ? "min-h-[19rem] md:min-h-[23rem]" : "min-h-[15rem] md:min-h-[17rem]",
        )}
      >
        <Link
          to="/library?view=artists"
          className="absolute left-0 top-0 hidden items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground md:inline-flex"
        >
          <ChevronLeft className="h-4 w-4" />
          Artists
        </Link>
        {!showPhoto && (
          <div className="mb-5 flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-muted to-accent text-4xl font-semibold text-muted-foreground shadow-[0_20px_50px_-16px_rgba(0,0,0,0.55)] md:h-36 md:w-36 md:text-5xl">
            {name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Artist
        </p>
        <h1 className="mt-1.5 text-balance text-[34px] font-extrabold leading-[1.02] tracking-[-0.03em] drop-shadow-sm md:text-[64px]">
          {name}
        </h1>
        <p className="mt-2 text-[15px] text-muted-foreground md:text-sm">{meta}</p>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button
            className="h-12 rounded-full px-7 text-[15px] font-semibold shadow-lg shadow-black/20 transition-transform active:scale-95"
            onClick={onPlay}
            disabled={playDisabled}
          >
            <Play className="fill-current" />
            Play
          </Button>
          <EntityAction icon={Shuffle} label="Shuffle" onClick={onShuffle} large />
          {actions}
        </div>
      </div>
    </section>
  );
}

function LatestRelease({ album, busy, onPlay }: { album: Album; busy: boolean; onPlay: () => void }) {
  return (
    <div className="group flex items-center gap-4 rounded-xl p-2 transition-colors hover:bg-foreground/[0.05] lg:flex-col lg:items-start lg:p-0 lg:hover:bg-transparent">
      <Link
        to={`/albums/${album.id}`}
        className="relative block aspect-square w-28 shrink-0 overflow-hidden rounded-lg bg-muted shadow-[0_16px_40px_-18px_rgba(0,0,0,0.6)] lg:w-full"
      >
        <Artwork
          albumId={album.artwork_id ? album.id : null}
          title={album.title}
          size={600}
          className="h-full w-full"
        />
      </Link>
      <div className="min-w-0 flex-1 lg:w-full">
        {album.year > 0 && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{album.year}</p>
        )}
        <Link to={`/albums/${album.id}`} className="mt-0.5 block truncate text-[15px] font-semibold hover:underline">
          {album.title}
        </Link>
        <p className="text-[13px] text-muted-foreground">{tracksLabel(album.track_count)}</p>
        <Button
          variant="secondary"
          size="sm"
          className="mt-3 rounded-full"
          onClick={onPlay}
          disabled={busy}
        >
          <Play className="mr-1.5 h-3.5 w-3.5 fill-current" />
          Play album
        </Button>
      </div>
    </div>
  );
}

function guestAlbums(tracks: Track[], artistId: string): Album[] {
  const found = new Map<string, Album>();
  for (const track of tracks) {
    if (!track.album_id || !track.album || track.album_artist_id === artistId) {
      continue;
    }
    const known = found.get(track.album_id);
    if (known) {
      known.track_count += 1;
      continue;
    }
    found.set(track.album_id, {
      id: track.album_id,
      title: track.album,
      year: track.album_year ?? 0,
      album_artist_id: track.album_artist_id ?? "",
      album_artist: track.album_artist ?? "",
      artwork_id: track.album_id,
      track_count: 1,
      duration_ms: 0,
    });
  }
  return [...found.values()].sort((left, right) => right.year - left.year);
}
