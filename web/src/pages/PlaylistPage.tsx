import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ListChecks, ListPlus, Lock, MoreHorizontal, Pencil, Share2, Trash2 } from "lucide-react";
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
      : "Не удалось загрузить плейлист"
    : null;
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPublic, setEditPublic] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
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

  const removeTrack = async (position: number) => {
    if (!playlistId) {
      return;
    }
    try {
      await api.removeFromPlaylist(playlistId, position);
      toast("Трек убран из плейлиста");
      load();
    } catch (caught) {
      fail(caught, "Не удалось убрать трек");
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
      fail(caught, "Не удалось сохранить плейлист");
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
    if (!playlistId || !detail) return;
    const ids = detail.tracks.map((track) => track.id);
    const [moved] = ids.splice(from, 1);
    if (!moved) return;
    ids.splice(to, 0, moved);
    const key = qk.playlist(playlistId);
    const previous = client.getQueryData<PlaylistDetail>(key);
    if (previous) {
      const tracks = [...previous.tracks];
      const [movedTrack] = tracks.splice(from, 1);
      tracks.splice(to, 0, movedTrack);
      client.setQueryData<PlaylistDetail>(key, { ...previous, tracks });
    }
    try {
      await api.reorderPlaylist(playlistId, ids);
      load();
    } catch (caught) {
      if (previous) {
        client.setQueryData(key, previous);
      }
      fail(caught, "Не удалось изменить порядок");
    }
  };

  const removeSelected = async () => {
    if (!playlistId || !detail) return;
    const positions = detail.tracks
      .map((track, index) => (selected.has(track.id) ? index : -1))
      .filter((index) => index >= 0)
      .sort((left, right) => right - left);
    try {
      for (const position of positions) {
        await api.removeFromPlaylist(playlistId, position);
      }
      setSelected(new Set());
      setSelecting(false);
      load();
    } catch (caught) {
      fail(caught, "Не удалось удалить треки");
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
    if (!playlistId || !(await confirm({ title: "Удалить плейлист?", description: "Треки останутся в библиотеке.", confirmLabel: "Удалить", destructive: true }))) {
      return;
    }
    try {
      await api.deletePlaylist(playlistId);
      client.removeQueries({ queryKey: qk.playlist(playlistId) });
      void client.invalidateQueries({ queryKey: qk.playlists });
      navigate("/playlists");
    } catch (caught) {
      fail(caught, "Не удалось удалить плейлист");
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
        kind="Плейлист"
        backdrop={coverAlbumId ? api.artworkUrl(coverAlbumId, 300) : null}
        title={detail.playlist.name}
        backTo="/playlists"
        backLabel="Плейлисты"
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
            {detail.playlist.is_public ? "публичный" : "приватный"}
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
            trigger={(props) => <EntityAction {...props} icon={MoreHorizontal} label="Ещё" />}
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
                    Редактировать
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
                    Доступ
                  </MenuItem>
                )}
                {canEdit && detail.tracks.length > 0 && (
                  <MenuItem
                    icon={ListChecks}
                    onClick={() => {
                      close();
                      setSelecting(true);
                    }}
                  >
                    Выбрать треки
                  </MenuItem>
                )}
                <MenuAnchor href={api.playlistM3uUrl(detail.playlist.id)} icon={Download} onClick={close}>
                  Скачать M3U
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
                      Удалить плейлист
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
        title="Плейлист"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditOpen(false)} disabled={editBusy}>
              Отмена
            </Button>
            <Button type="submit" form="playlist-edit" disabled={editBusy || !editName.trim()}>
              Сохранить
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
            placeholder="Название"
            className="mc-field"
            autoFocus
          />
          <textarea
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
            placeholder="Описание"
            rows={3}
            className="mc-field min-h-20 resize-none py-2"
          />
          <label className="flex items-center justify-between gap-3 rounded-xl bg-foreground/[0.05] px-3 py-3 text-sm">
            <span>
              Публичный плейлист
              <span className="block text-xs text-muted-foreground">Виден всем пользователям сервера</span>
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
          Скрыто {detail.hidden_count} треков — они из библиотек, к которым у вас нет доступа.
        </div>
      )}

      {canEdit && selecting && (
        <div className="sticky top-14 z-20 flex flex-wrap items-center gap-2 rounded-2xl bg-background/80 py-2 backdrop-blur-xl md:top-16">
          <>
              <span className="mr-auto text-sm font-medium">Выбрано: {selected.size}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={queueSelected}
                disabled={selected.size === 0}
              >
                <ListPlus className="mr-2 h-4 w-4" />
                В очередь
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void removeSelected()}
                disabled={selected.size === 0}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Удалить
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelected(new Set());
                  setSelecting(false);
                }}
              >
                Отмена
              </Button>
            </>
        </div>
      )}

      <TrackList
        tracks={detail.tracks}
        onPlay={(track, queue) => playTrack(track, queue)}
        onRemove={canEdit ? (position) => void removeTrack(position) : undefined}
        onReorder={canEdit ? (from, to) => void reorder(from, to) : undefined}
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
