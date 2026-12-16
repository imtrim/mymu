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
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, type Playlist, type Track } from "@/api";
import { useAuth } from "@/auth";
import { AlbumEditDialog } from "@/components/AlbumEditDialog";
import { TrackDetailsDialog } from "@/components/TrackDetailsDialog";
import { TrackEditDialog } from "@/components/TrackEditDialog";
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

type TrackListProps = {
  tracks: Track[];
  onPlay: (track: Track, queue: Track[]) => void;
  onRemove?: (position: number) => void;
  onReorder?: (from: number, to: number) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onToggleSelect?: (id: string) => void;
};

function Equalizer({ playing }: { playing: boolean }) {
  return (
    <span className="flex h-3 items-end gap-0.5" aria-hidden="true">
      {[0, 1, 2].map((bar) => (
        <span
          key={bar}
          className={cn(
            "w-0.5 rounded-full bg-current transition-all",
            playing ? "animate-pulse" : "h-1",
          )}
          style={
            playing
              ? { height: `${4 + ((bar * 5) % 8)}px`, animationDelay: `${bar * 140}ms` }
              : undefined
          }
        />
      ))}
    </span>
  );
}

export function TrackList({
  tracks,
  onPlay,
  onRemove,
  onReorder,
  selectable,
  selected,
  onToggleSelect,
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
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const onToggleStar = (track: Track) => {
    toggleStarMutation({ kind: "track", item: track }, starred.has(track.id)).catch(() =>
      toast("Не удалось обновить избранное", "error"),
    );
  };

  const addToPlaylist = async (playlist: Playlist, track: Track) => {
    try {
      await api.addToPlaylist(playlist.id, track.id);
      void queryClient.invalidateQueries({ queryKey: qk.playlist(playlist.id) });
      void queryClient.invalidateQueries({ queryKey: qk.playlists });
      toast(`«${track.title}» добавлен в «${playlist.name}»`);
    } catch {
      toast("Не удалось добавить трек в плейлист", "error");
    }
  };

  const onTracksChanged = () => void invalidateLibraryData();

  if (tracks.length === 0) {
    return (
      <div className="mc-surface flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Play className="h-5 w-5 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Треков пока нет.</p>
      </div>
    );
  }

  const groups = new Map<number, { track: Track; index: number }[]>();
  tracks.forEach((track, index) => {
    const disc = track.disc_no > 0 ? track.disc_no : 1;
    const list = groups.get(disc) ?? [];
    list.push({ track, index });
    groups.set(disc, list);
  });
  const showDiscs = groups.size > 1;

  return (
    <>
      <div className="md:mc-surface md:overflow-hidden">
        {[...groups.entries()].map(([disc, items]) => (
          <div key={disc}>
            {showDiscs && (
              <div className="border-b border-border/60 px-1 py-2 text-[13px] font-semibold text-muted-foreground md:bg-muted/40 md:px-3 md:py-1.5 md:text-[11px] md:font-medium md:uppercase md:tracking-[0.12em]">
                Диск {disc}
              </div>
            )}
            <div className="divide-y divide-border/60">
              {items.map(({ track, index }) => {
                const active = track.id === currentId;
                return (
                  <div
                    key={`${track.id}-${index}`}
                    draggable={Boolean(onReorder)}
                    onDragStart={() => setDragIndex(index)}
                    onDragOver={(event) => {
                      if (onReorder) event.preventDefault();
                    }}
                    onDrop={() => {
                      if (onReorder && dragIndex !== null && dragIndex !== index) {
                        onReorder(dragIndex, index);
                      }
                      setDragIndex(null);
                    }}
                    onDragEnd={() => setDragIndex(null)}
                    className={cn(
                      "group flex h-14 items-center gap-2 transition-colors hover:bg-muted/50 md:h-12 md:gap-3 md:px-3",
                      active && "md:bg-accent",
                      onReorder && "cursor-grab",
                      dragIndex === index && "opacity-50",
                    )}
                  >
                    {selectable && (
                      <input
                        className="ml-1 shrink-0"
                        type="checkbox"
                        checked={selected?.has(track.id) ?? false}
                        onChange={() => onToggleSelect?.(track.id)}
                        aria-label={`Выбрать ${track.title}`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onPlay(track, tracks)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[13px] tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground md:text-xs"
                      aria-label={`Играть ${track.title}`}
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
                        {track.artist ?? "Неизвестный исполнитель"}
                      </p>
                    </button>

                    <Link
                      to={track.album_id ? `/albums/${track.album_id}` : "#"}
                      className="hidden w-48 shrink-0 truncate text-xs text-muted-foreground hover:text-foreground lg:block"
                    >
                      {track.album ?? ""}
                    </Link>

                    <Button
                      variant="ghost"
                      size="icon"
                      className="hidden h-8 w-8 shrink-0 md:inline-flex"
                      onClick={() => onToggleStar(track)}
                      aria-label={starred.has(track.id) ? "Убрать из избранного" : "В избранное"}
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
                        toast(`«${track.title}» будет играть следующим`);
                      }}
                      onAddToQueue={() => {
                        addToQueue(track);
                        toast(`«${track.title}» добавлен в очередь`);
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
              })}
            </div>
          </div>
        ))}
      </div>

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
        Играть
      </MenuItem>
      <MenuItem
        icon={ListPlus}
        onClick={() => {
          onPlayNext();
          close();
        }}
      >
        Играть следующим
      </MenuItem>
      <MenuItem
        icon={ListEnd}
        onClick={() => {
          onAddToQueue();
          close();
        }}
      >
        В очередь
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
          {starred ? "Убрать из избранного" : "В избранное"}
        </MenuItem>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => setShowPlaylists((current) => !current)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted md:gap-2 md:rounded-md md:px-2.5 md:py-2"
      >
        <ListMusic className="h-4 w-4 text-muted-foreground" />
        <span className="flex-1">В плейлист</span>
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
              Плейлистов нет. Создать?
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
        Сведения
      </MenuItem>
      <MenuAnchor href={api.downloadUrl(track.id)} icon={Download} onClick={close}>
        Скачать
      </MenuAnchor>
      {track.album_id && (
        <MenuLink to={`/albums/${track.album_id}`} icon={Disc3} onClick={close}>
          К альбому
        </MenuLink>
      )}
      {track.album_artist_id && (
        <MenuLink to={`/artists/${track.album_artist_id}`} icon={UserRound} onClick={close}>
          К исполнителю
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
          Редактировать трек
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
          Редактировать альбом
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
            Убрать из плейлиста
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
              {track.artist ?? "Неизвестный исполнитель"}
            </p>
          </div>
        }
        trigger={(props) => (
          <Button
            {...props}
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            aria-label="Действия с треком"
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
