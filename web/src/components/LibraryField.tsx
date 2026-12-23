import { useEffect, useState } from "react";
import { Library, Loader2 } from "lucide-react";

import { api, type Album, type Artist } from "@/api";
import { cn } from "@/lib/utils";
import { albumsLabel, tracksLabel } from "@/lib/plural";

type Choice =
  | { kind: "album"; onPick: (album: Album) => void }
  | { kind: "artist"; onPick: (artist: Artist) => void };

type LibraryFieldProps = Choice & {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  className?: string;
};

export function LibraryField({
  label,
  value,
  onChange,
  placeholder,
  required,
  className,
  ...choice
}: LibraryFieldProps) {
  const [open, setOpen] = useState(false);
  const title = choice.kind === "album" ? "Pick an album from the library" : "Pick an artist from the library";

  return (
    <div className={cn("block space-y-1.5 text-sm", className)}>
      {label && <span className="block font-medium">{label}</span>}
      <div className="flex gap-1.5">
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          required={required}
          aria-label={label ?? placeholder}
          className="mc-field min-w-0 flex-1"
        />
        <button
          type="button"
          title={title}
          aria-label={title}
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className={cn(
            "mc-field flex w-10 shrink-0 items-center justify-center px-0 text-muted-foreground hover:text-foreground",
            open && "text-foreground",
          )}
        >
          <Library className="h-4 w-4" />
        </button>
      </div>
      {open && (
        <LibraryList
          {...choice}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function LibraryList(props: Choice & { onClose: () => void }) {
  const { kind, onClose } = props;
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<(Album | Artist)[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const text = query.trim();
    const timer = window.setTimeout(
      () => {
        const load: Promise<(Album | Artist)[]> = text
          ? api.search(text).then((found) => (kind === "album" ? found.albums : found.artists))
          : kind === "album"
            ? api.albumsPage({ limit: 40, offset: 0, sort: "recent" }).then((page) => page.items)
            : api.artistsPage({ limit: 40, offset: 0 }).then((page) => page.items);
        load
          .then((loaded) => {
            if (!cancelled) {
              setItems(loaded);
              setError(null);
            }
          })
          .catch(() => {
            if (!cancelled) setError("Could not load the library");
          });
      },
      text ? 250 : 0,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [kind, query]);

  const pick = (item: Album | Artist) => {
    if (props.kind === "album") {
      props.onPick(item as Album);
    } else {
      props.onPick(item as Artist);
    }
    onClose();
  };

  return (
    <div className="space-y-1.5 rounded-lg border border-border bg-card p-2">
      <input
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
          if (event.key === "Enter") {
            event.preventDefault();
            if (items?.[0]) pick(items[0]);
          }
        }}
        placeholder={kind === "album" ? "Find an album" : "Find an artist"}
        className="mc-field h-9"
      />
      <div className="max-h-60 overflow-y-auto">
        {error && <p className="px-2 py-1.5 text-xs text-destructive">{error}</p>}
        {!error && items === null && (
          <p className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
          </p>
        )}
        {items?.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">Nothing found</p>}
        {items?.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => pick(item)}
            className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent/60"
          >
            <span className="block truncate font-medium">{"title" in item ? item.title : item.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {"title" in item
                ? [item.album_artist, item.year > 0 ? item.year : null, tracksLabel(item.track_count)]
                    .filter(Boolean)
                    .join(" · ")
                : [item.album_count > 0 ? albumsLabel(item.album_count) : null, tracksLabel(item.track_count)]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
