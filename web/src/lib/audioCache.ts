import { storeOffline } from "@/lib/offlineAudio";

const MAX_TRACK_BYTES = 100 * 1024 * 1024;

type Entry = {
  controller: AbortController;
  objectUrl: string | null;
  blob: Blob | null;
};

const entries = new Map<string, Entry>();
const played = new Set<string>();

function saveData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
}

export function cachedAudioUrl(url: string): string | null {
  return entries.get(url)?.objectUrl ?? null;
}

export function markPlayed(url: string) {
  played.add(url);
  const blob = entries.get(url)?.blob;
  if (blob) {
    void storeOffline(url, blob);
  }
}

export function prefetchAudio(url: string, size?: number) {
  if (entries.has(url) || saveData() || (size !== undefined && size > MAX_TRACK_BYTES)) {
    return;
  }
  const entry: Entry = { controller: new AbortController(), objectUrl: null, blob: null };
  entries.set(url, entry);
  void (async () => {
    try {
      const response = await fetch(url, { credentials: "same-origin", signal: entry.controller.signal });
      const length = Number(response.headers.get("Content-Length") ?? "0");
      if (!response.ok || response.status !== 200 || length > MAX_TRACK_BYTES) {
        entry.controller.abort();
        entries.delete(url);
        return;
      }
      const blob = await response.blob();
      if (entries.get(url) === entry) {
        entry.blob = blob;
        entry.objectUrl = URL.createObjectURL(blob);
        if (played.has(url)) {
          void storeOffline(url, blob);
        }
      }
    } catch {
      if (entries.get(url) === entry) {
        entries.delete(url);
      }
    }
  })();
}

export function keepAudio(urls: Iterable<string>, playing: string | null) {
  const keep = new Set(urls);
  for (const url of played) {
    if (!keep.has(url)) {
      played.delete(url);
    }
  }
  for (const [url, entry] of entries) {
    if (keep.has(url) || (playing !== null && entry.objectUrl === playing)) {
      continue;
    }
    entry.controller.abort();
    if (entry.objectUrl) {
      URL.revokeObjectURL(entry.objectUrl);
    }
    entries.delete(url);
  }
}
