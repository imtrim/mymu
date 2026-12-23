import {
  ChevronRight,
  Disc3,
  Download,
  Heart,
  Info,
  ListEnd,
  ListMusic,
  ListPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Trash2,
  UserRound,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api, type Playlist, type Track } from "@/api";
import { useAuth } from "@/auth";
import { AlbumEditDialog } from "@/components/AlbumEditDialog";
import { TrackDetailsDialog } from "@/components/TrackDetailsDialog";
import { TrackEditDialog } from "@/components/TrackEditDialog";
import { Equalizer } from "@/components/player-parts";
import { VirtualList } from "@/components/VirtualList";
import { SortableList } from "@/components/ui/sortable";
import { Button } from "@/components/ui/button";
import { ActionMenu, MenuAnchor, MenuItem, MenuLink, MenuSeparator } from "@/components/ui/action-menu";
import { canEditTrack as canEditTrackPermission } from "@/permissions";
import { usePlayer } from "@/player";
import {
  invalidateLibraryData,
  qk,
  queryClient,
  usePlaylists,
  useStarred,
  useToggleStar,
} from "@/queries";
import { useToast } from "@/toast";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

const VIRTUALIZE_AFTER = 60;

type TrackListProps = {
  tracks: Track[];
  onPlay: (track: Track, queue: Track[]) => void;
  onRemove?: (position: number) => void;
  onReorder?: (from: number, to: number) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onToggleSelect?: (id: string) => void;
  groupByDisc?: boolean;
};

export function TrackList({
  tracks,
  onPlay,
  onRemove,
  onReorder,
  selectable,
  selected,
  onToggleSelect,
  groupByDisc,
}: TrackListProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const playNext = usePlayer((state) => state.playNext);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const currentId = usePlayer((state) => state.queue[state.index]?.id ?? null);
  const playing = usePlayer((state) => state.playing);
  const availablePlaylists = usePlaylists().data ?? [];
  const starredSets = useStarred();
  const toggleStarMutation = useToggleStar();
  const starred = starredSets.tracks;
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);

  const onToggleStar = (track: Track) => {
    toggleStarMutation({ kind: "track", item: track }, starred.has(track.id)).catch(() =>
      toast("Couldn't update Favorites", "error"),
    );
  };

  const addToPlaylist = async (playlist: Playlist, track: Track) => {
    try {
      await api.addToPlaylist(playlist.id, track.id);
      void queryClient.invalidateQueries({ queryKey: qk.playlist(playlist.id) });
      void queryClient.invalidateQueries({ queryKey: qk.playlists });
      toast(`Added "${track.title}" to "${playlist.name}"`);
    } catch {
      toast("Couldn't add track to playlist", "error");
    }
  };

  const onTracksChanged = () => void invalidateLibraryData();

  if (tracks.length === 0) {
    return (
      <div className="mc-surface flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Play className="h-5 w-5 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">No tracks yet.</p>
      </div>
    );
  }

  const groups = new Map<number, { track: Track; index: number }[]>();
  tracks.forEach((track, index) => {
    const disc = groupByDisc && track.disc_no > 0 ? track.disc_no : 1;
    const list = groups.get(disc) ?? [];
    list.push({ track, index });
    groups.set(disc, list);
  });
  const showDiscs = groups.size > 1;

  const row = (track: Track, index: number, handle?: ReactNode) => {
    const active = track.id === currentId;
    return (
      <div
        className={cn(
          "group flex h-14 items-center gap-2 transition-colors hover:bg-muted/50 md:h-12 md:gap-3 md:px-3",
          active && "md:bg-accent",
        )}
      >
        {handle}
        {selectable && (
          <input
            className="ml-1 shrink-0"
            type="checkbox"
            checked={selected?.has(track.id) ?? false}
            onChange={() => onToggleSelect?.(track.id)}
            aria-label={`Select ${track.title}`}
          />
        )}
        <button
          type="button"
          onClick={() => onPlay(track, tracks)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[13px] tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground md:text-xs"
          aria-label={`Play ${track.title}`}
        >
          {active ? (
            <Equalizer playing={playing} />
          ) : (
            <>
              <span className="group-hover:hidden">
                {track.track_no > 0 ? track.track_no : index + 1}
              </span>
              <Play className="ml-0.5 hidden h-3.5 w-3.5 fill-current group-hover:block" />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onPlay(track, tracks)}
          className="min-w-0 flex-1 self-stretch text-left"
        >
          <p className={cn("truncate text-[15px] md:text-sm", active && "font-semibold md:font-medium")}>
            {track.title}
          </p>
          <p className="truncate text-[13px] text-muted-foreground md:text-xs">
            {track.artist ?? "Unknown artist"}
          </p>
        </button>

        {track.album_id ? (
          <Link
            to={`/albums/${track.album_id}`}
            className="hidden w-48 shrink-0 truncate text-xs text-muted-foreground hover:text-foreground lg:block"
          >
            {track.album ?? ""}
          </Link>
        ) : (
          <span className="hidden w-48 shrink-0 truncate text-xs text-muted-foreground lg:block">
            {track.album ?? ""}
          </span>
        )}

        <Button
          variant="ghost"
          size="icon"
          className="hidden h-8 w-8 shrink-0 md:inline-flex"
          onClick={() => onToggleStar(track)}
          aria-label={starred.has(track.id) ? "Remove from Favorites" : "Add to Favorites"}
        >
          <Heart
            className={cn("h-4 w-4", starred.has(track.id) && "fill-foreground")}
          />
        </Button>

        <span className="hidden w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground md:block">
          {formatDuration(track.duration_ms)}
        </span>

        <TrackMenu
          track={track}
          starred={starred.has(track.id)}
          playlists={availablePlaylists}
          canEdit={Boolean(canEditTrackPermission(user, track))}
          onPlay={() => onPlay(track, tracks)}
          onPlayNext={() => {
            playNext(track);
            toast(`"${track.title}" will play next`);
          }}
          onAddToQueue={() => {
            addToQueue(track);
            toast(`Added "${track.title}" to queue`);
          }}
          onToggleStar={() => onToggleStar(track)}
          onAddToPlaylist={(playlist) => void addToPlaylist(playlist, track)}
          onEditTrack={
            canEditTrackPermission(user, track)
              ? () => setEditingTrack(track)
              : undefined
          }
          onEditAlbum={
            canEditTrackPermission(user, track) && track.album_id
              ? () => setEditingAlbumId(track.album_id)
              : undefined
          }
          onRemove={onRemove ? () => onRemove(index) : undefined}
        />
      </div>
    );
  };

  const keyOf = (index: number) => `${tracks[index]?.id ?? "track"}-${index}`;

  let body: ReactNode;
  if (onReorder) {
    body = (
      <SortableList
        ids={tracks.map((_, index) => keyOf(index))}
        onMove={onReorder}
        className="divide-y divide-border/60"
        itemClassName="bg-background md:bg-card"
        renderItem={(index, handle) => row(tracks[index], index, handle)}
      />
    );
  } else if (showDiscs) {
    body = [...groups.entries()].map(([disc, items]) => (
      <div key={disc}>
        <div className="border-b border-border/60 px-1 py-2 text-[13px] font-semibold text-muted-foreground md:bg-muted/40 md:px-3 md:py-1.5 md:text-[11px] md:font-medium md:uppercase md:tracking-[0.12em]">
          Disc {disc}
        </div>
        <div className="divide-y divide-border/60">
          {items.map(({ track, index }) => (
            <div key={keyOf(index)}>{row(track, index)}</div>
          ))}
        </div>
      </div>
    ));
  } else if (tracks.length > VIRTUALIZE_AFTER) {
    body = (
      <VirtualList
        count={tracks.length}
        estimateSize={56}
        getKey={keyOf}
        renderItem={(index) => (
          <div className={cn(index > 0 && "border-t border-border/60")}>{row(tracks[index], index)}</div>
        )}
      />
    );
  } else {
    body = (
      <div className="divide-y divide-border/60">
        {tracks.map((track, index) => (
          <div key={keyOf(index)}>{row(track, index)}</div>
        ))}
      </div>
    );
  }

  return (
    <>
      <div className="md:mc-surface md:overflow-hidden">{body}</div>

      <TrackEditDialog
        track={editingTrack}
        open={editingTrack !== null}
        onClose={() => setEditingTrack(null)}
        onSaved={onTracksChanged}
      />
      <AlbumEditDialog
        albumId={editingAlbumId}
        open={editingAlbumId !== null}
        onClose={() => setEditingAlbumId(null)}
        onSaved={onTracksChanged}
      />
    </>
  );
}

type TrackMenuProps = {
  track: Track;
  starred?: boolean;
  playlists: Playlist[];
  canEdit: boolean;
  onPlay: () => void;
  onPlayNext: () => void;
  onAddToQueue: () => void;
  onToggleStar?: () => void;
  onAddToPlaylist: (playlist: Playlist) => void;
  onEditTrack?: () => void;
  onEditAlbum?: () => void;
  onRemove?: () => void;
};

function TrackMenu({
  track,
  starred,
  playlists,
  canEdit,
  onPlay,
  onPlayNext,
  onAddToQueue,
  onToggleStar,
  onAddToPlaylist,
  onEditTrack,
  onEditAlbum,
  onRemove,
}: TrackMenuProps) {
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const menuItems = (close: () => void) => (
    <>
      <MenuItem
        icon={Play}
        onClick={() => {
          onPlay();
          close();
        }}
      >
        Play
      </MenuItem>
      <MenuItem
        icon={ListPlus}
        onClick={() => {
          onPlayNext();
          close();
        }}
      >
        Play next
      </MenuItem>
      <MenuItem
        icon={ListEnd}
        onClick={() => {
          onAddToQueue();
          close();
        }}
      >
        Add to queue
      </MenuItem>

      <MenuSeparator />

      {onToggleStar && (
        <MenuItem
          icon={Heart}
          onClick={() => {
            onToggleStar();
            close();
          }}
        >
          {starred ? "Remove from Favorites" : "Add to Favorites"}
        </MenuItem>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => setShowPlaylists((current) => !current)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted md:gap-2 md:rounded-md md:px-2.5 md:py-2"
      >
        <ListMusic className="h-4 w-4 text-muted-foreground" />
        <span className="flex-1">Add to playlist</span>
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground transition",
            showPlaylists && "rotate-90",
          )}
        />
      </button>

      {showPlaylists && (
        <div className="ml-3 max-h-44 overflow-y-auto border-l border-border pl-2">
          {playlists.length === 0 ? (
            <Link
              to="/playlists"
              onClick={close}
              className="block rounded-md px-2.5 py-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              No playlists. Create one?
            </Link>
          ) : (
            playlists.map((playlist) => (
              <button
                key={playlist.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  onAddToPlaylist(playlist);
                  close();
                }}
                className="block w-full truncate rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted"
              >
                {playlist.name}
              </button>
            ))
          )}
        </div>
      )}

      <MenuSeparator />

      <MenuItem
        icon={Info}
        onClick={() => {
          setDetailsOpen(true);
          close();
        }}
      >
        Details
      </MenuItem>
      <MenuAnchor href={api.downloadUrl(track.id)} icon={Download} onClick={close}>
        Download
      </MenuAnchor>
      {track.album_id && (
        <MenuLink to={`/albums/${track.album_id}`} icon={Disc3} onClick={close}>
          Go to album
        </MenuLink>
      )}
      {track.album_artist_id && (
        <MenuLink to={`/artists/${track.album_artist_id}`} icon={UserRound} onClick={close}>
          Go to artist
        </MenuLink>
      )}

      {canEdit && (onEditTrack || onEditAlbum) && <MenuSeparator />}
      {onEditTrack && (
        <MenuItem
          icon={Pencil}
          onClick={() => {
            onEditTrack();
            close();
          }}
        >
          Edit track
        </MenuItem>
      )}
      {onEditAlbum && (
        <MenuItem
          icon={Disc3}
          onClick={() => {
            onEditAlbum();
            close();
          }}
        >
          Edit album
        </MenuItem>
      )}

      {onRemove && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={Trash2}
            destructive
            onClick={() => {
              onRemove();
              close();
            }}
          >
            Remove from playlist
          </MenuItem>
        </>
      )}
    </>
  );

  return (
    <div className="shrink-0">
      <ActionMenu
        onClosed={() => setShowPlaylists(false)}
        header={
          <div className="min-w-0">
            <p className="truncate font-semibold">{track.title}</p>
            <p className="truncate text-[13px] text-muted-foreground">
              {track.artist ?? "Unknown artist"}
            </p>
          </div>
        }
        trigger={(props) => (
          <Button
            {...props}
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            aria-label="Track actions"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        )}
      >
        {menuItems}
      </ActionMenu>
      <TrackDetailsDialog
        trackId={track.id}
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
      />
    </div>
  );
}
