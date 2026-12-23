import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { api, ApiError, type LyricsResponse, type Track } from "@/api";
import { Dialog } from "@/components/ui/dialog";
import { stripLrc } from "@/lib/lrc";
import { formatDuration } from "@/lib/format";

type TrackDetails = Track & {
  year: number;
  bitrate: number | null;
  sample_rate: number | null;
  lyrics: string | null;
  credits?: { role: string; artist_id: string; name: string }[];
};

const CREDIT_LABELS: Record<string, string> = {
  producer: "Producer",
  mixer: "Mixing",
  engineer: "Engineer",
  arranger: "Arrangement",
  remixer: "Remix",
};

function creditRows(credits: TrackDetails["credits"]): [string, string][] {
  const byRole = new Map<string, string[]>();
  for (const credit of credits ?? []) byRole.set(credit.role, [...(byRole.get(credit.role) ?? []), credit.name]);
  return Object.keys(CREDIT_LABELS)
    .filter((role) => byRole.has(role))
    .map((role) => [CREDIT_LABELS[role], (byRole.get(role) ?? []).join(", ")]);
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function TrackDetailsDialog({
  trackId,
  open,
  onClose,
}: {
  trackId: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const [track, setTrack] = useState<TrackDetails | null>(null);
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !trackId) {
      return;
    }
    setTrack(null);
    setLyrics(null);
    setError(null);
    api
      .track(trackId)
      .then((loaded) => setTrack(loaded as TrackDetails))
      .catch((caught) =>
        setError(caught instanceof ApiError ? caught.message : "Couldn't load track details"),
      );
    api
      .trackLyrics(trackId)
      .then(setLyrics)
      .catch(() => setLyrics(null));
  }, [open, trackId]);

  const rows = track
    ? [
        ["Artist", track.artist ?? "—"],
        ["Album", track.album ?? "—"],
        ["Year", track.year > 0 ? String(track.year) : "—"],
        ...creditRows(track.credits),
        ["Format", track.format ?? "—"],
        ["Bitrate", track.bitrate ? `${track.bitrate} kbps` : "—"],
        ["Sample rate", track.sample_rate ? `${track.sample_rate} Hz` : "—"],
        ["Duration", formatDuration(track.duration_ms)],
        ["Size", formatSize(track.size)],
        ["File", track.file_key],
        ["Library", track.library_id],
        ["Uploaded by", track.uploaded_by ?? "—"],
      ]
    : [];

  return (
    <Dialog open={open} onClose={onClose} title="Track details" size="lg">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!track && !error ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : (
        <dl className="divide-y divide-border text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="grid grid-cols-1 gap-1 py-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all font-mono text-xs">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {(lyrics?.lyrics || track?.lyrics) && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Lyrics{lyrics?.source === "lrclib" ? " · LRCLIB" : ""}
          </p>
          <p className="whitespace-pre-line text-sm">
            {stripLrc(lyrics?.lyrics ?? track?.lyrics ?? "")}
          </p>
        </div>
      )}
      {!lyrics?.lyrics && !track?.lyrics && (
        <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">
          No lyrics found.
        </p>
      )}
    </Dialog>
  );
}
