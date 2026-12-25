import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  Heart,
  ListMusic,
  Maximize2,
  MicVocal,
  Pause,
  Pencil,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";

import { api, type Track } from "@/api";
import { useAuth } from "@/auth";
import { AlbumEditDialog } from "@/components/AlbumEditDialog";
import { TrackEditDialog } from "@/components/TrackEditDialog";
import { Artwork } from "@/components/Artwork";
import { FullscreenPlayer } from "@/components/FullscreenPlayer";
import { Equalizer, QueueRow, formatTime } from "@/components/player-parts";
import { Button } from "@/components/ui/button";
import { SortableList } from "@/components/ui/sortable";
import { Dialog } from "@/components/ui/dialog";
import { canLibrary, P } from "@/permissions";
import { usePlayer } from "@/player";
import { qualityLabel, qualityOptions, usePlayerUi } from "@/playerUi";
import { invalidateLibraryData, useStarred, useToggleStar } from "@/queries";
import { useToast } from "@/toast";
import { cachedAudioUrl, keepAudio, markPlayed, prefetchAudio } from "@/lib/audioCache";
import { findOffline, isStoredOffline, offlineEnabled } from "@/lib/offlineAudio";
import { canSetVolume } from "@/lib/device";
import { cn } from "@/lib/utils";
import { tracksLabel } from "@/lib/plural";

const readyRenditions = new Set<string>();

function neighborTracks(queue: Track[], index: number, repeat: string): Track[] {
  if (queue.length < 2) {
    return [];
  }
  const previous = index > 0 ? queue[index - 1] : repeat === "all" ? queue[queue.length - 1] : undefined;
  const next = index + 1 < queue.length ? queue[index + 1] : repeat !== "off" ? queue[0] : undefined;
  return [next, previous].filter((item, position, list): item is Track =>
    Boolean(item) && list.findIndex((other) => other?.id === item?.id) === position,
  );
}

function streamUrls(item: Track, quality: string): string[] {
  const original = api.streamUrl(item.id, undefined, item.file_etag);
  return quality === "original" ? [original] : [original, api.streamUrl(item.id, quality, item.file_etag)];
}

function syncMediaPosition(audio: HTMLAudioElement) {
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) {
    return;
  }
  const duration = audio.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    return;
  }
  try {
    navigator.mediaSession.setPositionState({
      duration,
      position: Math.min(audio.currentTime, duration),
      playbackRate: audio.playbackRate || 1,
    });
  } catch {
    return;
  }
}

export function Player() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const lastVolume = useRef(0.8);
  const failures = useRef(0);
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const volume = usePlayer((state) => state.volume);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const setCurrentTime = usePlayer((state) => state.setCurrentTime);
  const setDuration = usePlayer((state) => state.setDuration);
  const setVolume = usePlayer((state) => state.setVolume);
  const toggle = usePlayer((state) => state.toggle);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const playAt = usePlayer((state) => state.playAt);
  const removeAt = usePlayer((state) => state.removeAt);
  const moveInQueue = usePlayer((state) => state.moveInQueue);
  const clearQueue = usePlayer((state) => state.clearQueue);
  const toggleShuffle = usePlayer((state) => state.toggleShuffle);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const track = queue[index] ?? null;

  const { user } = useAuth();
  const { toast } = useToast();
  const starred = useStarred().tracks;
  const toggleStarred = useToggleStar();
  const expanded = usePlayerUi((state) => state.expanded);
  const setExpanded = usePlayerUi((state) => state.expand);
  const collapse = usePlayerUi((state) => state.collapse);
  const [queueOpen, setQueueOpen] = useState(false);
  const [editingAlbumId, setEditingAlbumId] = useState<string | null>(null);
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const quality = usePlayerUi((state) => state.quality);
  const setQuality = usePlayerUi((state) => state.setQuality);
  const served = usePlayerUi((state) => state.served);
  const setServed = usePlayerUi((state) => state.setServed);
  const neighbors = neighborTracks(queue, index, repeat);
  const neighborKey = neighbors.map((item) => `${item.id}:${item.file_etag ?? ""}`).join(",");
  const previousTrackId = useRef<string | null>(null);

  const canEditTrack = Boolean(
    track &&
      (canLibrary(user, track.library_id, P.LIBRARY_EDIT_TAGS) ||
        (canLibrary(user, track.library_id, P.LIBRARY_UPLOAD) &&
          track.uploaded_by === user?.id)),
  );
  const canEditAlbum = canEditTrack && Boolean(track?.album_id);
  const isStarred = track ? starred.has(track.id) : false;
  const volumeStyle = {
    "--range-progress": `${Math.round(volume * 100)}%`,
  } as CSSProperties;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (!track) {
      audio.removeAttribute("src");
      audio.load();
      setServed(null);
      return;
    }
    const trackId = track.id;
    const version = track.file_etag;
    const trackChanged = previousTrackId.current !== trackId;
    previousTrackId.current = trackId;
    const position = trackChanged ? 0 : audio.currentTime;
    const wasPlaying = usePlayer.getState().playing;
    const onLoaded = () => {
      if (position > 0 && Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = Math.min(position, Math.max(0, audio.duration - 0.5));
      }
    };

    let cancelled = false;
    let offlineUrl: string | null = null;

    const assign = (source: string) => {
      audio.src = source;
      audio.load();
      audio.addEventListener("loadedmetadata", onLoaded, { once: true });
      if (wasPlaying) {
        void audio.play().catch((caught: unknown) => {
          if (caught instanceof DOMException && caught.name === "AbortError") {
            return;
          }
          setPlaying(false);
        });
      }
    };

    const start = (ready: boolean) => {
      setServed(quality === "original" ? null : { trackId, quality, ready });
      const original = api.streamUrl(trackId, undefined, version);
      const url = ready ? api.streamUrl(trackId, quality, version) : original;
      if (quality === "original" || ready) {
        markPlayed(url);
      }
      const memory = cachedAudioUrl(url);
      if (memory) {
        assign(memory);
        return;
      }
      const candidates = quality === "original" ? [original] : [api.streamUrl(trackId, quality, version), original];
      if (!candidates.some(isStoredOffline)) {
        assign(url);
        return;
      }
      void findOffline(candidates).then(
        (found) => {
          if (cancelled) {
            return;
          }
          if (!found) {
            assign(url);
            return;
          }
          offlineUrl = URL.createObjectURL(found.blob);
          if (quality !== "original") {
            setServed({ trackId, quality, ready: found.url !== original });
          }
          assign(offlineUrl);
        },
        () => {
          if (!cancelled) {
            assign(url);
          }
        },
      );
    };

    if (quality === "original") {
      start(false);
    } else {
      const ready = readyRenditions.has(`${trackId}:${quality}`);
      start(ready);
      if (!ready) {
        void api
          .requestRendition(trackId, quality)
          .then((result) => {
            if (result.ready) {
              readyRenditions.add(`${trackId}:${quality}`);
            }
          })
          .catch(() => undefined);
      }
    }

    return () => {
      cancelled = true;
      audio.removeEventListener("loadedmetadata", onLoaded);
      const revoked = offlineUrl;
      if (revoked) {
        window.setTimeout(() => URL.revokeObjectURL(revoked), 1000);
      }
    };
  }, [track?.id, quality, setPlaying, setServed]);

  useEffect(() => {
    const items = track ? neighbors : [];
    const keep = [track, ...items].flatMap((item) => (item ? streamUrls(item, quality) : []));
    keepAudio(keep, audioRef.current?.getAttribute("src") ?? null);
    const current =
      track && (quality === "original" || readyRenditions.has(`${track.id}:${quality}`))
        ? api.streamUrl(track.id, quality === "original" ? undefined : quality, track.file_etag)
        : null;
    const saveCurrent = current !== null && offlineEnabled() && !isStoredOffline(current);
    if (items.length === 0 && !saveCurrent) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (saveCurrent && current && track) {
        prefetchAudio(current, quality === "original" ? track.size : undefined);
      }
      for (const item of items) {
        if (streamUrls(item, quality).some(isStoredOffline)) {
          continue;
        }
        if (quality === "original") {
          prefetchAudio(api.streamUrl(item.id, undefined, item.file_etag), item.size);
          continue;
        }
        const key = `${item.id}:${quality}`;
        if (readyRenditions.has(key)) {
          prefetchAudio(api.streamUrl(item.id, quality, item.file_etag));
          continue;
        }
        void api
          .requestRendition(item.id, quality)
          .then((result) => {
            if (result.ready) {
              readyRenditions.add(key);
              prefetchAudio(api.streamUrl(item.id, quality, item.file_etag));
            }
          })
          .catch(() => undefined);
      }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [track?.id, track?.file_etag, neighborKey, quality]);

  const seekRequest = usePlayer((state) => state.seekRequest);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !seekRequest) {
      return;
    }
    audio.currentTime = seekRequest.time;
    setCurrentTime(seekRequest.time);
    if (usePlayer.getState().playing && audio.paused) {
      void audio.play().catch(() => setPlaying(false));
    }
  }, [seekRequest, setCurrentTime, setPlaying]);

  useEffect(() => {
    const trackId = track?.id;
    if (!trackId) {
      return;
    }
    let scrobbled = false;
    return usePlayer.subscribe((state) => {
      if (scrobbled || state.duration <= 0 || state.queue[state.index]?.id !== trackId) {
        return;
      }
      if (state.currentTime >= Math.min(state.duration * 0.5, 240)) {
        scrobbled = true;
        void api.scrobble(trackId).catch(() => undefined);
      }
    });
  }, [track?.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (playing) {
      void audio.play().catch(() => setPlaying(false));
    } else {
      audio.pause();
    }
  }, [playing, setPlaying]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = volume;
    }
  }, [volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    const onTime = () => setCurrentTime(audio.currentTime);
    const onDuration = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      syncMediaPosition(audio);
    };
    const onSeeked = () => syncMediaPosition(audio);
    const onEnded = () => usePlayer.getState().trackEnded();
    const onError = () => {
      if (!audio.getAttribute("src") || !usePlayer.getState().playing) {
        return;
      }
      failures.current += 1;
      const failed = usePlayer.getState().queue[usePlayer.getState().index];
      toast(failed ? `Couldn't play "${failed.title}"` : "Couldn't play track", "error");
      if (failures.current < 3 && usePlayer.getState().queue.length > 1) {
        next();
      } else {
        setPlaying(false);
      }
    };
    const onPlaying = () => {
      failures.current = 0;
    };
    const onPlay = () => {
      setPlaying(true);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing";
      syncMediaPosition(audio);
    };
    const onPause = () => {
      setPlaying(false);
      if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
      syncMediaPosition(audio);
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onDuration);
    audio.addEventListener("durationchange", onDuration);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("seeked", onSeeked);
    return () => {
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onDuration);
      audio.removeEventListener("durationchange", onDuration);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
    };
  }, [next, setCurrentTime, setDuration, setPlaying, toast]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) {
      return;
    }
    if (!track) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist ?? "",
      album: track.album ?? "",
      artwork: track.album_id
        ? [{ src: api.artworkUrl(track.album_id, 600), sizes: "512x512", type: "image/webp" }]
        : [],
    });
    navigator.mediaSession.setActionHandler("play", () => setPlaying(true));
    navigator.mediaSession.setActionHandler("pause", () => setPlaying(false));
    navigator.mediaSession.setActionHandler("nexttrack", () => next());
    navigator.mediaSession.setActionHandler("previoustrack", () => previous());
    navigator.mediaSession.setActionHandler("seekto", (details) => {
      if (details.seekTime !== undefined) {
        seek(details.seekTime);
      }
    });
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("nexttrack", null);
      navigator.mediaSession.setActionHandler("previoustrack", null);
      navigator.mediaSession.setActionHandler("seekto", null);
    };
  }, [track, next, previous, setPlaying]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest("button, a, [role=menuitem], [role=dialog], [role=option], [role=slider]"))
      ) {
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        toggle();
      } else if (event.key === "ArrowRight") {
        next();
      } else if (event.key === "ArrowLeft") {
        previous();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, next, previous]);

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    audio.currentTime = value;
    setCurrentTime(value);
  };

  const toggleStar = () => {
    if (!track) {
      return;
    }
    toggleStarred({ kind: "track", item: track }, isStarred).catch(() =>
      toast("Couldn't update Favorites", "error"),
    );
  };

  const toggleMute = () => {
    if (volume > 0) {
      lastVolume.current = volume;
      setVolume(0);
    } else {
      setVolume(lastVolume.current || 0.8);
    }
  };

  const closeExpanded = collapse;

  return (
    <>
      <audio ref={audioRef} hidden />

      <footer className="pointer-events-none absolute inset-x-6 bottom-5 z-30 hidden md:block">
        <div className="mc-glass pointer-events-auto mx-auto flex h-[76px] max-w-[1240px] items-center gap-4 rounded-[24px] px-3">
          <button
            type="button"
            onClick={() => setExpanded({})}
            className="flex w-64 min-w-0 flex-none items-center gap-3 rounded-2xl p-1.5 text-left transition-colors hover:bg-foreground/6"
          >
            <Artwork
              size={96}
              albumId={track?.album_id}
              title={track?.album ?? "Nothing playing"}
              className="h-12 w-12 shrink-0 rounded-xl"
              iconClassName="h-5 w-5"
            />
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                {track?.title ?? "Nothing playing"}
                {track && playing && <Equalizer playing />}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {track?.artist ?? "Pick a track"}
              </p>
            </div>
          </button>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex items-center justify-center gap-0.5">
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleShuffle}
                className={cn(shuffle && "bg-muted")}
                aria-label="Shuffle"
                title="Shuffle"
              >
                <Shuffle className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={previous}
                disabled={!track}
                aria-label="Previous track"
              >
                <SkipBack className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                className="h-10 w-10 rounded-full shadow-md transition-transform active:scale-90"
                onClick={() => setPlaying(!playing)}
                disabled={!track}
                aria-label={playing ? "Pause" : "Play"}
              >
                {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={next}
                disabled={!track}
                aria-label="Next track"
              >
                <SkipForward className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={cycleRepeat}
                className={cn(repeat !== "off" && "bg-muted")}
                aria-label="Repeat"
                title={repeat === "off" ? "Repeat off" : repeat === "all" ? "Repeat all" : "Repeat one"}
              >
                {repeat === "one" ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
              </Button>
            </div>
            <div className="flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
              <SeekRow disabled={!track} onSeek={seek} />
            </div>
          </div>

          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleStar}
              disabled={!track}
              aria-label={isStarred ? "Remove from Favorites" : "Add to Favorites"}
            >
              <Heart className={cn("h-4 w-4", isStarred && "fill-foreground")} />
            </Button>
            {canEditAlbum && track?.album_id && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setEditingAlbumId(track?.album_id ?? null)}
                aria-label="Edit album"
                title="Edit album"
              >
                <Pencil className="h-4 w-4" />
              </Button>
            )}
            <div className={cn("mx-1 hidden items-center gap-1.5", canSetVolume && "lg:flex")}>
              <button
                type="button"
                onClick={toggleMute}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={volume === 0 ? "Unmute" : "Mute"}
              >
                {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                className="mc-range w-20"
                style={volumeStyle}
                aria-label="Volume"
              />
            </div>
            {served && served.trackId === track?.id && !served.ready && (
              <span
                className="hidden whitespace-nowrap rounded-md bg-foreground/6 px-2 py-1 text-[11px] text-muted-foreground xl:inline"
                title={`${qualityLabel(served.quality)} for this track is still being prepared on the server. Playing the original for now.`}
              >
                Original · {qualityLabel(served.quality)} soon
              </span>
            )}
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              className="h-8 rounded-md border border-border bg-card px-1.5 text-xs text-muted-foreground"
              aria-label="Audio quality"
              title={
                served && served.trackId === track?.id && !served.ready
                  ? `Playing original: ${qualityLabel(served.quality)} for this track is coming soon`
                  : "Audio quality"
              }
            >
              {qualityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setExpanded({ panel: "lyrics" })}
              disabled={!track}
              aria-label="Lyrics"
              title="Lyrics"
            >
              <MicVocal className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setQueueOpen(true)}
              aria-label="Queue"
              title="Queue"
              className="relative"
            >
              <ListMusic className="h-4 w-4" />
              {queue.length > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 text-[9px] font-semibold text-background">
                  {queue.length}
                </span>
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setExpanded({})}
              aria-label="Expand player"
              title="Expand player"
            >
              <Maximize2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </footer>

      {expanded && (
        <FullscreenPlayer
          audioRef={audioRef}
          initialPanel={expanded.panel}
          isStarred={isStarred}
          canEditTrack={canEditTrack}
          canEditAlbum={canEditAlbum}
          onClose={closeExpanded}
          onSeek={seek}
          onToggleStar={toggleStar}
          onToggleMute={toggleMute}
          onEditTrack={() => setEditingTrack(track)}
          onEditAlbum={() => setEditingAlbumId(track?.album_id ?? null)}
        />
      )}

      <Dialog
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        title="Queue"
        description={tracksLabel(queue.length)}
        size="md"
        footer={
          queue.length > 0 ? (
            <Button variant="outline" onClick={clearQueue}>
              <Trash2 className="mr-2 h-4 w-4" />
              Clear queue
            </Button>
          ) : undefined
        }
      >
        {queue.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Queue is empty.</p>
        ) : (
          <div className="max-h-[55vh] overflow-y-auto pr-1">
            <SortableList
              ids={queue.map((item, position) => `${item.id}-${position}`)}
              onMove={moveInQueue}
              className="space-y-0.5"
              renderItem={(position, handle) => (
                <QueueRow
                  track={queue[position]}
                  active={position === index}
                  playing={playing}
                  onClick={() => playAt(position)}
                  onRemove={() => removeAt(position)}
                  handle={handle}
                />
              )}
            />
          </div>
        )}
      </Dialog>

      <AlbumEditDialog
        albumId={editingAlbumId}
        open={editingAlbumId !== null}
        onClose={() => setEditingAlbumId(null)}
        onSaved={() => void invalidateLibraryData()}
      />
      <TrackEditDialog
        track={editingTrack}
        open={editingTrack !== null}
        onClose={() => setEditingTrack(null)}
        onSaved={() => void invalidateLibraryData()}
      />
    </>
  );
}

function SeekRow({ disabled, onSeek }: { disabled: boolean; onSeek: (value: number) => void }) {
  const currentTime = usePlayer((state) => state.currentTime);
  const duration = usePlayer((state) => state.duration);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  return (
    <>
      <span className="w-9 text-right">{formatTime(currentTime)}</span>
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(currentTime, duration || 0)}
        onChange={(event) => onSeek(Number(event.target.value))}
        disabled={disabled || duration === 0}
        className="mc-range"
        style={{ "--range-progress": `${progress}%` } as CSSProperties}
        aria-label="Position"
      />
      <span className="w-9">{formatTime(duration)}</span>
    </>
  );
}
