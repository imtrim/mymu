import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, X } from "lucide-react";

import { api } from "@/api";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FORMATS, HAS, KINDS, extractFilters, normalizeValue, type FilterKey, type SearchFilter, type SearchState } from "@/lib/search";
import { cn } from "@/lib/utils";

type Draft = {
  in: string[];
  artist: string[];
  producer: string[];
  album: string[];
  genre: string[];
  yearFrom: string;
  yearTo: string;
  format: string[];
  has: string[];
};

function toDraft(state: SearchState): Draft {
  const clean = extractFilters(state, true);
  const values = (key: FilterKey) => clean.filters.filter((filter) => filter.key === key).map((filter) => filter.value);
  const [yearFrom = "", yearTo = ""] = (values("year")[0] ?? "").split("-");
  const single = !(values("year")[0] ?? "").includes("-");
  return {
    in: values("in"),
    artist: values("artist"),
    producer: values("producer"),
    album: values("album"),
    genre: values("genre"),
    yearFrom,
    yearTo: single ? yearFrom : yearTo,
    format: values("format"),
    has: values("has"),
  };
}

function fromDraft(draft: Draft, text: string): SearchState {
  const filters: SearchFilter[] = [];
  for (const key of ["in", "artist", "producer", "album", "genre", "format", "has"] as const) {
    for (const value of draft[key]) filters.push({ key, value });
  }
  const from = draft.yearFrom.trim();
  const to = draft.yearTo.trim();
  const year = from && to && from === to ? from : from || to ? normalizeValue("year", `${from}-${to}`) : null;
  if (year) filters.push({ key: "year", value: year });
  return { text, filters };
}

function countOf(draft: Draft) {
  return (
    draft.in.length +
    draft.artist.length +
    draft.producer.length +
    draft.album.length +
    draft.genre.length +
    draft.format.length +
    draft.has.length +
    (draft.yearFrom.trim() || draft.yearTo.trim() ? 1 : 0)
  );
}

export function SearchFiltersDialog({
  open,
  state,
  onClose,
  onApply,
}: {
  open: boolean;
  state: SearchState;
  onClose: () => void;
  onApply: (state: SearchState) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(state));
  const text = extractFilters(state, true).text;

  useEffect(() => {
    if (open) setDraft(toDraft(state));
    // Only take the box's state when the dialog opens, not while editing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const count = countOf(draft);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const toggle = (key: "in" | "format" | "has", value: string) =>
    set(key, draft[key].includes(value) ? draft[key].filter((item) => item !== value) : [...draft[key], value]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Filters"
      size="md"
      footer={
        <>
          <button
            type="button"
            disabled={count === 0}
            onClick={() => setDraft(toDraft({ text: "", filters: [] }))}
            className="mr-auto h-10 rounded-full px-2 text-sm font-medium text-primary transition hover:underline disabled:text-muted-foreground disabled:no-underline"
          >
            Reset{count > 0 ? ` (${count})` : ""}
          </button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onApply(fromDraft(draft, text))}>Apply</Button>
        </>
      }
    >
      <div className="-mx-1 max-h-[calc(92dvh-11rem)] space-y-5 overflow-y-auto overscroll-contain px-1 sm:max-h-[60vh]">
        <Field title="Search in" hint="Which results to show; none selected means all">
          <Toggles
            options={KINDS.map((item) => ({ value: item.value, label: item.label[0].toUpperCase() + item.label.slice(1) }))}
            selected={draft.in}
            onToggle={(value) => toggle("in", value)}
          />
        </Field>
        <Field title="Artist" hint="Tracks by any of the selected artists">
          <ValuePicker kind="artist" values={draft.artist} onChange={(values) => set("artist", values)} placeholder="e.g. Ken Carson" />
        </Field>
        <Field title="Producer" hint="Tracks produced by any of the selected">
          <ValuePicker kind="producer" values={draft.producer} onChange={(values) => set("producer", values)} placeholder="e.g. F1lthy" />
        </Field>
        <Field title="Album" hint="Tracks from any of the selected albums">
          <ValuePicker kind="album" values={draft.album} onChange={(values) => set("album", values)} placeholder="Album title" />
        </Field>
        <Field title="Genre" hint="Tracks in any of the selected genres">
          <ValuePicker kind="genre" values={draft.genre} onChange={(values) => set("genre", values)} placeholder="e.g. Hip Hop" />
        </Field>
        <Field title="Year" hint="Album release year; you can leave one end open">
          <div className="flex items-center gap-2">
            <input
              inputMode="numeric"
              maxLength={4}
              value={draft.yearFrom}
              onChange={(event) => set("yearFrom", event.target.value.replace(/\D/g, ""))}
              placeholder="From"
              aria-label="Year from"
              className="mc-field w-full"
            />
            <span className="text-muted-foreground">—</span>
            <input
              inputMode="numeric"
              maxLength={4}
              value={draft.yearTo}
              onChange={(event) => set("yearTo", event.target.value.replace(/\D/g, ""))}
              placeholder="To"
              aria-label="Year to"
              className="mc-field w-full"
            />
          </div>
        </Field>
        <Field title="Format" hint="File format">
          <Toggles
            options={FORMATS.map((format) => ({ value: format.value, label: format.label }))}
            selected={draft.format}
            onToggle={(value) => toggle("format", value)}
          />
        </Field>
        <Field title="Has" hint="Only tracks that have this">
          <Toggles
            options={HAS.map((item) => ({ value: item.value, label: item.label[0].toUpperCase() + item.label.slice(1) }))}
            selected={draft.has}
            onToggle={(value) => toggle("has", value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

function Field({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function Toggles({
  options,
  selected,
  onToggle,
}: {
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const on = selected.includes(option.value);
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(option.value)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition active:scale-95",
              on
                ? "border-transparent bg-foreground text-background"
                : "border-border/70 bg-transparent text-foreground hover:bg-foreground/[0.06]",
            )}
          >
            {on && <Check className="h-3.5 w-3.5" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function ValuePicker({
  kind,
  values,
  onChange,
  placeholder,
}: {
  kind: "artist" | "album" | "genre" | "producer";
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(text.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [text]);

  const suggestions = useQuery({
    queryKey: ["search-suggest", "dialog", kind, kind === "genre" ? "" : debounced],
    enabled: focused,
    staleTime: 30_000,
    queryFn: async (): Promise<{ value: string; detail?: string; image?: string; round?: boolean }[]> => {
      if (kind === "genre") return (await api.genres()).map((genre) => ({ value: genre.name }));
      if (kind === "producer") return (await api.creditNames(debounced)).map((name) => ({ value: name }));
      if (kind === "album") {
        const albums = debounced
          ? (await api.search(debounced)).albums
          : (await api.albumsPage({ limit: 8, offset: 0, sort: "recent" })).items;
        return albums.map((album) => ({
          value: album.title,
          detail: album.album_artist,
          image: album.artwork_id ? api.artworkUrl(album.id, 96) : undefined,
        }));
      }
      const artists = debounced
        ? (await api.search(debounced)).artists
        : (await api.artistsPage({ limit: 8, offset: 0 })).items;
      return artists.map((artist) => ({
        value: artist.name,
        image: artist.artwork_id ? api.artistArtworkUrl(artist.id, artist.artwork_id, 96) : undefined,
        round: true,
      }));
    },
  });

  const lower = text.trim().toLowerCase();
  const options = (suggestions.data ?? [])
    .filter((option) => !values.some((value) => value.toLowerCase() === option.value.toLowerCase()))
    .filter((option) => kind !== "genre" || !lower || option.value.toLowerCase().includes(lower))
    .slice(0, 6);

  const add = (value: string) => {
    const clean = value.trim();
    if (clean && !values.some((item) => item.toLowerCase() === clean.toLowerCase())) onChange([...values, clean]);
    setText("");
  };

  return (
    <div className="space-y-1.5">
      <div className="mc-field flex h-auto min-h-10 flex-wrap items-center gap-1.5 py-1.5 focus-within:border-foreground focus-within:ring-2 focus-within:ring-foreground/15 md:h-auto">
        {values.map((value) => (
          <span key={value} className="inline-flex max-w-full items-center gap-1 rounded-lg bg-foreground/[0.09] py-0.5 pl-2 pr-1 text-[13px]">
            <span className="truncate font-medium">{value}</span>
            <button
              type="button"
              onClick={() => onChange(values.filter((item) => item !== value))}
              className="flex h-5 w-5 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
              aria-label={`Remove ${value}`}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 150)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add(options[0] && lower && options[0].value.toLowerCase().startsWith(lower) ? options[0].value : text);
            } else if (event.key === "Backspace" && !text && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          placeholder={values.length > 0 ? "" : placeholder}
          className="h-7 min-w-[8rem] flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
        />
      </div>
      {focused && options.length > 0 && (
        <div className="rounded-xl border border-border/60 bg-card p-1">
          {options.map((option) => (
            <button
              key={`${option.value}-${option.detail ?? ""}`}
              type="button"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => add(option.value)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-foreground/[0.06]"
            >
              {option.image && (
                <img
                  src={option.image}
                  alt=""
                  loading="lazy"
                  width={28}
                  height={28}
                  className={cn("h-7 w-7 shrink-0 bg-foreground/[0.07] object-cover", option.round ? "rounded-full" : "rounded-md")}
                />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{option.value}</span>
                {option.detail && <span className="block truncate text-xs text-muted-foreground">{option.detail}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
