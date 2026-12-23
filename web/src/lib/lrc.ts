export type LyricLine = {
  /** Start of the line in seconds. */
  time: number;
  text: string;
};

const TIMESTAMP = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG = /^\[([a-z#]+):([^\]]*)\]\s*$/i;

function toSeconds(minutes: string, seconds: string, fraction?: string) {
  const ms = fraction ? Number(fraction.padEnd(3, "0")) : 0;
  return Number(minutes) * 60 + Number(seconds) + ms / 1000;
}

/**
 * Parses LRC text into sorted lines. Supports several timestamps per line
 * (`[00:12.00][01:30.00]Chorus`) and the `[offset:±ms]` tag.
 */
export function parseLrc(text: string): LyricLine[] {
  let offset = 0;
  const lines: LyricLine[] = [];

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const meta = META_TAG.exec(line);
    if (meta) {
      if (meta[1].toLowerCase() === "offset") {
        offset = Number(meta[2]) / 1000 || 0;
      }
      continue;
    }

    const stamps = [...line.matchAll(TIMESTAMP)];
    if (stamps.length === 0) {
      continue;
    }
    // Enhanced LRC word timings (<00:12.34>) are dropped: we sync by line.
    const content = line
      .replace(TIMESTAMP, "")
      .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "")
      .trim();
    for (const stamp of stamps) {
      lines.push({ time: toSeconds(stamp[1], stamp[2], stamp[3]), text: content });
    }
  }

  // LRC offset is positive when lyrics should appear earlier.
  return lines
    .map((line) => ({ ...line, time: Math.max(0, line.time - offset) }))
    .sort((a, b) => a.time - b.time);
}

/** Plain text for LRC lyrics; text without timestamps is returned as is. */
export function stripLrc(text: string) {
  if (!/\[\d{1,3}:\d{2}/.test(text)) {
    return text;
  }
  return parseLrc(text)
    .map((line) => line.text)
    .join("\n");
}

/** Index of the line playing at `time`, or -1 before the first line. */
export function activeLineIndex(lines: LyricLine[], time: number) {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].time <= time) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}
