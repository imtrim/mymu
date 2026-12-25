const CACHE = "mymu-offline-audio";
const INDEX_KEY = "mc-offline-index";
const LIMIT_KEY = "mc-offline-limit";
const OWNER_KEY = "mc-offline-owner";
const MB = 1024 * 1024;
const DEFAULT_LIMIT = 2048 * MB;

export const offlineLimits = [
  { value: 0, label: "Off" },
  { value: 512 * MB, label: "512 MB" },
  { value: 1024 * MB, label: "1 GB" },
  { value: 2048 * MB, label: "2 GB" },
  { value: 5120 * MB, label: "5 GB" },
  { value: 10240 * MB, label: "10 GB" },
];

type IndexEntry = { url: string; track: string; size: number; used: number };

const listeners = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();

function serialized<T>(task: () => Promise<T>): Promise<T> {
  const result = queue.then(task, task);
  queue = result.catch(() => undefined);
  return result;
}

export function offlineSupported(): boolean {
  return typeof caches !== "undefined" && window.isSecureContext;
}

function readIndex(): IndexEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(INDEX_KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as IndexEntry[]) : [];
  } catch {
    return [];
  }
}

function writeIndex(index: IndexEntry[]) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch {
    return;
  }
  for (const listener of listeners) {
    listener();
  }
}

function trackKey(url: string): string {
  const parsed = new URL(url, window.location.origin);
  return `${parsed.pathname}?${parsed.searchParams.get("quality") ?? "original"}`;
}

export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function offlineLimit(): number {
  try {
    const stored = Number(localStorage.getItem(LIMIT_KEY) ?? DEFAULT_LIMIT);
    return offlineLimits.some((option) => option.value === stored) ? stored : DEFAULT_LIMIT;
  } catch {
    return 0;
  }
}

export function offlineEnabled(): boolean {
  return offlineSupported() && offlineLimit() > 0;
}

export function offlineUsage(): { count: number; bytes: number } {
  const index = readIndex();
  return { count: index.length, bytes: index.reduce((total, entry) => total + entry.size, 0) };
}

export function isStoredOffline(url: string): boolean {
  return readIndex().some((entry) => entry.url === url);
}

async function evict(cache: Cache, index: IndexEntry[], budget: number): Promise<IndexEntry[]> {
  const sorted = [...index].sort((left, right) => left.used - right.used);
  let total = sorted.reduce((sum, entry) => sum + entry.size, 0);
  while (sorted.length > 0 && total > budget) {
    const oldest = sorted.shift();
    if (!oldest) {
      break;
    }
    await cache.delete(oldest.url);
    total -= oldest.size;
  }
  return sorted;
}

export function setOfflineLimit(limit: number): Promise<void> {
  try {
    localStorage.setItem(LIMIT_KEY, String(limit));
  } catch {
    return Promise.resolve();
  }
  if (limit === 0) {
    return clearOffline();
  }
  return serialized(async () => {
    if (!offlineSupported()) {
      return;
    }
    const cache = await caches.open(CACHE);
    writeIndex(await evict(cache, readIndex(), limit));
  });
}

export function findOffline(urls: string[]): Promise<{ url: string; blob: Blob } | null> {
  if (!offlineSupported() || !urls.some(isStoredOffline)) {
    return Promise.resolve(null);
  }
  return serialized(async () => {
    const cache = await caches.open(CACHE);
    for (const url of urls) {
      const index = readIndex();
      const entry = index.find((item) => item.url === url);
      if (!entry) {
        continue;
      }
      const response = await cache.match(url);
      if (!response) {
        writeIndex(index.filter((item) => item.url !== url));
        continue;
      }
      entry.used = Date.now();
      writeIndex(index);
      return { url, blob: await response.blob() };
    }
    return null;
  });
}

export function storeOffline(url: string, blob: Blob): Promise<void> {
  const limit = offlineLimit();
  if (!offlineSupported() || limit === 0 || blob.size === 0 || blob.size > limit) {
    return Promise.resolve();
  }
  return serialized(async () => {
    const cache = await caches.open(CACHE);
    let index = readIndex();
    const existing = index.find((entry) => entry.url === url);
    if (existing) {
      existing.used = Date.now();
      writeIndex(index);
      return;
    }
    const key = trackKey(url);
    for (const entry of index.filter((item) => item.track === key)) {
      await cache.delete(entry.url);
    }
    index = await evict(
      cache,
      index.filter((entry) => entry.track !== key),
      limit - blob.size,
    );
    try {
      await cache.put(
        url,
        new Response(blob, {
          headers: { "Content-Type": blob.type || "application/octet-stream", "Content-Length": String(blob.size) },
        }),
      );
    } catch {
      writeIndex(index);
      return;
    }
    index.push({ url, track: key, size: blob.size, used: Date.now() });
    writeIndex(index);
  });
}

export function clearOffline(): Promise<void> {
  return serialized(async () => {
    if (offlineSupported()) {
      await caches.delete(CACHE);
    }
    writeIndex([]);
  });
}

export function claimOffline(userId: string) {
  let owner: string | null;
  try {
    owner = localStorage.getItem(OWNER_KEY);
    localStorage.setItem(OWNER_KEY, userId);
  } catch {
    return;
  }
  if (owner !== null && owner !== userId) {
    void clearOffline();
  }
}

export function releaseOffline(): Promise<void> {
  try {
    localStorage.removeItem(OWNER_KEY);
  } catch {
    return clearOffline();
  }
  return clearOffline();
}
