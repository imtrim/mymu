import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ImagePlus, Loader2, Pencil, Sparkles } from "lucide-react";

import { api, ApiError, type TagChanges, type Track } from "@/api";
import { Artwork } from "@/components/Artwork";
import { LibraryField } from "@/components/LibraryField";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/toast";
import { readFileAsDataUrl } from "@/lib/file";

type TrackEditDialogProps = {
  track: Track | null;
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
};

export function TrackEditDialog({
  track,
  open,
  onClose,
  onSaved,
}: TrackEditDialogProps) {
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [albumArtist, setAlbumArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [year, setYear] = useState("");
  const [trackNo, setTrackNo] = useState("");
  const [discNo, setDiscNo] = useState("");
  const [genres, setGenres] = useState("");
  const [artwork, setArtwork] = useState<{ data: string; mime: string } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !track) {
      return;
    }

    setTitle(track.title);
    setArtist(track.artist ?? "");
    setAlbumArtist(track.album_artist ?? "");
    setAlbum(track.album ?? "");
    setYear(track.album_year && track.album_year > 0 ? String(track.album_year) : "");
    setTrackNo(track.track_no > 0 ? String(track.track_no) : "");
    setDiscNo(track.disc_no > 0 ? String(track.disc_no) : "");
    setGenres("");
    setArtwork(null);
    setPreview(null);
    setError(null);
  }, [open, track]);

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

  const findTags = async () => {
    if (!track) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.admin.createTagEdit({ track_ids: [track.id], changes: { lookup: true } });
      toast("Looking up tags in MusicBrainz; changes will appear after processing.");
      onSaved?.();
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't start the tag lookup");
    } finally {
      setSaving(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!track) {
      return;
    }

    const changes: TagChanges = {};
    if (title.trim() && title.trim() !== track.title) changes.title = title.trim();
    if (artist.trim() && artist.trim() !== (track.artist ?? "")) {
      changes.artist = artist.trim();
    }
    if (albumArtist.trim() && albumArtist.trim() !== (track.album_artist ?? "")) {
      changes.album_artist = albumArtist.trim();
    }
    if (album.trim() && album.trim() !== (track.album ?? "")) {
      changes.album = album.trim();
    }
    if (year.trim() && Number(year) !== (track.album_year ?? 0)) {
      changes.year = Number(year);
    }
    if (trackNo.trim() && Number(trackNo) !== track.track_no) {
      changes.track_no = Number(trackNo);
    }
    if (discNo.trim() && Number(discNo) !== track.disc_no) {
      changes.disc_no = Number(discNo);
    }
    if (genres.trim()) {
      changes.genres = genres
        .split(",")
        .map((genre) => genre.trim())
        .filter(Boolean);
    }

    if (Object.keys(changes).length === 0 && !artwork) {
      setError("Change at least one field or pick a cover");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.admin.createTagEdit({
        track_ids: [track.id],
        changes,
        ...(artwork
          ? { artwork_base64: artwork.data, artwork_mime: artwork.mime }
          : {}),
      });
      toast("Track sent to the worker. Changes will appear after processing.");
      onSaved?.();
      onClose();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't save the track");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit track"
      description={track ? `${track.title} · ${track.artist ?? "Unknown artist"}` : undefined}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => void findTags()} disabled={saving || !track}>
            <Sparkles className="mr-2 h-4 w-4" />
            Find tags
          </Button>
          <Button
            type="submit"
            form="track-edit-form"
            disabled={saving || !track}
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
      <form id="track-edit-form" onSubmit={(event) => void submit(event)} className="space-y-4">

        <div className="flex flex-col gap-4 sm:flex-row">
          <label className="group relative block h-32 w-32 shrink-0 cursor-pointer overflow-hidden rounded-md">
            {preview ? (
              <img src={preview} alt="New cover" className="h-full w-full object-cover" />
            ) : (
              <Artwork
                albumId={track?.album_id}
                title={track?.album ?? "Cover"}
                className="h-full w-full"
              />
            )}
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-black/55 text-xs font-medium text-white opacity-0 transition group-hover:opacity-100">
              <ImagePlus className="h-5 w-5" />
              Replace
            </span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => void onArtwork(event)}
            />
          </label>

          <div className="min-w-0 flex-1 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5 text-sm">
                <span className="font-medium">Title</span>
                <input
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  className="mc-field"
                  required
                />
              </label>
              <LibraryField
                kind="artist"
                label="Artist"
                value={artist}
                onChange={setArtist}
                onPick={(picked) => setArtist(picked.name)}
              />
              <LibraryField
                kind="album"
                label="Album"
                value={album}
                onChange={setAlbum}
                onPick={(picked) => {
                  setAlbum(picked.title);
                  setAlbumArtist(picked.album_artist);
                  setYear(picked.year > 0 ? String(picked.year) : "");
                }}
              />
              <LibraryField
                kind="artist"
                label="Album artist"
                value={albumArtist}
                onChange={setAlbumArtist}
                onPick={(picked) => setAlbumArtist(picked.name)}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Track number</span>
            <input
              value={trackNo}
              onChange={(event) => setTrackNo(event.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              placeholder="—"
              className="mc-field"
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">Disc number</span>
            <input
              value={discNo}
              onChange={(event) => setDiscNo(event.target.value.replace(/\D/g, ""))}
              inputMode="numeric"
              placeholder="—"
              className="mc-field"
            />
          </label>
        </div>

        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Genres</span>
          <input
            value={genres}
            onChange={(event) => setGenres(event.target.value)}
            placeholder="Comma-separated, e.g. Synthwave, Electronic"
            className="mc-field"
          />
        </label>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <p className="text-xs text-muted-foreground">
          Changes are written to the file by a background worker. Empty fields are left unchanged.
          “Find tags” fills empty fields from MusicBrainz and, if enabled in Admin, moves the track to its latest album.
          If you change the album or year of just one track, it may end up as a separate
          album.
        </p>
      </form>
    </Dialog>
  );
}
