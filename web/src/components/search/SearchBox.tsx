import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type Ref } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  Disc3,
  Check,
  ChevronLeft,
  FileAudio,
  Heart,
  History,
  ImageIcon,
  LayoutGrid,
  Loader2,
  MicVocal,
  Music2,
  Search,
  SlidersHorizontal,
  SlidersVertical,
  Sparkles,
  Tags,
  Trash2,
  UserRound,
  X,
} from "lucide-react";

import { api } from "@/api";
import { SearchFiltersDialog } from "@/components/search/SearchFiltersDialog";
import {
  FILTERS,
  FORMATS,
  HAS,
  KINDS,
  addFilter,
  clearHistory,
  draftFilter,
  extractFilters,
  filterInfo,
  filterText,
  isEmpty,
  normalizeValue,
  readHistory,
  remember,
  type FilterKey,
  type SearchFilter,
  type SearchState,
} from "@/lib/search";
import { cn } from "@/lib/utils";

export const FILTER_ICONS: Record<FilterKey, ComponentType<{ className?: string }>> = {
  in: LayoutGrid,
  artist: UserRound,
  producer: SlidersVertical,
  album: Disc3,
  genre: Tags,
  year: CalendarDays,
  format: FileAudio,
  has: Sparkles,
};

/** Icons for the fixed values, where the filter's own icon says too little. */
const VALUE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  "in:tracks": Music2,
  "in:artists": UserRound,
  "in:albums": Disc3,
  "has:liked": Heart,
  "has:lyrics": MicVocal,
  "has:cover": ImageIcon,
};

/** Filters of one kind, in the order their kind first appears. */
export function groupFilters(filters: SearchFilter[]) {
  const groups = new Map<FilterKey, SearchFilter[]>();
  for (const filter of filters) groups.set(filter.key, [...(groups.get(filter.key) ?? []), filter]);
  return [...groups.entries()].map(([key, values]) => ({ key, values }));
}

const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

type Item = {
  id: string;
  checked?: boolean;
  icon?: ComponentType<{ className?: string }>;
  image?: { src: string; round?: boolean };
  title: string;
  detail?: string;
  hint?: { key: string; rest: string };
  history?: SearchState;
  run: () => void;
};

type SearchBoxProps = {
  state: SearchState;
  onChange: (state: SearchState, complete?: boolean) => void;
  placeholder?: string;
  className?: string;
  fieldClassName?: string;
  inputRef?: Ref<HTMLInputElement>;
  shortcut?: string;
};

export function SearchBox({
  state,
  onChange,
  placeholder = "Search",
  className,
  fieldClassName,
  inputRef,
  shortcut,
}: SearchBoxProps) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [navigated, setNavigated] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [history, setHistory] = useState(readHistory);
  // A filter with several values is picked in its own mode: the box keeps
  // the search text, and what is typed only narrows the list of values.
  const [picking, setPicking] = useState<FilterKey | null>(null);
  const [pickText, setPickText] = useState("");
  const draft = picking
    ? { key: picking, partial: pickText, start: state.text.length }
    : draftFilter(state.text);
  const partial = draft?.partial.trim() ?? "";
  const [debounced, setDebounced] = useState(partial);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(partial), 200);
    return () => window.clearTimeout(timer);
  }, [partial]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) {
        setOpen(false);
        setPicking(null);
        setPickText("");
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, []);

  const wantsLibrary =
    open && (draft?.key === "artist" || draft?.key === "album" || draft?.key === "producer");
  const library = useQuery({
    queryKey: ["search-suggest", draft?.key, debounced],
    enabled: wantsLibrary,
    staleTime: 30_000,
    queryFn: async () => {
      if (draft?.key === "producer") {
        const names = await api.creditNames(debounced);
        return names.map((name) => ({
          value: name,
          detail: undefined as string | undefined,
          image: undefined as Item["image"],
        }));
      }
      if (draft?.key === "album") {
        const albums = debounced
          ? (await api.search(debounced)).albums
          : (await api.albumsPage({ limit: 8, offset: 0, sort: "recent" })).items;
        return albums.map((album) => ({
          value: album.title,
          detail: album.album_artist as string | undefined,
          image: album.artwork_id ? { src: api.artworkUrl(album.id, 96) } : undefined,
        }));
      }
      const artists = debounced
        ? (await api.search(debounced)).artists
        : (await api.artistsPage({ limit: 8, offset: 0 })).items;
      return artists.map((artist) => ({
        value: artist.name,
        detail: undefined as string | undefined,
        image: artist.artwork_id
          ? { src: api.artistArtworkUrl(artist.id, artist.artwork_id, 96), round: true }
          : undefined,
      }));
    },
  });
  const genres = useQuery({
    queryKey: ["search-suggest", "genres"],
    queryFn: () => api.genres(),
    enabled: open && draft?.key === "genre",
    staleTime: 60_000,
  });

  const focus = () => window.requestAnimationFrame(() => input.current?.focus());

  const pickValue = (key: FilterKey, value: string) => {
    const base = draft ? state.text.slice(0, draft.start).trimEnd() : state.text;
    onChange(addFilter({ ...state, text: base ? `${base} ` : "" }, { key, value }));
    setActive(0);
    focus();
  };

  const withoutTyped = (text: string) => {
    const typed = draftFilter(text);
    return typed ? text.slice(0, typed.start) : text;
  };

  const startPicking = (key: FilterKey, typed = "") => {
    setPicking(key);
    setPickText(typed);
    setActive(0);
    setNavigated(false);
  };

  const toggleValue = (key: FilterKey, value: string) => {
    const on = state.filters.some((filter) => filter.key === key && same(filter.value, value));
    const text = picking ? state.text : withoutTyped(state.text);
    if (!picking) startPicking(key, draft?.partial ?? "");
    onChange(
      on
        ? { text, filters: state.filters.filter((filter) => !(filter.key === key && same(filter.value, value))) }
        : { text, filters: [...state.filters, { key, value }] },
    );
    focus();
  };

  const finishDraft = () => {
    if (picking) {
      setPicking(null);
      setPickText("");
      setActive(0);
      setNavigated(false);
      onChange(state, true);
      focus();
      return;
    }
    const base = draft ? state.text.slice(0, draft.start).trimEnd() : state.text;
    onChange({ ...state, text: base ? `${base} ` : "" }, true);
    setActive(0);
    setNavigated(false);
    focus();
  };

  const startFilter = (key: FilterKey) => {
    if (filterInfo(key).multiple) {
      const text = withoutTyped(state.text);
      if (text !== state.text) onChange({ ...state, text });
      startPicking(key);
      focus();
      return;
    }
    const word = key;
    const base = draft ? state.text.slice(0, draft.start).trimEnd() : state.text.trimEnd();
    onChange({ ...state, text: `${base ? `${base} ` : ""}${word}:` });
    setActive(0);
    focus();
  };

  const submit = () => {
    onChange(state, true);
    remember(state);
    setHistory(readHistory());
    setOpen(false);
    input.current?.blur();
  };

  const items = useMemo<Item[]>(() => {
    if (draft) {
      const key = draft.key;
      const lower = partial.toLowerCase();
      const values: { value: string; detail?: string; image?: Item["image"] }[] = (() => {
        if (key === "artist" || key === "album" || key === "producer") return library.data ?? [];
        if (key === "genre")
          return (genres.data ?? [])
            .filter((genre) => genre.name.toLowerCase().includes(lower))
            .slice(0, 12)
            .map((genre) => ({ value: genre.name, detail: undefined as string | undefined }));
        if (key === "format")
          return FORMATS.filter(
            (format) => !lower || format.value.includes(lower) || format.label.toLowerCase().includes(lower),
          ).map((format) => ({ value: format.value, detail: format.label }));
        if (key === "in")
          return KINDS.filter((item) => !lower || item.label.includes(lower) || item.value.includes(lower)).map(
            (item) => ({ value: item.value, detail: undefined as string | undefined }),
          );
        if (key === "has")
          return HAS.filter((item) => !lower || item.label.includes(lower) || item.value.includes(lower)).map(
            (item) => ({ value: item.value, detail: undefined as string | undefined }),
          );
        const year = normalizeValue("year", partial);
        return year ? [{ value: year, detail: undefined as string | undefined }] : [];
      })();
      const multiple = filterInfo(key).multiple;
      const chosen = multiple ? state.filters.filter((filter) => filter.key === key) : [];
      const missing = chosen
        .filter((filter) => !values.some((value) => same(value.value, filter.value)))
        .filter((filter) => !lower || filter.value.toLowerCase().includes(lower))
        .map((filter) => ({ value: filter.value }) as (typeof values)[number]);
      return [...missing, ...values].map((value, index) => ({
        id: `${key}-${value.value}-${index}`,
        icon: VALUE_ICONS[`${key}:${value.value}`] ?? FILTER_ICONS[key],
        checked: multiple ? chosen.some((filter) => same(filter.value, value.value)) : undefined,
        title: filterText({ key, value: value.value }),
        detail: key === "format" ? undefined : value.detail,
        image: value.image,
        run: () => (multiple ? toggleValue(key, value.value) : pickValue(key, value.value)),
      }));
    }
    const filters: Item[] = FILTERS.map((filter) => {
      const [hintKey, ...rest] = filter.hint.split(" ");
      return {
        id: `filter-${filter.key}`,
        icon: FILTER_ICONS[filter.key],
        title: filter.title,
        hint: { key: hintKey, rest: rest.join(" ") },
        run: () => startFilter(filter.key),
      };
    });
    filters.push({
      id: "more",
      icon: SlidersHorizontal,
      title: "More filters",
      detail: "several artists, years, formats at once",
      run: () => {
        setOpen(false);
        setDialog(true);
      },
    });
    const past: Item[] = history.map((saved, index) => ({
      id: `history-${index}`,
      icon: History,
      title: saved.text,
      history: saved,
      run: () => {
        onChange(saved, true);
        remember(saved);
        setHistory(readHistory());
        setOpen(false);
        input.current?.blur();
      },
    }));
    return [...filters, ...past];
  }, [draft?.key, partial, library.data, genres.data, history, state]);

  useEffect(() => {
    setActive((current) => Math.min(current, Math.max(items.length - 1, 0)));
  }, [items.length]);

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  /** Opens a chip's values again: the checklist, or the year as text. */
  const editGroup = (key: FilterKey) => {
    setOpen(true);
    if (filterInfo(key).multiple) {
      startPicking(key);
    } else {
      const current = state.filters.find((filter) => filter.key === key);
      setPicking(null);
      setPickText("");
      onChange({
        text: `${withoutTyped(state.text)}${key}:${current?.value ?? ""}`,
        filters: state.filters.filter((filter) => filter.key !== key),
      });
    }
    focus();
  };

  const removeGroup = (key: FilterKey) => {
    onChange({ ...state, filters: state.filters.filter((item) => item.key !== key) });
    focus();
  };

  const removeFilter = (filter: SearchFilter) => {
    onChange({ ...state, filters: state.filters.filter((item) => item !== filter) });
    focus();
  };

  const loading =
    draft && (draft.key === "artist" || draft.key === "album" || draft.key === "producer") && library.isFetching && !library.data;
  const filterCount = items.length - history.length;

  return (
    <div ref={box} className={cn("relative", className)}>
      <div
        onClick={() => input.current?.focus()}
        className={cn(
          "flex min-h-10 w-full cursor-text flex-wrap items-center gap-1.5 rounded-full border border-transparent bg-foreground/[0.06] py-1.5 pl-10 pr-3 text-sm transition focus-within:border-foreground/20 focus-within:bg-background focus-within:ring-4 focus-within:ring-foreground/5",
          state.filters.length > 0 && "rounded-2xl",
          fieldClassName,
        )}
      >
        <Search className="pointer-events-none absolute left-3.5 top-[1.2rem] h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        {groupFilters(state.filters).map((group) => (
          <FilterChip
            key={group.key}
            filterKey={group.key}
            values={group.values}
            onRemove={() => removeGroup(group.key)}
            onEdit={() => editGroup(group.key)}
          />
        ))}
        <input
          ref={(element) => {
            input.current = element;
            if (typeof inputRef === "function") inputRef(element);
            else if (inputRef) (inputRef as { current: HTMLInputElement | null }).current = element;
          }}
          type="search"
          value={picking ? pickText : state.text}
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            picking ? `${filterInfo(picking).label}: find…` : state.filters.length > 0 ? "" : placeholder
          }
          aria-label="Search"
          aria-expanded={open}
          aria-autocomplete="list"
          onFocus={() => {
            setHistory(readHistory());
            setOpen(true);
          }}
          onChange={(event) => {
            const switched = picking ? draftFilter(event.target.value) : null;
            if (switched && switched.start === 0) {
              // `in:` typed while picking artists switches to that filter.
              if (filterInfo(switched.key).multiple) {
                startPicking(switched.key, switched.partial);
              } else {
                setPicking(null);
                setPickText("");
                onChange({ ...state, text: `${state.text}${event.target.value}` });
              }
            } else if (picking) {
              setPickText(event.target.value);
            } else {
              const next = extractFilters({ ...state, text: event.target.value }, false);
              const typed = draftFilter(next.text);
              if (typed && filterInfo(typed.key).multiple) {
                onChange({ ...next, text: next.text.slice(0, typed.start) });
                startPicking(typed.key, typed.partial);
              } else {
                onChange(next);
              }
            }
            setActive(0);
            setNavigated(false);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && items.length > 0) {
              event.preventDefault();
              setOpen(true);
              setNavigated(true);
              setActive((current) => (navigated || draft ? (current + 1) % items.length : 0));
            } else if (event.key === "ArrowUp" && items.length > 0) {
              event.preventDefault();
              setNavigated(true);
              setActive((current) => (current - 1 + items.length) % items.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              const item = items[active];
              if (picking && !navigated && !pickText.trim()) {
                finishDraft();
              } else if (open && item && (draft || navigated)) {
                setNavigated(false);
                item.run();
              } else if (picking) {
                const value = normalizeValue(picking, pickText);
                if (value) {
                  toggleValue(picking, value);
                  setPickText("");
                } else {
                  finishDraft();
                }
              } else {
                submit();
              }
            } else if (event.key === "Tab" && open && draft && items[active]) {
              event.preventDefault();
              items[active].run();
            } else if (event.key === "Escape") {
              if (draft) finishDraft();
              setOpen(false);
            } else if (event.key === "Backspace" && picking && !pickText) {
              event.preventDefault();
              finishDraft();
            } else if (
              event.key === "Backspace" &&
              event.currentTarget.selectionStart === 0 &&
              event.currentTarget.selectionEnd === 0 &&
              state.filters.length > 0
            ) {
              event.preventDefault();
              removeFilter(state.filters[state.filters.length - 1]);
            }
          }}
          className="h-7 min-w-[6rem] flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
        />
        {!isEmpty(state) ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setPicking(null);
              setPickText("");
              onChange({ text: "", filters: [] }, true);
              focus();
            }}
            className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition hover:bg-foreground/10 hover:text-foreground"
            aria-label="Clear search"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          shortcut && (
            <kbd className="pointer-events-none hidden rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">
              {shortcut}
            </kbd>
          )
        )}
      </div>

      {open && (
        <div
          ref={list}
          role="listbox"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[min(70dvh,30rem)] overflow-y-auto overscroll-contain rounded-2xl border border-border/60 bg-popover/95 p-1.5 text-sm shadow-2xl backdrop-blur-2xl animate-scale-in"
        >
          {draft ? (
            <>
              {picking && (
                <button
                  type="button"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={finishDraft}
                  className="flex items-center gap-1 px-3 pt-1.5 text-xs text-muted-foreground transition hover:text-foreground"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> All filters
                </button>
              )}
              <SectionTitle>
                {filterInfo(draft.key).label}
                {draft.key === "year" && <span className="ml-1 normal-case tracking-normal">· 2024, 2010-2019, 2015-</span>}
              </SectionTitle>
              {loading && (
                <p className="flex items-center gap-2 px-3 py-2.5 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Searching your library…
                </p>
              )}
              {!loading && items.length === 0 && (
                <p className="px-3 py-2.5 text-muted-foreground">
                  {draft.key === "year" ? "Enter a year or a range" : "Nothing found"}
                </p>
              )}
              {items.map((item, index) => (
                <Row key={item.id} item={item} index={index} active={index === active} onHover={setActive} />
              ))}
              {filterInfo(draft.key).multiple && items.length > 0 && (
                <div className="sticky -bottom-1.5 -mx-1.5 -mb-1.5 mt-1 flex items-center justify-between gap-2 border-t border-border/60 bg-popover/95 px-3 py-2 backdrop-blur-2xl">
                  <span className="text-xs text-muted-foreground">
                    {(() => {
                      const count = state.filters.filter((filter) => filter.key === draft.key).length;
                      return count > 0 ? `Selected: ${count}` : "You can pick several";
                    })()}
                  </span>
                  <button
                    type="button"
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={finishDraft}
                    className="h-8 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition active:scale-95"
                  >
                    Done
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <SectionTitle>Filters</SectionTitle>
              {items.slice(0, filterCount).map((item, index) => (
                <Row
                  key={item.id}
                  item={item}
                  index={index}
                  active={navigated && index === active}
                  onHover={setActive}
                />
              ))}
              {history.length > 0 && (
                <>
                  <div className="mx-2 my-1.5 border-t border-border/60" />
                  <div className="flex items-center justify-between pr-1">
                    <SectionTitle>History</SectionTitle>
                    <button
                      type="button"
                      onClick={() => {
                        clearHistory();
                        setHistory([]);
                        focus();
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition hover:bg-foreground/10 hover:text-foreground"
                      aria-label="Clear search history"
                      title="Clear history"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {items.slice(filterCount).map((item, offset) => (
                    <Row
                      key={item.id}
                      item={item}
                      index={filterCount + offset}
                      active={navigated && filterCount + offset === active}
                      onHover={setActive}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}

      <SearchFiltersDialog
        open={dialog}
        state={state}
        onClose={() => setDialog(false)}
        onApply={(next) => {
          setDialog(false);
          onChange(next, true);
          remember(next);
          setHistory(readHistory());
        }}
      />
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
      {children}
    </p>
  );
}

function Row({
  item,
  index,
  active,
  onHover,
}: {
  item: Item;
  index: number;
  active: boolean;
  onHover: (index: number) => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      role="option"
      aria-selected={item.checked ?? active}
      data-index={index}
      onPointerDown={(event) => event.preventDefault()}
      onClick={item.run}
      onPointerMove={() => onHover(index)}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors",
        active ? "bg-foreground/[0.08]" : "hover:bg-foreground/[0.05]",
      )}
    >
      {item.checked !== undefined && (
        <span
          aria-hidden="true"
          className={cn(
            "flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors",
            item.checked ? "border-transparent bg-foreground text-background" : "border-foreground/30",
          )}
        >
          {item.checked && <Check className="h-3 w-3" strokeWidth={3} />}
        </span>
      )}
      {item.image ? (
        <Thumb image={item.image} fallback={Icon} />
      ) : (
        Icon && <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1">
        {item.history ? (
          <span className="flex flex-wrap items-center gap-1">
            {groupFilters(item.history.filters).map((group) => (
              <FilterChip key={group.key} filterKey={group.key} values={group.values} small />
            ))}
            {item.history.text && <span className="truncate">{item.history.text}</span>}
          </span>
        ) : (
          <>
            <span className="block truncate font-medium">{item.title}</span>
            {item.hint && (
              <span className="block truncate text-xs text-muted-foreground">
                <span className="font-semibold text-foreground/80">{item.hint.key}</span> {item.hint.rest}
              </span>
            )}
            {item.detail && <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>}
          </>
        )}
      </span>
    </button>
  );
}

/** A small cover or photo; the icon stays in its place until it loads. */
function Thumb({
  image,
  fallback: Fallback,
}: {
  image: NonNullable<Item["image"]>;
  fallback?: ComponentType<{ className?: string }>;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span
      className={cn(
        "relative -my-0.5 flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden bg-foreground/[0.07] text-muted-foreground",
        image.round ? "rounded-full" : "rounded-md",
      )}
    >
      {Fallback && !loaded && <Fallback className="h-4 w-4" />}
      {!failed && (
        <img
          src={image.src}
          alt=""
          loading="lazy"
          decoding="async"
          width={32}
          height={32}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cn("absolute inset-0 h-full w-full object-cover transition-opacity", loaded ? "opacity-100" : "opacity-0")}
        />
      )}
    </span>
  );
}

export function FilterChip({
  filterKey,
  values,
  onRemove,
  onEdit,
  small,
}: {
  filterKey: FilterKey;
  values: SearchFilter[];
  onRemove?: () => void;
  onEdit?: () => void;
  small?: boolean;
}) {
  const Icon = FILTER_ICONS[filterKey];
  const label = filterInfo(filterKey).label;
  const text = values.map((filter) => filterText(filter)).join(", ");
  return (
    <span
      title={`${label}: ${text}`}
      className={cn(
        "inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg bg-foreground/[0.09] text-foreground",
        small ? "px-1.5 py-0.5 text-xs" : "py-0.5 pl-2 pr-1 text-[13px]",
      )}
    >
      {onEdit ? (
        <button
          type="button"
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onEdit();
          }}
          className="flex min-w-0 items-center gap-1 rounded-md text-left hover:opacity-80"
          aria-label={`Edit ${label} filter`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 text-muted-foreground">{label}:</span>
          <span className="truncate font-medium">{text}</span>
        </button>
      ) : (
        <>
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 text-muted-foreground">{label}:</span>
          <span className="truncate font-medium">{text}</span>
        </>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-foreground/10 hover:text-foreground"
          aria-label={`Remove ${label} filter`}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}
