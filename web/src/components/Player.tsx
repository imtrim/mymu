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
import { Dialog } from "@/components/ui/dialog";
import { canLibrary, P } from "@/permissions";
import { usePlayer } from "@/player";
import { qualityLabel, qualityOptions, usePlayerUi } from "@/playerUi";
import { invalidateLibraryData, useStarred, useToggleStar } from "@/queries";
import { useToast } from "@/toast";
import { canSetVolume } from "@/lib/device";
import { cn } from "@/lib/utils";
import { tracksLabel } from "@/lib/plural";

export function Player() {
  const audioRef = useRef<HTMLAudioElement>(null);
  const lastVolume = useRef(0.8);
  const failures = useRef(0);
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const currentTime = usePlayer((state) => state.currentTime);
  const duration = usePlayer((state) => state.duration);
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
  const nextTrackId = queue[index + 1]?.id ?? null;
  const previousTrackId = useRef<string | null>(null);
  const scrobbledRef = useRef(false);

  const canEditTrack = Boolean(
    track &&
      (canLibrary(user, track.library_id, P.LIBRARY_EDIT_TAGS) ||
        (canLibrary(user, track.library_id, P.LIBRARY_UPLOAD) &&
          track.uploaded_by === user?.id)),
  );
  const canEditAlbum = canEditTrack && Boolean(track?.album_id);
  const isStarred = track ? starred.has(track.id) : false;
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const rangeStyle = { "--range-progress": `${progress}%` } as CSSProperties;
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
    const trackChanged = previousTrackId.current !== trackId;
    previousTrackId.current = trackId;
    const position = trackChanged ? 0 : audio.currentTime;
    const wasPlaying = usePlayer.getState().playing;
    let cancelled = false;
    const onLoaded = () => {
      if (position > 0 && Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = Math.min(position, Math.max(0, audio.duration - 0.5));
      }
    };

    const start = (ready: boolean) => {
      if (cancelled) {
        return;
      }
      setServed(quality === "original" ? null : { trackId, quality, ready });
      audio.src = api.streamUrl(trackId, ready ? quality : undefined);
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

    if (quality === "original") {
      start(false);
    } else {
      void api
        .requestRendition(trackId, quality)
        .then((result) => result.ready)
        .catch(() => false)
        .then(start);
    }

    return () => {
      cancelled = true;
      audio.removeEventListener("loadedmetadata", onLoaded);
    };
  }, [track?.id, quality, setPlaying, setServed]);

  useEffect(() => {
    if (quality === "original" || !nextTrackId) {
      return;
    }
    const timer = window.setTimeout(() => {
      void api.requestRendition(nextTrackId, quality).catch(() => undefined);
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [nextTrackId, quality]);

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
    scrobbledRef.current = false;
  }, [track?.id]);

  useEffect(() => {
    if (!track || scrobbledRef.current || duration <= 0) {
      return;
    }
    const threshold = Math.min(duration * 0.5, 240);
    if (currentTime >= threshold) {
      scrobbledRef.current = true;
      void api.scrobble(track.id).catch(() => undefined);
    }
  }, [track, currentTime, duration]);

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
    const onDuration = () =>
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onEnded = () => usePlayer.getState().trackEnded();
    const onError = () => {
      if (!audio.getAttribute("src") || !usePlayer.getState().playing) {
        return;
      }
      failures.current += 1;
      const failed = usePlayer.getState().queue[usePlayer.getState().index];
      toast(failed ? `Не удалось воспроизвести «${failed.title}»` : "Не удалось воспроизвести трек", "error");
      if (failures.current < 3 && usePlayer.getState().queue.length > 1) {
        next();
      } else {
        setPlaying(false);
      }
    };
    const onPlaying = () => {
      failures.current = 0;
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onDuration);
    audio.addEventListener("durationchange", onDuration);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    return () => {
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
    if (!("mediaSession" in navigator) || !track) {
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
          target.isContentEditable)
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
      toast("Не удалось обновить избранное", "error"),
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
            className="flex w-64 min-w-0 flex-none items-center gap-3 rounded-2xl p-1.5 text-left transition-colors hover:bg-foreground/[0.06]"
          >
            <Artwork
              albumId={track?.album_id}
              title={track?.album ?? "Ничего не играет"}
              className="h-12 w-12 shrink-0 rounded-xl"
              iconClassName="h-5 w-5"
            />
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                {track?.title ?? "Ничего не играет"}
                {track && playing && <Equalizer playing />}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {track?.artist ?? "Выберите трек"}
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
                aria-label="Перемешать"
                title="Перемешать"
              >
                <Shuffle className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={previous}
                disabled={!track}
                aria-label="Предыдущий трек"
              >
                <SkipBack className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                className="h-10 w-10 rounded-full shadow-md transition-transform active:scale-90"
                onClick={() => setPlaying(!playing)}
                disabled={!track}
                aria-label={playing ? "Пауза" : "Играть"}
              >
                {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={next}
                disabled={!track}
                aria-label="Следующий трек"
              >
                <SkipForward className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={cycleRepeat}
                className={cn(repeat !== "off" && "bg-muted")}
                aria-label="Повтор"
                title={repeat === "off" ? "Повтор выключен" : repeat === "all" ? "Повтор всех" : "Повтор одного"}
              >
                {repeat === "one" ? <Repeat1 className="h-4 w-4" /> : <Repeat className="h-4 w-4" />}
              </Button>
            </div>
            <div className="flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
              <span className="w-9 text-right">{formatTime(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={Math.min(currentTime, duration || 0)}
                onChange={(event) => seek(Number(event.target.value))}
                disabled={!track || duration === 0}
                className="mc-range"
                style={rangeStyle}
                aria-label="Позиция"
              />
              <span className="w-9">{formatTime(duration)}</span>
            </div>
          </div>

          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleStar}
              disabled={!track}
              aria-label={isStarred ? "Убрать из избранного" : "В избранное"}
            >
              <Heart className={cn("h-4 w-4", isStarred && "fill-foreground")} />
            </Button>
            {canEditAlbum && track?.album_id && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setEditingAlbumId(track?.album_id ?? null)}
                aria-label="Редактировать альбом"
                title="Редактировать альбом"
              >
                <Pencil className="h-4 w-4" />
              </Button>
            )}
            <div className={cn("mx-1 hidden items-center gap-1.5", canSetVolume && "lg:flex")}>
              <button
                type="button"
                onClick={toggleMute}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label={volume === 0 ? "Включить звук" : "Выключить звук"}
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
                aria-label="Громкость"
              />
            </div>
            {served && served.trackId === track?.id && !served.ready && (
              <span
                className="hidden whitespace-nowrap rounded-md bg-foreground/[0.06] px-2 py-1 text-[11px] text-muted-foreground xl:inline"
                title={`${qualityLabel(served.quality)} для этого трека ещё готовится на сервере. Пока играет оригинал.`}
              >
                Оригинал · {qualityLabel(served.quality)} позже
              </span>
            )}
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              className="h-8 rounded-md border border-border bg-card px-1.5 text-xs text-muted-foreground"
              aria-label="Качество звука"
              title={
                served && served.trackId === track?.id && !served.ready
                  ? `Играет оригинал: ${qualityLabel(served.quality)} для этого трека появится позже`
                  : "Качество звука"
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
              aria-label="Текст песни"
              title="Текст песни"
            >
              <MicVocal className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setQueueOpen(true)}
              aria-label="Очередь"
              title="Очередь"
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
              aria-label="Развернуть плеер"
              title="Развернуть плеер"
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
        title="Очередь"
        description={tracksLabel(queue.length)}
        size="md"
        footer={
          queue.length > 0 ? (
            <Button variant="outline" onClick={clearQueue}>
              <Trash2 className="mr-2 h-4 w-4" />
              Очистить очередь
            </Button>
          ) : undefined
        }
      >
        {queue.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Очередь пуста.</p>
        ) : (
          <div className="max-h-[55vh] space-y-0.5 overflow-y-auto pr-1">
            {queue.map((item, position) => (
              <QueueRow
                key={`${item.id}-${position}`}
                track={item}
                active={position === index}
                playing={playing}
                onClick={() => playAt(position)}
                onRemove={() => removeAt(position)}
              />
            ))}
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

