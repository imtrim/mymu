import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpDown,
  Download,
  ListChecks,
  ListPlus,
  Lock,
  MoreHorizontal,
  Pencil,
  Share2,
  Trash2,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";

import { api, ApiError, type PlaylistDetail } from "@/api";
import { useAuth } from "@/auth";
import { EntityAction, EntityHeader } from "@/components/EntityHeader";
import { PlaylistCover } from "@/components/PlaylistCover";
import { PlaylistShareDialog } from "@/components/PlaylistShareDialog";
import { TrackList } from "@/components/TrackList";
import { ActionMenu, MenuAnchor, MenuItem, MenuSeparator } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EntityPageSkeleton } from "@/components/ui/skeleton";
import { can, P } from "@/permissions";
import { usePlayer } from "@/player";
import { qk, shuffled } from "@/queries";
import { useToast } from "@/toast";
import { useConfirm } from "@/confirm";
import { tracksLabel } from "@/lib/plural";

export function PlaylistPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  const navigate = useNavigate();
  const client = useQueryClient();
  const detailQuery = useQuery({
    queryKey: qk.playlist(playlistId ?? ""),
    queryFn: () => api.playlist(playlistId!),
    enabled: Boolean(playlistId),
  });
  const detail = detailQuery.data;
  const error = detailQuery.error
    ? detailQuery.error instanceof ApiError
      ? detailQuery.error.message
      : "Couldn't load playlist"
    : null;
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPublic, setEditPublic] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const playTrack = usePlayer((state) => state.playTrack);
  const addToQueue = usePlayer((state) => state.addToQueue);
  const { user } = useAuth();
  const { toast } = useToast();
  const confirm = useConfirm();

  const load = () => {
    void client.invalidateQueries({ queryKey: qk.playlist(playlistId ?? "") });
    void client.invalidateQueries({ queryKey: qk.playlists });
  };

  const fail = (caught: unknown, fallback: string) =>
    toast(caught instanceof ApiError ? caught.message : fallback, "error");

  const [mutating, setMutating] = useState(false);

  const removeTrack = async (index: number) => {
    const position = detail?.positions[index];
    if (!playlistId || position === undefined || mutating) {
      return;
    }
    setMutating(true);
    try {
      await api.removeFromPlaylist(playlistId, [position]);
      toast("Track removed from playlist");
    } catch (caught) {
      fail(caught, "Couldn't remove track");
    } finally {
      await client.invalidateQueries({ queryKey: qk.playlist(playlistId) });
      void client.invalidateQueries({ queryKey: qk.playlists });
      setMutating(false);
    }
  };

  const openEdit = () => {
    if (!detail) return;
    setEditName(detail.playlist.name);
    setEditDescription(detail.playlist.description ?? "");
    setEditPublic(detail.playlist.is_public);
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!playlistId || !editName.trim()) return;
    setEditBusy(true);
    try {
      await api.updatePlaylist(playlistId, {
        name: editName.trim(),
        description: editDescription.trim(),
        is_public: editPublic,
      });
      setEditOpen(false);
      load();
    } catch (caught) {
      fail(caught, "Couldn't save playlist");
    } finally {
      setEditBusy(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const reorder = async (from: number, to: number) => {
    if (!playlistId || !detail || mutating) return;
    const order = [...detail.positions];
    const [moved] = order.splice(from, 1);
    if (moved === undefined) return;
    order.splice(to, 0, moved);
    const key = qk.playlist(playlistId);
    const previous = client.getQueryData<PlaylistDetail>(key);
    if (previous) {
      const tracks = [...previous.tracks];
      const [movedTrack] = tracks.splice(from, 1);
      tracks.splice(to, 0, movedTrack);
      client.setQueryData<PlaylistDetail>(key, { ...previous, tracks });
    }
    try {
      await api.reorderPlaylist(playlistId, order);
      load();
    } catch (caught) {
      if (previous) {
        client.setQueryData(key, previous);
      }
      fail(caught, "Couldn't reorder");
    }
  };

  const removeSelected = async () => {
    if (!playlistId || !detail || mutating) return;
    const positions = detail.tracks.flatMap((track, index) =>
      selected.has(track.id) ? [detail.positions[index]] : [],
    );
    if (positions.length === 0) return;
    setMutating(true);
    try {
      await api.removeFromPlaylist(playlistId, positions);
      setSelected(new Set());
      setSelecting(false);
    } catch (caught) {
      fail(caught, "Couldn't delete tracks");
    } finally {
      await client.invalidateQueries({ queryKey: qk.playlist(playlistId) });
      void client.invalidateQueries({ queryKey: qk.playlists });
      setMutating(false);
    }
  };

  const queueSelected = () => {
    if (!detail) return;
    for (const track of detail.tracks) {
      if (selected.has(track.id)) addToQueue(track);
    }
    setSelected(new Set());
    setSelecting(false);
  };

  const removePlaylist = async () => {
    if (!playlistId || !(await confirm({ title: "Delete playlist?", description: "The tracks will stay in your Library.", confirmLabel: "Delete", destructive: true }))) {
      return;
    }
    try {
      await api.deletePlaylist(playlistId);
      client.removeQueries({ queryKey: qk.playlist(playlistId) });
      void client.invalidateQueries({ queryKey: qk.playlists });
      navigate("/playlists");
    } catch (caught) {
      fail(caught, "Couldn't delete playlist");
    }
  };

  if (error && !detail) {
    return <div className="mc-surface p-8 text-center text-sm text-destructive">{error}</div>;
  }

  if (!detail) {
    return (
      <EntityPageSkeleton />
    );
  }

  const canManage =
    (detail.permissions & P.PLAYLIST_MANAGE) !== 0 || can(user, P.ADMINISTRATOR);
  const canEdit = (detail.permissions & P.PLAYLIST_EDIT) !== 0 || canManage;

  const coverAlbumId = detail.tracks.find((track) => track.album_id)?.album_id ?? null;

  return (
    <div className="space-y-6">
      <EntityHeader
        kind="Playlist"
        backdrop={coverAlbumId ? api.artworkUrl(coverAlbumId, 300) : null}
        title={detail.playlist.name}
        backTo="/playlists"
        backLabel="Playlists"
        artwork={
          <PlaylistCover
            playlistId={detail.playlist.id}
            tracks={detail.tracks}
            size={600}
            iconClassName="h-12 w-12"
          />
        }
        meta={
          <span>
            {detail.playlist.owner} · {tracksLabel(detail.playlist.song_count)} ·{" "}
            {detail.playlist.is_public ? "public" : "private"}
          </span>
        }
        onPlay={() => {
          const first = detail.tracks[0];
          if (first) {
            playTrack(first, detail.tracks);
          }
        }}
        onShuffle={() => {
          const queue = shuffled(detail.tracks);
          if (queue[0]) {
            playTrack(queue[0], queue);
          }
        }}
        playDisabled={detail.tracks.length === 0}
        actions={
          <ActionMenu
            header={<p className="truncate font-semibold">{detail.playlist.name}</p>}
            trigger={(props) => <EntityAction {...props} icon={MoreHorizontal} label="More" />}
          >
            {(close) => (
              <>
                {canManage && (
                  <MenuItem
                    icon={Pencil}
                    onClick={() => {
                      close();
                      openEdit();
                    }}
                  >
                    Edit
                  </MenuItem>
                )}
                {canManage && (
                  <MenuItem
                    icon={Share2}
                    onClick={() => {
                      close();
                      setShareOpen(true);
                    }}
                  >
                    Sharing
                  </MenuItem>
                )}
                {canEdit && detail.tracks.length > 0 && (
                  <MenuItem
                    icon={ListChecks}
                    onClick={() => {
                      close();
                      setReordering(false);
                      setSelecting(true);
                    }}
                  >
                    Select tracks
                  </MenuItem>
                )}
                {canManage && detail.tracks.length > 1 && (
                  <MenuItem
                    icon={ArrowUpDown}
                    onClick={() => {
                      close();
                      setSelecting(false);
                      setReordering(true);
                    }}
                  >
                    Reorder
                  </MenuItem>
                )}
                <MenuAnchor href={api.playlistM3uUrl(detail.playlist.id)} icon={Download} onClick={close}>
                  Download M3U
                </MenuAnchor>
                {canManage && (
                  <>
                    <MenuSeparator />
                    <MenuItem
                      icon={Trash2}
                      destructive
                      onClick={() => {
                        close();
                        void removePlaylist();
                      }}
                    >
                      Delete playlist
                    </MenuItem>
                  </>
                )}
              </>
            )}
          </ActionMenu>
        }
      />

      {detail.playlist.description && (
        <p className="max-w-3xl whitespace-pre-line text-sm text-muted-foreground">
          {detail.playlist.description}
        </p>
      )}

      <Dialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Playlist"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={editBusy}>
              Cancel
            </Button>
            <Button type="submit" form="playlist-edit" disabled={editBusy || !editName.trim()}>
              Save
            </Button>
          </>
        }
      >
        <form
          id="playlist-edit"
          onSubmit={(event) => {
            event.preventDefault();
            void saveEdit();
          }}
          className="space-y-3"
        >
          <input
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            placeholder="Name"
            className="mc-field"
            autoFocus
          />
          <textarea
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
            placeholder="Description"
            rows={3}
            className="mc-field min-h-20 resize-none py-2"
          />
          <label className="flex items-center justify-between gap-3 rounded-xl bg-foreground/[0.05] px-3 py-3 text-sm">
            <span>
              Public playlist
              <span className="block text-xs text-muted-foreground">Visible to everyone on this server</span>
            </span>
            <input
              type="checkbox"
              checked={editPublic}
              onChange={(event) => setEditPublic(event.target.checked)}
              className="h-5 w-5 accent-foreground"
            />
          </label>
        </form>
      </Dialog>

      {detail.hidden_count > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-4 py-3 text-xs text-muted-foreground">
          <Lock className="h-4 w-4" />
          Hidden tracks: {detail.hidden_count}. They're in libraries you don't have access to.
        </div>
      )}

      {canManage && reordering && (
        <div className="sticky top-14 z-20 flex items-center gap-2 rounded-2xl bg-background/80 py-2 backdrop-blur-xl md:top-16">
          <span className="mr-auto text-sm text-muted-foreground">
            Drag tracks by <span className="font-medium text-foreground">⋮⋮</span>
          </span>
          <Button size="sm" onClick={() => setReordering(false)}>
            Done
          </Button>
        </div>
      )}

      {canEdit && selecting && (
        <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-2xl bg-background/80 py-2 backdrop-blur-xl md:top-16">
          <>
              <span className="mr-auto text-sm font-medium">Selected: {selected.size}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={queueSelected}
                disabled={selected.size === 0}
              >
                <ListPlus className="mr-2 h-4 w-4" />
                Add to queue
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void removeSelected()}
                disabled={selected.size === 0}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelected(new Set());
                  setSelecting(false);
                }}
              >
                Cancel
              </Button>
            </>
        </div>
      )}

      <TrackList
        tracks={detail.tracks}
        onPlay={(track, queue) => playTrack(track, queue)}
        onRemove={canEdit ? (position) => void removeTrack(position) : undefined}
        onReorder={canManage && reordering ? (from, to) => void reorder(from, to) : undefined}
        selectable={selecting}
        selected={selected}
        onToggleSelect={toggleSelect}
      />

      <PlaylistShareDialog
        playlistId={detail.playlist.id}
        playlistName={detail.playlist.name}
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        onChanged={load}
      />
    </div>
  );
}
