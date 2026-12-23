export type FilterKey = "in" | "artist" | "producer" | "album" | "genre" | "year" | "format" | "has";

export type SearchFilter = { key: FilterKey; value: string };

export type SearchState = { text: string; filters: SearchFilter[] };

export type FilterInfo = {
  key: FilterKey;
  label: string;
  title: string;
  hint: string;
  aliases: string[];
  multiple: boolean;
};

export const FILTERS: FilterInfo[] = [
  {
    key: "in",
    label: "Search in",
    title: "Where to search",
    hint: "in: tracks, artists or albums",
    aliases: ["in", "type"],
    multiple: true,
  },
  {
    key: "artist",
    label: "Artist",
    title: "Tracks by artist",
    hint: "artist: artist",
    aliases: ["artist", "from"],
    multiple: true,
  },
  {
    key: "producer",
    label: "Producer",
    title: "Produced by",
    hint: "producer: producer",
    aliases: ["producer", "prod"],
    multiple: true,
  },
  {
    key: "album",
    label: "Album",
    title: "From album",
    hint: "album: album",
    aliases: ["album"],
    multiple: true,
  },
  {
    key: "genre",
    label: "Genre",
    title: "In genre",
    hint: "genre: genre",
    aliases: ["genre"],
    multiple: true,
  },
  {
    key: "year",
    label: "Year",
    title: "Released in",
    hint: "year: 2024 or 2010-2019",
    aliases: ["year"],
    multiple: false,
  },
  {
    key: "format",
    label: "Format",
    title: "File format",
    hint: "format: flac, mp3, m4a",
    aliases: ["format"],
    multiple: true,
  },
  {
    key: "has",
    label: "Has",
    title: "Has something extra",
    hint: "has: liked, lyrics or cover",
    aliases: ["has"],
    multiple: true,
  },
];

export const FORMATS = [
  { value: "flac", label: "FLAC" },
  { value: "mp3", label: "MP3" },
  { value: "m4a", label: "M4A / AAC" },
  { value: "ogg", label: "OGG" },
  { value: "opus", label: "Opus" },
  { value: "wav", label: "WAV" },
];

export const HAS = [
  { value: "liked", label: "liked" },
  { value: "lyrics", label: "lyrics" },
  { value: "cover", label: "cover" },
];

export const KINDS = [
  { value: "tracks", label: "tracks" },
  { value: "artists", label: "artists" },
  { value: "albums", label: "albums" },
];

const KIND_ALIASES: Record<string, string> = {
  tracks: "tracks",
  track: "tracks",
  songs: "tracks",
  artists: "artists",
  artist: "artists",
  albums: "albums",
  album: "albums",
};

const HAS_ALIASES: Record<string, string> = {
  liked: "liked",
  like: "liked",
  favorite: "liked",
  lyrics: "lyrics",
  cover: "cover",
  art: "cover",
};

const KEYS = new Map<string, FilterKey>(
  FILTERS.flatMap((filter) => filter.aliases.map((alias) => [alias, filter.key] as const)),
);

export const EMPTY_SEARCH: SearchState = { text: "", filters: [] };

export function filterInfo(key: FilterKey): FilterInfo {
  return FILTERS.find((filter) => filter.key === key) ?? FILTERS[0];
}

export function keyFor(word: string): FilterKey | null {
  return KEYS.get(word.toLowerCase()) ?? null;
}

/** Puts a value the way the server and the chips expect it, or null when it makes no sense. */
export function normalizeValue(key: FilterKey, raw: string): string | null {
  const value = raw.trim().replace(/^"(.*)"$/, "$1").trim();
  if (!value) return null;
  if (key === "has") return HAS_ALIASES[value.toLowerCase()] ?? null;
  if (key === "in") return KIND_ALIASES[value.toLowerCase()] ?? null;
  if (key === "format") {
    const lower = value.toLowerCase();
    const known = FORMATS.find(
      (format) => format.value === lower || format.label.toLowerCase().split(" / ").includes(lower),
    );
    if (known) return known.value;
    return ["aac", "alac", "mp4", "vorbis", "mpeg", "aiff", "ape", "wv", "wavpack"].includes(lower) ? lower : null;
  }
  if (key === "year") {
    const match = value.match(/^(\d{4})?\s*(?:-|–|\.\.)?\s*(\d{4})?$/);
    if (!match || (!match[1] && !match[2])) return null;
    if (!/[-–.]/.test(value)) return match[1] ?? null;
    return `${match[1] ?? ""}-${match[2] ?? ""}`;
  }
  return value;
}

export function filterText(filter: SearchFilter): string {
  if (filter.key === "has") return HAS.find((item) => item.value === filter.value)?.label ?? filter.value;
  if (filter.key === "in") return KINDS.find((item) => item.value === filter.value)?.label ?? filter.value;
  if (filter.key === "format") return FORMATS.find((item) => item.value === filter.value)?.label ?? filter.value.toUpperCase();
  if (filter.key === "year") {
    const [from, to] = filter.value.split("-");
    if (filter.value.includes("-")) {
      if (from && to) return `${from}–${to}`;
      return from ? `from ${from}` : `until ${to}`;
    }
  }
  return filter.value;
}

export function addFilter(state: SearchState, filter: SearchFilter): SearchState {
  const info = filterInfo(filter.key);
  const others = info.multiple
    ? state.filters.filter(
        (item) => !(item.key === filter.key && item.value.toLowerCase() === filter.value.toLowerCase()),
      )
    : state.filters.filter((item) => item.key !== filter.key);
  return { ...state, filters: [...others, filter] };
}

/**
 * Pulls `key:value` and `key:"two words"` tokens out of typed text. A token
 * still being typed at the very end is left alone unless `complete` is set.
 */
export function extractFilters(state: SearchState, complete: boolean): SearchState {
  const pattern = /(^|\s)([\p{L}]+):(?:"([^"]*)"|(\S+))(?=\s|$)/gu;
  let next: SearchState = { ...state, text: state.text };
  let text = state.text;
  for (const match of state.text.matchAll(pattern)) {
    const key = keyFor(match[2]);
    if (!key) continue;
    const end = (match.index ?? 0) + match[0].length;
    if (!complete && end === state.text.length) continue;
    const value = normalizeValue(key, match[3] ?? match[4] ?? "");
    if (!value) continue;
    next = addFilter(next, { key, value });
    text = text.replace(match[0], match[1]);
  }
  return { ...next, text: text.replace(/\s{2,}/g, " ").replace(/^\s+/, "") };
}

/** The `key:partial` being typed at the end of the text, if any. */
export function draftFilter(text: string): { key: FilterKey; partial: string; start: number } | null {
  const match = text.match(/(?:^|\s)([\p{L}]+):("?[^"]*)$/u);
  if (!match) return null;
  const key = keyFor(match[1]);
  if (!key) return null;
  if (!match[2].startsWith('"') && /\s/.test(match[2])) return null;
  const start = text.length - match[0].trimStart().length;
  return { key, partial: match[2].replace(/^"/, ""), start };
}

export function isEmpty(state: SearchState) {
  return !state.text.trim() && state.filters.length === 0;
}

export function toParams(state: SearchState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.text.trim()) params.set("q", state.text.trim());
  for (const filter of state.filters) params.append(filter.key, filter.value);
  return params;
}

export function fromParams(params: URLSearchParams): SearchState {
  const filters: SearchFilter[] = [];
  for (const info of FILTERS) {
    for (const raw of params.getAll(info.key)) {
      const value = normalizeValue(info.key, raw);
      if (value) filters.push({ key: info.key, value });
    }
  }
  return { text: params.get("q") ?? "", filters };
}

export function searchKey(state: SearchState) {
  return toParams(extractFilters(state, true)).toString();
}

const HISTORY = "mymu-search-history";
const HISTORY_SIZE = 8;

export function readHistory(): SearchState[] {
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY) ?? "[]") as unknown;
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((item): item is string => typeof item === "string")
      .map((item) => fromParams(new URLSearchParams(item)))
      .filter((state) => !isEmpty(state));
  } catch {
    return [];
  }
}

export function remember(state: SearchState) {
  const clean = extractFilters(state, true);
  if (isEmpty(clean) || clean.text.trim().length === 1) return;
  const key = toParams(clean).toString();
  const saved = readHistory().map((item) => toParams(item).toString());
  const next = [key, ...saved.filter((item) => item !== key)].slice(0, HISTORY_SIZE);
  localStorage.setItem(HISTORY, JSON.stringify(next));
}

export function clearHistory() {
  localStorage.removeItem(HISTORY);
}
