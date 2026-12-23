import { Loader2, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { api, type Album, type Artist, type Playlist } from "@/api";
import { Artwork } from "@/components/Artwork";
import { Button } from "@/components/ui/button";
import { albumsLabel, tracksLabel } from "@/lib/plural";
import { PlaylistCover } from "@/components/PlaylistCover";
import { cn } from "@/lib/utils";

type MediaCardProps = {
  to: string;
  title: string;
  subtitle?: string;
  artwork: ReactNode;
  badge?: ReactNode;
  onPlay?: () => void;
  busy?: boolean;
  round?: boolean;
  className?: string;
};

export function MediaCard({
  to,
  title,
  subtitle,
  artwork,
  badge,
  onPlay,
  busy,
  round,
  className,
}: MediaCardProps) {
  return (
    <div className={cn("group relative min-w-0", className)}>
      <div
        className={cn(
          "relative aspect-square overflow-hidden bg-muted shadow-sm transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:group-hover:-translate-y-0.5 md:group-hover:shadow-xl md:group-hover:shadow-black/20",
          round ? "rounded-full" : "rounded-lg",
        )}
      >
        {artwork}
        <div className="pointer-events-none absolute inset-0 bg-black/15 opacity-0 transition-opacity group-hover:opacity-100" />
        <Link to={to} className="absolute inset-0 z-10" aria-label={`Open ${title}`} />
        {badge && (
          <span className="pointer-events-none absolute bottom-2 left-2 z-20 rounded bg-background/90 px-1.5 py-0.5 text-[10px] font-medium text-foreground">
            {badge}
          </span>
        )}
        {onPlay && (
          <Button
            size="icon"
            className="absolute bottom-2 right-2 z-20 hidden h-9 w-9 rounded-full bg-white text-black opacity-0 shadow-lg hover:bg-white/90 group-hover:opacity-100 focus-visible:opacity-100 md:inline-flex"
            onClick={onPlay}
            aria-label={`Play ${title}`}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="ml-0.5 h-4 w-4" />}
          </Button>
        )}
      </div>
      <Link to={to} className={cn("block px-0.5 pt-2", round && "text-center")}>
        <p className="truncate text-[13px] font-medium leading-snug md:text-sm">{title}</p>
        {subtitle && (
          <p className="truncate text-[13px] leading-snug text-muted-foreground md:text-xs">{subtitle}</p>
        )}
      </Link>
    </div>
  );
}

export function AlbumCard({
  album,
  onPlay,
  busy,
  className,
}: {
  album: Album;
  onPlay?: () => void;
  busy?: boolean;
  className?: string;
}) {
  return (
    <MediaCard
      to={`/albums/${album.id}`}
      title={album.title}
      subtitle={`${album.album_artist}${album.year > 0 ? ` · ${album.year}` : ""}`}
      artwork={
        <Artwork
          albumId={album.artwork_id ? album.id : null}
          title={album.title}
          className="h-full w-full"
        />
      }
      onPlay={onPlay}
      busy={busy}
      className={className}
    />
  );
}

export function ArtistCard({
  artist,
  onPlay,
  busy,
  className,
}: {
  artist: Artist;
  onPlay?: () => void;
  busy?: boolean;
  className?: string;
}) {
  return (
    <MediaCard
      to={`/artists/${artist.id}`}
      title={artist.name}
      subtitle={`${albumsLabel(artist.album_count)} · ${tracksLabel(artist.track_count)}`}
      round
      artwork={
        artist.artwork_id ? (
          <Artwork
            url={api.artistArtworkUrl(artist.id, artist.artwork_id, 300)}
            title={artist.name}
            className="h-full w-full"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-muted to-accent">
            <span className="text-3xl font-semibold text-muted-foreground">
              {artist.name.slice(0, 1).toUpperCase()}
            </span>
          </div>
        )
      }
      onPlay={onPlay}
      busy={busy}
      className={className}
    />
  );
}

export function PlaylistCard({ playlist }: { playlist: Playlist }) {
  return (
    <MediaCard
      to={`/playlists/${playlist.id}`}
      title={playlist.name}
      subtitle={`${playlist.owner}${playlist.is_public ? " · public" : " · private"}`}
      artwork={<PlaylistCover playlistId={playlist.id} />}
      badge={tracksLabel(playlist.song_count)}
    />
  );
}
