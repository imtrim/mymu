import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ImagePlus, Loader2, Pencil } from "lucide-react";

import { api, ApiError, type AlbumDetail } from "@/api";
import { Artwork } from "@/components/Artwork";
import { LibraryField } from "@/components/LibraryField";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/toast";
import { tracksLabel } from "@/lib/plural";
import { readFileAsDataUrl } from "@/lib/file";

type AlbumEditDialogProps = {
  albumId: string | null;
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
};

export function AlbumEditDialog({
  albumId,
  open,
  onClose,
  onSaved,
}: AlbumEditDialogProps) {
  const { toast } = useToast();
  const [album, setAlbum] = useState<AlbumDetail | null>(null);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [trackArtist, setTrackArtist] = useState("");
  const [year, setYear] = useState("");
  const [genres, setGenres] = useState("");
  const [artwork, setArtwork] = useState<{ data: string; mime: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !albumId) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setAlbum(null);
    setArtwork(null);
    setPreview(null);
    setTrackArtist("");
    setGenres("");
    api
      .album(albumId)
      .then((loaded) => {
        if (cancelled) return;
        setAlbum(loaded);
        setTitle(loaded.title);
        setArtist(loaded.album_artist);
        setYear(loaded.year > 0 ? String(loaded.year) : "");
      })
      .catch((caught) => {
        if (cancelled) return;
        setError(caught instanceof ApiError ? caught.message : "Couldn't load the album");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, albumId]);

  const onArtwork = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError("Cover is larger than 12 MB");
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(file);
      setPreview(dataUrl);
      setArtwork({ data: dataUrl.split(",")[1] ?? "", mime: file.type || "image/jpeg" });
    } catch {
      setError("Couldn't read the cover");
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!album || !title.trim() || !artist.trim()) {
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.admin.createTagEdit({
        track_ids: album.tracks.map((track) => track.id),
        changes: {
          album: title.trim(),
          album_artist: artist.trim(),
          ...(trackArtist.trim() ? { artist: trackArtist.trim() } : {}),
          ...(year.trim() ? { year: Number(year) } : {}),
          ...(genres.trim()
            ? {
                genres: genres
                  .split(",")
                  .map((genre) => genre.trim())
                  .filter(Boolean),
              }
            : {}),
        },
        ...(artwork
          ? { artwork_base64: artwork.data, artwork_mime: artwork.mime }
          : {}),
      });
      toast(
        `Album “${title.trim()}” sent to the worker. Changes will appear after processing.`,
      );
      onSaved?.();
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't save the album");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit album"
      description={
        album
          ? `${tracksLabel(album.track_count)} · changes apply to the whole album`
          : "Loading album details…"
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="album-edit-form"
            disabled={saving || loading || !album}
          >
            {saving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Pencil className="mr-2 h-4 w-4" />
            )}
            Save
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading…
        </div>
      ) : (
        <form id="album-edit-form" onSubmit={(event) => void submit(event)} className="space-y-4">

          <div className="flex flex-col gap-4 sm:flex-row">
            <label className="group relative block h-32 w-32 shrink-0 cursor-pointer overflow-hidden rounded-md">
              {preview ? (
                <img src={preview} alt="New cover" className="h-full w-full object-cover" />
              ) : (
                <Artwork
                  albumId={album?.id}
                  title={album?.title ?? "Cover"}
                  className="h-full w-full"
                />
              )}
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/55 text-xs font-medium text-white opacity-0 transition group-hover:opacity-100">
                <ImagePlus className="h-5 w-5" />
                Replace
              </span>
              <input type="file" accept="image/*" className="hidden" onChange={(event) => void onArtwork(event)} />
            </label>

            <div className="min-w-0 flex-1 space-y-3">
              <LibraryField
                kind="album"
                label="Album title"
                value={title}
                onChange={setTitle}
                required
                onPick={(picked) => {
                  setTitle(picked.title);
                  setArtist(picked.album_artist);
                  setYear(picked.year > 0 ? String(picked.year) : "");
                }}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_7rem]">
                <LibraryField
                  kind="artist"
                  label="Album artist"
                  value={artist}
                  onChange={setArtist}
                  required
                  onPick={(picked) => setArtist(picked.name)}
                />
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium">Year</span>
                  <input
                    value={year}
                    onChange={(event) => setYear(event.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    placeholder="—"
                    className="mc-field"
                  />
                </label>
              </div>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Track artist</span>
                <input
                  value={trackArtist}
                  onChange={(event) => setTrackArtist(event.target.value)}
                  placeholder="Leave unchanged"
                  className="mc-field"
                />
              </label>
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Genres</span>
                <input
                  value={genres}
                  onChange={(event) => setGenres(event.target.value)}
                  placeholder="Comma-separated, optional"
                  className="mc-field"
                />
              </label>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <p className="text-xs text-muted-foreground">
            If you pick an album from the library, the tracks will move into it. Title, album artist, year, genres and cover are written to every track
            on the album. Fill in “Track artist” only if you need to replace
            the artist on all tracks.
          </p>
        </form>
      )}
    </Dialog>
  );
}
