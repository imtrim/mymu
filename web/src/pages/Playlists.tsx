import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { ListMusic, Plus } from "lucide-react";

import { api, ApiError } from "@/api";
import { useAuth } from "@/auth";
import { PlaylistCard } from "@/components/MediaCard";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { CardGridSkeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { can, P } from "@/permissions";
import { qk, usePlaylists } from "@/queries";
import { useToast } from "@/toast";

export function PlaylistsPage() {
  const playlistsQuery = usePlaylists();
  const playlists = playlistsQuery.data ?? (playlistsQuery.isError ? [] : null);
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const navigate = useNavigate();
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const { user } = useAuth();
  const canCreate = can(user, P.PLAYLIST_CREATE);
  const error =
    actionError ??
    (playlistsQuery.error
      ? playlistsQuery.error instanceof ApiError
        ? playlistsQuery.error.message
        : "Не удалось загрузить плейлисты"
      : null);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      return;
    }
    setBusy(true);
    try {
      const createdPlaylist = await api.createPlaylist(name.trim());
      toast(`Плейлист «${name.trim()}» создан`);
      setName("");
      setCreateOpen(false);
      client.setQueryData(qk.playlist(createdPlaylist.playlist.id), createdPlaylist);
      void client.invalidateQueries({ queryKey: qk.playlists });
      navigate(`/playlists/${createdPlaylist.playlist.id}`);
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : "Не удалось создать плейлист");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Плейлисты" description="Личные и публичные подборки." />

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Новый плейлист"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={busy}>
              Отмена
            </Button>
            <Button type="submit" form="playlist-create" disabled={busy || !name.trim()}>
              Создать
            </Button>
          </>
        }
      >
        <form id="playlist-create" onSubmit={(event) => void create(event)}>
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Название"
            autoFocus
          />
        </form>
      </Dialog>


      {error && (
        <div className="mc-surface border-destructive/30 p-4 text-sm text-destructive">{error}</div>
      )}

      {playlists === null ? (
        <CardGridSkeleton count={6} />
      ) : playlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic className="h-5 w-5" />}
          title="Плейлистов пока нет"
          description="Создайте первую подборку и добавляйте треки из библиотеки."
          action={
            canCreate ? (
              <Button onClick={() => setCreateOpen(true)} className="rounded-full">
                <Plus />
                Новый плейлист
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6">
          {canCreate && <NewPlaylistTile onClick={() => setCreateOpen(true)} />}
          {playlists.map((playlist) => (
            <PlaylistCard key={playlist.id} playlist={playlist} />
          ))}
        </div>
      )}
    </div>
  );
}

function NewPlaylistTile({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group min-w-0 text-left">
      <span className="flex aspect-square items-center justify-center rounded-lg border-2 border-dashed border-border text-muted-foreground transition-colors group-hover:border-foreground/40 group-hover:text-foreground group-active:scale-[0.98]">
        <Plus className="h-8 w-8" />
      </span>
      <span className="mt-2 block truncate text-sm font-medium">Новый плейлист</span>
    </button>
  );
}
