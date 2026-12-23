import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Loader2,
  Music2,
  UploadCloud,
} from "lucide-react";
import { Link } from "react-router-dom";
import * as tus from "tus-js-client";

import { api, ApiError, type Library, type UploadRecord } from "@/api";
import { useAuth } from "@/auth";
import { canAnyLibrary, canLibrary, P } from "@/permissions";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { cn } from "@/lib/utils";
import { invalidateLibraryData } from "@/queries";

const AUDIO_ACCEPT =
  "audio/*,.aac,.aif,.aiff,.ape,.flac,.m4a,.mp3,.mp4,.oga,.ogg,.opus,.wav,.wma";

const PARALLEL_UPLOADS = 3;

/** Tags the server may wipe from a file before it looks the track up. */
const CLEARABLE = [
  { value: "genre", label: "Genre" },
  { value: "album", label: "Album" },
  { value: "album_artist", label: "Album artist" },
  { value: "year", label: "Year" },
  { value: "track", label: "Track and disc number" },
  { value: "cover", label: "Cover" },
  { value: "lyrics", label: "Lyrics" },
];
const CLEAR_KEY = "mymu-upload-clear";

function savedClear(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(CLEAR_KEY) ?? "[]") as unknown;
    return Array.isArray(saved)
      ? saved.filter((item): item is string => CLEARABLE.some((tag) => tag.value === item))
      : [];
  } catch {
    return [];
  }
}

type UploadItem = {
  id: string;
  name: string;
  progress: number;
  status: "queued" | "uploading" | "done" | "error";
  error?: string;
};

export function UploadPage() {
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [libraryId, setLibraryId] = useState("");
  const [items, setItems] = useState<UploadItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadRecord[]>([]);
  const [librariesLoading, setLibrariesLoading] = useState(true);
  const pending = useRef<{ id: string; file: File; target: string; clear: string[] }[]>([]);
  const [clear, setClear] = useState<string[]>(savedClear);

  const toggleClear = (value: string) => {
    setClear((current) => {
      const next = current.includes(value)
        ? current.filter((item) => item !== value)
        : CLEARABLE.map((tag) => tag.value).filter((tag) => tag === value || current.includes(tag));
      localStorage.setItem(CLEAR_KEY, JSON.stringify(next));
      return next;
    });
  };
  const active = useRef(0);
  const refreshTimer = useRef<number | undefined>(undefined);
  const { user } = useAuth();
  const uploadable = libraries.filter((library) =>
    canLibrary(user, library.id, P.LIBRARY_UPLOAD),
  );

  const loadUploads = () =>
    api
      .uploads()
      .then(setUploads)
      .catch(() => setUploads([]));

  useEffect(() => {
    void loadUploads();
    folderRef.current?.setAttribute("webkitdirectory", "");
    api
      .libraries()
      .then(setLibraries)
      .catch((caught) =>
        setError(
          caught instanceof ApiError ? caught.message : "Couldn't load libraries",
        ),
      )
      .finally(() => setLibrariesLoading(false));
    return () => window.clearTimeout(refreshTimer.current);
  }, []);

  useEffect(() => {
    if (uploadable.length === 0) {
      if (libraryId) {
        setLibraryId("");
      }
      return;
    }
    if (!uploadable.some((library) => library.id === libraryId)) {
      setLibraryId(
        uploadable.find((library) => library.is_import_target)?.id ?? uploadable[0]?.id ?? "",
      );
    }
  }, [libraries, user, libraryId]);

  const updateItem = (id: string, patch: Partial<UploadItem>) => {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const uploadFiles = (files: FileList | null) => {
    if (!files || files.length === 0) {
      return;
    }
    if (!libraryId) {
      setError("Pick a library first");
      return;
    }

    setError(null);
    const target = libraryId;
    const added = Array.from(files).map((file) => ({
      id: `${file.name}-${Date.now()}-${Math.random()}`,
      file,
      target,
      clear,
    }));
    setItems((current) => [
      ...current,
      ...added.map(({ id, file }) => ({ id, name: file.name, progress: 0, status: "queued" as const })),
    ]);
    pending.current.push(...added);
    pump();
  };

  const finished = () => {
    active.current -= 1;
    window.clearTimeout(refreshTimer.current);
    refreshTimer.current = window.setTimeout(() => {
      void loadUploads();
      void invalidateLibraryData();
    }, 1500);
    pump();
  };

  const pump = () => {
    while (active.current < PARALLEL_UPLOADS && pending.current.length > 0) {
      const next = pending.current.shift();
      if (!next) {
        return;
      }
      active.current += 1;
      const { id, file, target, clear: cleared } = next;
      updateItem(id, { status: "uploading" });

      const upload = new tus.Upload(file, {
        endpoint: `/tus?library_id=${encodeURIComponent(target)}`,
        retryDelays: [0, 1000, 3000, 5000],
        metadata: {
          filename: file.name,
          filetype: file.type,
          ...(cleared.length > 0 ? { clear: cleared.join(",") } : {}),
        },
        onError: (uploadError) => {
          updateItem(id, { status: "error", error: uploadError.message });
          finished();
        },
        onProgress: (uploaded, total) => {
          updateItem(id, {
            progress: total > 0 ? Math.round((uploaded / total) * 100) : 0,
          });
        },
        onSuccess: () => {
          updateItem(id, { status: "done", progress: 100 });
          finished();
        },
      });

      upload
        .findPreviousUploads()
        .then((previous) => {
          if (previous.length > 0) {
            upload.resumeFromPreviousUpload(previous[0]);
          }
          upload.start();
        })
        .catch(() => upload.start());
    }
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    uploadFiles(event.target.files);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    uploadFiles(event.dataTransfer.files);
  };

  return (
    <div className="space-y-7">
      <PageHeader
        title="Upload"
        description="Files go to the selected library and are indexed automatically"
        actions={
          canAnyLibrary(user, P.LIBRARY_EDIT_TAGS) ? (
            <Button asChild variant="secondary" size="sm">
              <Link to="/admin/tags">Tag editor</Link>
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div className="mc-surface bg-destructive/10 p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {uploadable.length === 0 && !error && !librariesLoading && (
        <div className="mc-surface bg-destructive/10 p-4 text-sm text-destructive">
          You don't have permission to upload to any library. Ask an administrator for
          access.
        </div>
      )}

      <div className="mc-surface p-4 md:p-5">
        <label className="block max-w-md space-y-1.5 text-sm">
          <span className="font-medium">Library</span>
          <select
            value={libraryId}
            onChange={(event) => setLibraryId(event.target.value)}
            className="mc-select"
          >
            {uploadable.length === 0 && <option value="">No libraries available</option>}
            {uploadable.map((library) => (
              <option key={library.id} value={library.id}>
                {library.name}
                {library.is_import_target ? " (import target)" : ""}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="mt-5 space-y-2">
          <legend className="text-sm font-medium">Clear tags before lookup</legend>
          <p className="text-xs text-muted-foreground">
            For files from unknown sources with wrong tags: the selected tags are removed from
            the file and mymu fills them in again from MusicBrainz. If the track isn't found there,
            they stay empty. Title and artist are kept — they are used to find the track.
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            {CLEARABLE.map((tag) => {
              const on = clear.includes(tag.value);
              return (
                <button
                  key={tag.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleClear(tag.value)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition active:scale-95",
                    on
                      ? "border-transparent bg-foreground text-background"
                      : "border-border/70 text-foreground hover:bg-foreground/[0.06]",
                  )}
                >
                  {on && <Check className="h-3.5 w-3.5" />}
                  {tag.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition md:py-14",
            dragging
              ? "border-foreground bg-muted"
              : "border-border/80 bg-background/40 hover:border-primary/40 hover:bg-accent/30",
          )}
        >
          <span className="flex h-16 w-16 items-center justify-center rounded-lg bg-muted text-foreground">
            <UploadCloud className="h-7 w-7" />
          </span>
          <h2 className="mt-4 text-lg font-semibold">
            <span className="md:hidden">Add files</span>
            <span className="hidden md:inline">Drop files here</span>
          </h2>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            MP3, FLAC, OGG, M4A and other audio formats. You can pick several files
            at once.
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={AUDIO_ACCEPT}
            className="hidden"
            onChange={onFiles}
          />
          <Button
            className="mt-5"
            onClick={() => inputRef.current?.click()}
            disabled={!libraryId}
          >
            <Music2 className="mr-2 h-4 w-4" />
            Choose files
          </Button>
        </div>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Upload history
        </h2>
        {uploads.length === 0 ? (
          <p className="text-sm text-muted-foreground">No uploads yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">File</th>
                  <th className="px-3 py-2 font-medium">Size</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {uploads.map((upload) => (
                  <tr key={upload.id}>
                    <td className="max-w-80 truncate px-3 py-1.5">{upload.filename}</td>
                    <td className="px-3 py-1.5 tabular-nums">
                      {Math.round(upload.size / 1024)} KB
                    </td>
                    <td className="px-3 py-1.5">
                      {upload.status}
                      {upload.status !== "complete" && upload.size > 0
                        ? ` · ${Math.round((upload.offset / upload.size) * 100)}%`
                        : ""}
                    </td>
                    <td className="px-3 py-1.5">
                      {new Date(upload.updated_at).toLocaleString("en-US")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {items.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Uploads</h2>
            <button
              type="button"
              onClick={() => setItems([])}
              className="text-xs text-muted-foreground transition hover:text-foreground"
            >
              Clear list
            </button>
          </div>
          {items.map((item) => (
            <div key={item.id} className="mc-surface rounded-md p-3">
              <div className="flex items-center gap-3 text-sm">
                <span className="shrink-0 text-muted-foreground">
                  {item.status === "done" ? (
                    <CheckCircle2 className="h-4 w-4 text-foreground" />
                  ) : item.status === "error" ? (
                    <AlertCircle className="h-4 w-4 text-destructive" />
                  ) : (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {item.status === "done"
                    ? "done"
                    : item.status === "error"
                      ? "error"
                      : item.status === "queued"
                        ? "queued"
                        : `${item.progress}%`}
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn(
                    "h-full rounded-full transition-all",
                    item.status === "error" ? "bg-destructive" : "bg-primary",
                  )}
                  style={{ width: `${item.progress}%` }}
                />
              </div>
              {item.error && <p className="mt-1 text-xs text-destructive">{item.error}</p>}
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            When an upload finishes, a library scan starts — the track will appear in a few
            seconds.
          </p>
        </section>
      )}
    </div>
  );
}
