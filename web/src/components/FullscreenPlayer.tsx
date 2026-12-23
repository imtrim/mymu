import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from "react";
import {
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  Maximize,
  MicVocal,
  Minimize,
  Music2,
  Pause,
  Pencil,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Link } from "react-router-dom";

import { api, type LyricsResponse, type Track } from "@/api";
import { Artwork } from "@/components/Artwork";
import { Overlay, QueueRow, formatTime } from "@/components/player-parts";
import { SortableList } from "@/components/ui/sortable";
import { activeLineIndex, parseLrc, type LyricLine } from "@/lib/lrc";
import { canSetVolume, seekFromPointer } from "@/lib/device";
import { prefersReducedMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { usePlayer } from "@/player";
import { qualityLabel, usePlayerUi } from "@/playerUi";

export type FullscreenPanel = "lyrics" | "queue";

const PANEL_KEY = "mc-fullscreen-panel";
/** Lines light up slightly before their timestamp, like in Apple Music. */
const LYRICS_LEAD = 0.25;
/** Gaps longer than this get the "•••" interlude. */
const INTERLUDE_MIN = 4;
const USER_SCROLL_HOLD_MS = 3500;
const IDLE_MS = 3000;

function readPanel(): FullscreenPanel | null {
  try {
    const value = localStorage.getItem(PANEL_KEY);
    if (value === "none") {
      return null;
    }
    return value === "queue" ? "queue" : "lyrics";
  } catch {
    return "lyrics";
  }
}

function storePanel(panel: FullscreenPanel | null) {
  try {
    localStorage.setItem(PANEL_KEY, panel ?? "none");
  } catch {
    // Storage may be unavailable (private mode); the choice just won't stick.
  }
}

function isTyping(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  return Boolean(
    element &&
      (element.tagName === "INPUT" ||
        element.tagName === "TEXTAREA" ||
        element.tagName === "SELECT" ||
        element.isContentEditable),
  );
}

type FullscreenPlayerProps = {
  audioRef: RefObject<HTMLAudioElement | null>;
  initialPanel?: FullscreenPanel | null;
  isStarred: boolean;
  canEditTrack: boolean;
  canEditAlbum: boolean;
  onClose: () => void;
  onSeek: (time: number) => void;
  onToggleStar: () => void;
  onToggleMute: () => void;
  onEditTrack: () => void;
  onEditAlbum: () => void;
};

export function FullscreenPlayer({
  audioRef,
  initialPanel,
  isStarred,
  canEditTrack,
  canEditAlbum,
  onClose,
  onSeek,
  onToggleStar,
  onToggleMute,
  onEditTrack,
  onEditAlbum,
}: FullscreenPlayerProps) {
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const volume = usePlayer((state) => state.volume);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const setVolume = usePlayer((state) => state.setVolume);
  const next = usePlayer((state) => state.next);
  const previous = usePlayer((state) => state.previous);
  const playAt = usePlayer((state) => state.playAt);
  const removeAt = usePlayer((state) => state.removeAt);
  const clearQueue = usePlayer((state) => state.clearQueue);
  const toggleShuffle = usePlayer((state) => state.toggleShuffle);
  const cycleRepeat = usePlayer((state) => state.cycleRepeat);
  const track = queue[index] ?? null;
  const served = usePlayerUi((state) => state.served);
  const [closing, setClosing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; locked: boolean } | null>(null);
  const closeTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const requestClose = useCallback(() => {
    if (prefersReducedMotion()) {
      onClose();
      return;
    }
    setClosing(true);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(onClose, 280);
  }, [onClose]);
  const tint = useArtworkTint(track?.album_id ?? null);

  const onTouchStart = (event: ReactTouchEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, select, textarea, [data-scroll-panel]")) {
      return;
    }
    const touch = event.touches[0];
    dragStart.current = { x: touch.clientX, y: touch.clientY, locked: false };
  };

  const onTouchMove = (event: ReactTouchEvent) => {
    const start = dragStart.current;
    if (!start) {
      return;
    }
    const touch = event.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!start.locked) {
      if (Math.abs(dy) < 8 && Math.abs(dx) < 8) {
        return;
      }
      if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
        dragStart.current = null;
        return;
      }
      start.locked = true;
      setDragging(true);
    }
    setDragY(Math.max(0, dy));
  };

  const onTouchEnd = () => {
    if (!dragStart.current) {
      return;
    }
    const locked = dragStart.current.locked;
    dragStart.current = null;
    if (!locked) {
      return;
    }
    setDragging(false);
    if (dragY > Math.min(160, window.innerHeight * 0.18)) {
      setDragY(window.innerHeight);
      window.clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(onClose, prefersReducedMotion() ? 0 : 260);
    } else {
      setDragY(0);
    }
  };
  useChromeTint(tint);

  const [panel, setPanel] = useState<FullscreenPanel | null>(() =>
    initialPanel !== undefined ? initialPanel : readPanel(),
  );
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [idle, setIdle] = useState(false);
  const enteredFullscreen = useRef(false);
  const canFullscreen = typeof document.documentElement.requestFullscreen === "function";

  const togglePanel = useCallback((value: FullscreenPanel) => {
    setPanel((current) => {
      const updated = current === value ? null : value;
      storePanel(updated);
      return updated;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    // The whole document goes fullscreen so edit dialogs (portals on body)
    // can still open above the player.
    void document.documentElement
      .requestFullscreen()
      .then(() => {
        enteredFullscreen.current = true;
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (enteredFullscreen.current && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        isTyping(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }
      // `code` keeps the shortcuts working on the Russian layout too.
      if (event.code === "KeyF") {
        event.preventDefault();
        toggleFullscreen();
      } else if (event.code === "KeyL") {
        event.preventDefault();
        togglePanel("lyrics");
      } else if (event.code === "KeyQ") {
        event.preventDefault();
        togglePanel("queue");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFullscreen, togglePanel]);

  // In browser fullscreen, hide the chrome and cursor while nothing moves.
  useEffect(() => {
    if (!isFullscreen) {
      setIdle(false);
      return;
    }
    let timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [isFullscreen]);

  const getTime = useCallback(
    () => audioRef.current?.currentTime ?? usePlayer.getState().currentTime,
    [audioRef],
  );

  const volumeStyle = { "--range-progress": `${Math.round(volume * 100)}%` } as CSSProperties;
  const upNext = queue[index + 1] ?? (repeat === "all" && queue.length > 1 ? queue[0] : null);
  const iconButton =
    "inline-flex items-center justify-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white active:scale-95 disabled:pointer-events-none disabled:opacity-40";

  const controls = (
    <div className="w-full">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">
            {track?.title ?? "Nothing playing"}
          </h1>
          <p className="truncate text-base text-white/60 md:text-lg">
            {track?.artist ?? "Pick a track in your Library"}
            {track?.album_id && (
              <>
                <span className="text-white/30"> — </span>
                <Link
                  to={`/albums/${track.album_id}`}
                  onClick={requestClose}
                  className="transition hover:text-white"
                >
                  {track.album}
                </Link>
              </>
            )}
          </p>
          {served && track && served.trackId === track.id && !served.ready && (
            <p className="mt-1 truncate text-xs text-white/45">
              Playing original · {qualityLabel(served.quality)} coming soon
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleStar}
          disabled={!track}
          className={cn(iconButton, "h-10 w-10 shrink-0 bg-white/10")}
          aria-label={isStarred ? "Remove from Favorites" : "Add to Favorites"}
          aria-pressed={isStarred}
        >
          <Heart className={cn("h-5 w-5", isStarred && "fill-white text-white")} />
        </button>
      </div>

      <SeekBar disabled={!track} onSeek={onSeek} />

      <div className="mt-3 flex items-center justify-between">
        <button
          type="button"
          onClick={toggleShuffle}
          className={cn(iconButton, "h-10 w-10", shuffle && "bg-white/15 text-white")}
          aria-label="Shuffle"
          aria-pressed={shuffle}
        >
          <Shuffle className="h-[18px] w-[18px]" />
        </button>
        <div className="flex items-center gap-3 md:gap-5">
          <button
            type="button"
            onClick={previous}
            disabled={!track}
            className={cn(iconButton, "h-14 w-14 text-white")}
            aria-label="Previous track"
          >
            <SkipBack className="h-7 w-7 fill-current" />
          </button>
          <button
            type="button"
            onClick={() => setPlaying(!playing)}
            disabled={!track}
            className={cn(iconButton, "h-16 w-16 text-white")}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? (
              <Pause className="h-10 w-10 fill-current" />
            ) : (
              <Play className="ml-1 h-10 w-10 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={next}
            disabled={!track}
            className={cn(iconButton, "h-14 w-14 text-white")}
            aria-label="Next track"
          >
            <SkipForward className="h-7 w-7 fill-current" />
          </button>
        </div>
        <button
          type="button"
          onClick={cycleRepeat}
          className={cn(iconButton, "h-10 w-10", repeat !== "off" && "bg-white/15 text-white")}
          aria-label={
            repeat === "off" ? "Repeat off" : repeat === "all" ? "Repeat all" : "Repeat one"
          }
        >
          {repeat === "one" ? (
            <Repeat1 className="h-[18px] w-[18px]" />
          ) : (
            <Repeat className="h-[18px] w-[18px]" />
          )}
        </button>
      </div>

      <div className={cn("mt-4 items-center gap-3 text-white/50", canSetVolume ? "flex" : "hidden")}>
        <button
          type="button"
          onClick={onToggleMute}
          className="shrink-0 transition hover:text-white"
          aria-label={volume === 0 ? "Unmute" : "Mute"}
        >
          {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume1 className="h-4 w-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => setVolume(Number(event.target.value))}
          onPointerDown={(event) => seekFromPointer(event, setVolume)}
          className="mc-range mc-range-glass"
          style={volumeStyle}
          aria-label="Volume"
        />
        <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      </div>

      <div className="mt-5 flex items-center justify-center gap-2 lg:hidden">
        <button
          type="button"
          onClick={() => togglePanel("lyrics")}
          className={cn(iconButton, "h-10 w-10", panel === "lyrics" && "bg-white/15 text-white")}
          aria-label="Lyrics"
          aria-pressed={panel === "lyrics"}
          title="Lyrics (L)"
        >
          <MicVocal className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => togglePanel("queue")}
          className={cn(iconButton, "h-10 w-10", panel === "queue" && "bg-white/15 text-white")}
          aria-label="Queue"
          aria-pressed={panel === "queue"}
          title="Queue (Q)"
        >
          <ListMusic className="h-[18px] w-[18px]" />
        </button>
      </div>

      {upNext && panel !== "queue" && (
        <button
          type="button"
          onClick={() => togglePanel("queue")}
          className="mt-8 hidden w-full items-center gap-3 rounded-2xl bg-white/[0.07] p-2.5 text-left transition hover:bg-white/[0.12] lg:flex"
        >
          <Artwork
            albumId={upNext.album_id}
            title={upNext.album ?? ""}
            size={96}
            className="h-11 w-11 shrink-0 rounded-lg bg-white/10 text-white/40"
            iconClassName="h-5 w-5"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">Up next</span>
            <span className="block truncate text-sm font-medium">{upNext.title}</span>
            <span className="block truncate text-xs text-white/55">{upNext.artist ?? ""}</span>
          </span>
          <ListMusic className="mr-1.5 h-4 w-4 shrink-0 text-white/50" />
        </button>
      )}
    </div>
  );

  const panelContent =
    panel === "lyrics" ? (
      <LyricsPanel
        key={track?.id ?? "none"}
        track={track}
        playing={playing}
        getTime={getTime}
        onSeek={onSeek}
        onShowQueue={() => togglePanel("queue")}
      />
    ) : panel === "queue" ? (
      <QueuePanel
        queue={queue}
        index={index}
        playing={playing}
        onPlayAt={playAt}
        onRemoveAt={removeAt}
        onClear={clearQueue}
      />
    ) : null;

  return (
    <Overlay onClose={requestClose}>
      <section
        aria-label="Player"
        className={cn(
          "fixed inset-0 z-[100] min-h-lvh overflow-hidden text-white transition-colors duration-1000",
          closing ? "animate-player-out" : "animate-player-in",
          idle && "cursor-none",
        )}
        style={{
          backgroundColor: tint,
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragging
            ? "background-color 1s"
            : "background-color 1s, transform 280ms cubic-bezier(0.32, 0.72, 0, 1)",
          borderRadius: dragY > 0 ? "28px 28px 0 0" : undefined,
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <AmbientBackground albumId={track?.album_id ?? null} />
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(to bottom, ${tint} 0, transparent 14%, transparent 86%, ${tint} 100%)`,
          }}
          aria-hidden="true"
        />

        <div className="relative flex h-dvh flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] md:px-8">
          <header
            className={cn(
              "relative flex shrink-0 items-center justify-between gap-3 transition-opacity duration-500",
              idle && "pointer-events-none opacity-0",
            )}
          >
            <button
              type="button"
              onClick={requestClose}
              className={cn(iconButton, "h-10 w-10 bg-white/10")}
              aria-label="Minimize player"
              title="Minimize (Esc)"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
            <div className="absolute left-1/2 hidden -translate-x-1/2 items-center rounded-full bg-white/10 p-1 backdrop-blur-md lg:flex">
              {(
                [
                  { value: "lyrics", label: "Lyrics", icon: MicVocal, key: "L" },
                  { value: "queue", label: "Queue", icon: ListMusic, key: "Q" },
                ] as const
              ).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => togglePanel(item.value)}
                  className={cn(
                    "flex h-8 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition",
                    panel === item.value ? "bg-white text-black" : "text-white/70 hover:text-white",
                  )}
                  aria-pressed={panel === item.value}
                  title={`${item.label} (${item.key})`}
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {canEditTrack && track && (
                <button
                  type="button"
                  onClick={onEditTrack}
                  className={cn(iconButton, "h-10 w-10")}
                  aria-label="Edit track"
                  title="Edit track"
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
              {canEditAlbum && track?.album_id && (
                <button
                  type="button"
                  onClick={onEditAlbum}
                  className={cn(iconButton, "h-10 w-10")}
                  aria-label="Edit album"
                  title="Edit album"
                >
                  <Disc3 className="h-4 w-4" />
                </button>
              )}
              {canFullscreen && (
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className={cn(iconButton, "h-10 w-10")}
                  aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
                  title={isFullscreen ? "Exit full screen (F)" : "Full screen (F)"}
                >
                  {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
                </button>
              )}
            </div>
          </header>

          <div
            className={cn(
              "mx-auto flex min-h-0 w-full flex-1 flex-col",
              panel
                ? "max-w-[88rem] lg:grid lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:items-center lg:gap-16 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)] xl:gap-24 lg:px-4 xl:px-10"
                : "max-w-md justify-center xl:max-w-[30rem]",
            )}
          >
            <div
              className={cn(
                "flex w-full flex-col items-center",
                panel ? "hidden lg:flex" : "flex-1 justify-center",
              )}
            >
              <div className="flex w-full flex-1 items-center justify-center py-4 lg:flex-none lg:py-0">
                <Artwork
                  albumId={track?.album_id}
                  title={track?.album ?? "Cover"}
                  size={600}
                  className={cn(
                    "aspect-square w-full max-w-[min(26rem,52vh)] rounded-xl xl:max-w-[min(30rem,50vh)] xl:rounded-2xl bg-white/10 text-white/40 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.65)] transition-transform duration-700 ease-[cubic-bezier(0.2,0.9,0.3,1.25)]",
                    playing ? "scale-100" : "scale-[0.86]",
                  )}
                  iconClassName="h-20 w-20"
                />
              </div>
              <div className="mt-4 w-full max-w-[26rem] lg:mt-8 xl:max-w-[30rem]">{controls}</div>
            </div>

            {panel && (
              <div className="flex min-h-0 flex-1 flex-col lg:h-full lg:self-stretch">
                <div className="flex shrink-0 items-center gap-3 py-3 lg:hidden">
                  <Artwork
                    size={96}
                    albumId={track?.album_id}
                    title={track?.album ?? "Cover"}
                    className="h-14 w-14 shrink-0 rounded-md bg-white/10 text-white/40 shadow-lg"
                    iconClassName="h-6 w-6"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{track?.title ?? "Nothing playing"}</p>
                    <p className="truncate text-sm text-white/60">{track?.artist ?? ""}</p>
                  </div>
                </div>
                <div data-scroll-panel className="relative min-h-0 flex-1">
                  {panelContent}
                </div>
                <div className="shrink-0 pt-3 lg:hidden">{controls}</div>
              </div>
            )}
          </div>
        </div>
      </section>
    </Overlay>
  );
}

/* ---------------------------------------------------------------- background */

const DEFAULT_TINT = "#0a0a0a";
const TINT_SAMPLE = 16;
const TINT_DIM = 0.5;

function useArtworkTint(albumId: string | null) {
  const [tint, setTint] = useState(DEFAULT_TINT);

  useEffect(() => {
    if (!albumId) {
      setTint(DEFAULT_TINT);
      return;
    }
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled) {
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = TINT_SAMPLE;
      canvas.height = TINT_SAMPLE;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) {
        return;
      }
      try {
        context.drawImage(image, 0, 0, TINT_SAMPLE, TINT_SAMPLE);
        const data = context.getImageData(0, 0, TINT_SAMPLE, TINT_SAMPLE).data;
        let red = 0;
        let green = 0;
        let blue = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
          red += data[offset];
          green += data[offset + 1];
          blue += data[offset + 2];
        }
        const pixels = data.length / 4;
        const channel = (sum: number) => Math.round((sum / pixels) * TINT_DIM);
        setTint(`rgb(${channel(red)}, ${channel(green)}, ${channel(blue)})`);
      } catch {
        setTint(DEFAULT_TINT);
      }
    };
    image.src = api.artworkUrl(albumId, 300);
    return () => {
      cancelled = true;
    };
  }, [albumId]);

  return tint;
}

function useChromeTint(color: string) {
  useEffect(() => {
    const metas = Array.from(
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
    );
    const previousMeta = metas.map((meta) => meta.content);
    const surfaces = [document.documentElement, document.body];
    const previousBackground = surfaces.map((surface) => surface.style.backgroundColor);
    metas.forEach((meta) => {
      meta.content = color;
    });
    surfaces.forEach((surface) => {
      surface.style.backgroundColor = color;
    });
    return () => {
      metas.forEach((meta, position) => {
        meta.content = previousMeta[position];
      });
      surfaces.forEach((surface, position) => {
        surface.style.backgroundColor = previousBackground[position];
      });
    };
  }, [color]);
}

type AmbientLayer = { key: number; albumId: string | null };

/**
 * Blurred, slowly drifting copies of the cover. A new cover fades in over the
 * previous one instead of snapping.
 */
function AmbientBackground({ albumId }: { albumId: string | null }) {
  const [layers, setLayers] = useState<AmbientLayer[]>(() => [{ key: 0, albumId }]);

  useEffect(() => {
    setLayers((current) => {
      if (current[current.length - 1]?.albumId === albumId) {
        return current;
      }
      const last = current[current.length - 1];
      return [...(last ? [last] : []), { key: (last?.key ?? 0) + 1, albumId }];
    });
    const timer = window.setTimeout(
      () => setLayers((current) => current.slice(-1)),
      1400,
    );
    return () => window.clearTimeout(timer);
  }, [albumId]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {layers.map((layer) => (
        <div key={layer.key} className="mc-ambient-layer absolute inset-0">
          {layer.albumId ? (
            <>
              <img
                src={api.artworkUrl(layer.albumId, 300)}
                alt=""
                className="mc-ambient-blob mc-ambient-blob-a"
              />
              <img
                src={api.artworkUrl(layer.albumId, 300)}
                alt=""
                className="mc-ambient-blob mc-ambient-blob-b"
              />
              <img
                src={api.artworkUrl(layer.albumId, 300)}
                alt=""
                className="mc-ambient-blob mc-ambient-blob-c"
              />
            </>
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,#3f3f46,transparent_60%),radial-gradient(ellipse_at_bottom_right,#27272a,transparent_60%)]" />
          )}
        </div>
      ))}
      <div className="absolute inset-0 bg-black/35" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,rgba(0,0,0,0.45)_100%)]" />
    </div>
  );
}

/* -------------------------------------------------------------------- lyrics */

type LyricsState =
  | { status: "loading" }
  | { status: "ready"; data: LyricsResponse }
  | { status: "error" };

const lyricsCache = new Map<string, LyricsResponse>();

function useLyrics(trackId: string | null): LyricsState {
  const [state, setState] = useState<LyricsState>(() => {
    const cached = trackId ? lyricsCache.get(trackId) : undefined;
    return cached ? { status: "ready", data: cached } : { status: "loading" };
  });

  useEffect(() => {
    if (!trackId) {
      setState({ status: "ready", data: { source: "none", synced: false, instrumental: false, lyrics: null } });
      return;
    }
    const cached = lyricsCache.get(trackId);
    if (cached) {
      setState({ status: "ready", data: cached });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    api
      .trackLyrics(trackId)
      .then((data) => {
        lyricsCache.set(trackId, data);
        if (!cancelled) {
          setState({ status: "ready", data });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  return state;
}

type LyricItem = LyricLine & { interlude: boolean; end: number };

function buildItems(lines: LyricLine[], duration: number): LyricItem[] {
  const items: LyricItem[] = [];
  const first = lines.find((line) => line.text);
  if (first && first.time >= INTERLUDE_MIN) {
    items.push({ time: 0, text: "", interlude: true, end: first.time });
  }
  lines.forEach((line, position) => {
    const end = lines[position + 1]?.time ?? Math.max(duration, line.time + 5);
    if (!line.text) {
      // Blank LRC lines mark instrumental breaks; skip short ones.
      if (end - line.time >= INTERLUDE_MIN && items.length > 0) {
        items.push({ ...line, interlude: true, end });
      }
      return;
    }
    items.push({ ...line, interlude: false, end });
  });
  return items;
}

function LyricsPanel({
  track,
  playing,
  getTime,
  onSeek,
  onShowQueue,
}: {
  track: Track | null;
  playing: boolean;
  getTime: () => number;
  onSeek: (time: number) => void;
  onShowQueue: () => void;
}) {
  const state = useLyrics(track?.id ?? null);
  const duration = usePlayer((player) => player.duration);
  const lyrics = state.status === "ready" ? state.data : null;
  // Stable across renders so the sync loop below doesn't restart.
  const items = useMemo<LyricItem[]>(() => {
    if (!lyrics?.synced || !lyrics.lyrics) {
      return [];
    }
    return buildItems(parseLrc(lyrics.lyrics), duration);
  }, [lyrics, duration]);

  if (state.status === "loading") {
    return (
      <div className="flex h-full flex-col justify-center gap-5 px-1" aria-busy="true">
        {[78, 62, 88, 54, 70].map((width, position) => (
          <div
            key={position}
            className="h-8 animate-pulse rounded-lg bg-white/10 md:h-10"
            style={{ width: `${width}%`, animationDelay: `${position * 120}ms` }}
          />
        ))}
      </div>
    );
  }

  if (state.status === "error") {
    return <LyricsMessage title="Couldn't load lyrics" hint="Try again later." />;
  }

  const { data } = state;
  if (data.instrumental) {
    return (
      <LyricsMessage
        title="Instrumental"
        hint="No words here — just listen."
        onShowQueue={onShowQueue}
      />
    );
  }
  if (!data.lyrics) {
    return (
      <LyricsMessage
        title="No lyrics found"
        hint="Not in the file tags or on LRCLIB."
        onShowQueue={onShowQueue}
      />
    );
  }

  if (items.length > 0) {
    return (
      <SyncedLyrics
        items={items}
        playing={playing}
        getTime={getTime}
        onSeek={onSeek}
        source={data.source}
      />
    );
  }

  return (
    <div className="mc-lyrics-mask no-scrollbar h-full overflow-y-auto px-1 py-[12vh]">
      <p className="mb-6 text-xs font-medium uppercase tracking-[0.18em] text-white/40">
        Unsynced lyrics
      </p>
      <div className="space-y-3 text-2xl font-bold leading-snug tracking-tight text-white/85 md:text-3xl">
        {data.lyrics.split(/\r?\n/).map((line, position) =>
          line.trim() ? <p key={position}>{line}</p> : <div key={position} className="h-4" />,
        )}
      </div>
      <LyricsSource source={data.source} />
    </div>
  );
}

function SyncedLyrics({
  items,
  playing,
  getTime,
  onSeek,
  source,
}: {
  items: LyricItem[];
  playing: boolean;
  getTime: () => number;
  onSeek: (time: number) => void;
  source: LyricsResponse["source"];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const userScrollUntil = useRef(0);
  const [active, setActive] = useState(() => activeLineIndex(items, getTime() + LYRICS_LEAD));
  const [browsing, setBrowsing] = useState(false);
  const firstScroll = useRef(true);

  useEffect(() => {
    let frame = 0;
    const tick = () => {
      setActive(activeLineIndex(items, getTime() + LYRICS_LEAD));
      frame = window.requestAnimationFrame(tick);
    };
    if (playing) {
      frame = window.requestAnimationFrame(tick);
    } else {
      setActive(activeLineIndex(items, getTime() + LYRICS_LEAD));
    }
    return () => window.cancelAnimationFrame(frame);
  }, [items, playing, getTime]);

  const currentTime = usePlayer((player) => player.currentTime);
  useEffect(() => {
    if (!playing) {
      setActive(activeLineIndex(items, currentTime + LYRICS_LEAD));
    }
  }, [currentTime, items, playing]);

  const scrollToActive = useCallback(
    (behavior: ScrollBehavior) => {
      const container = containerRef.current;
      const line = lineRefs.current[Math.max(0, active)];
      if (!container || !line) {
        return;
      }
      const top = line.offsetTop - container.clientHeight * 0.32;
      container.scrollTo({ top: Math.max(0, top), behavior });
    },
    [active],
  );

  const latestScroll = useRef(scrollToActive);
  latestScroll.current = scrollToActive;

  useLayoutEffect(() => {
    if (Date.now() < userScrollUntil.current) {
      return;
    }
    scrollToActive(firstScroll.current || prefersReducedMotion() ? "auto" : "smooth");
    firstScroll.current = false;
  }, [scrollToActive]);

  // Manual scrolling pauses auto-follow for a moment and un-blurs the lines.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    let timer = 0;
    const onUserScroll = () => {
      userScrollUntil.current = Date.now() + USER_SCROLL_HOLD_MS;
      setBrowsing(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setBrowsing(false);
        userScrollUntil.current = 0;
        latestScroll.current("smooth");
      }, USER_SCROLL_HOLD_MS);
    };
    container.addEventListener("wheel", onUserScroll, { passive: true });
    container.addEventListener("touchmove", onUserScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      container.removeEventListener("wheel", onUserScroll);
      container.removeEventListener("touchmove", onUserScroll);
    };
  }, []);

  const seekTo = (item: LyricItem) => {
    userScrollUntil.current = 0;
    setBrowsing(false);
    onSeek(item.time);
  };

  return (
    <div
      ref={containerRef}
      className="mc-lyrics-mask no-scrollbar relative h-full overflow-y-auto overscroll-contain px-1"
    >
      <div className="h-[32%]" aria-hidden="true" />
      <ol className="space-y-1">
        {items.map((item, position) => {
          const isActive = position === active;
          const distance = Math.abs(position - Math.max(active, 0));
          const style = {
            "--lyric-blur": browsing || isActive ? "0px" : `${Math.min(distance * 0.7, 2.8)}px`,
          } as CSSProperties;

          if (item.interlude) {
            const progressStyle = isActive
              ? ({ "--interlude-ms": `${Math.max(0, (item.end - item.time) * 1000)}ms` } as CSSProperties)
              : undefined;
            return (
              <li
                key={`${item.time}-${position}`}
                ref={(element) => {
                  lineRefs.current[position] = element;
                }}
                className={cn("mc-interlude", isActive && "mc-interlude-active")}
                style={progressStyle}
                aria-hidden="true"
              >
                <span />
                <span />
                <span />
              </li>
            );
          }

          return (
            <li
              key={`${item.time}-${position}`}
              ref={(element) => {
                lineRefs.current[position] = element;
              }}
            >
              <button
                type="button"
                onClick={() => seekTo(item)}
                className={cn(
                  "mc-lyric block w-full rounded-xl px-3 py-2.5 text-left",
                  isActive && "mc-lyric-active",
                  position < active && "mc-lyric-past",
                )}
                style={style}
                aria-current={isActive ? "true" : undefined}
              >
                {item.text}
              </button>
            </li>
          );
        })}
      </ol>
      <LyricsSource source={source} />
      <div className="h-[55%]" aria-hidden="true" />
    </div>
  );
}

function LyricsSource({ source }: { source: LyricsResponse["source"] }) {
  return (
    <p className="mt-10 px-3 text-xs text-white/35">
      {source === "lrclib" ? (
        <>
          Lyrics:{" "}
          <a
            href="https://lrclib.net"
            target="_blank"
            rel="noreferrer"
            className="underline-offset-2 hover:text-white/70 hover:underline"
          >
            LRCLIB
          </a>
        </>
      ) : (
        "Lyrics from file tags"
      )}
    </p>
  );
}

function LyricsMessage({
  title,
  hint,
  onShowQueue,
}: {
  title: string;
  hint: string;
  onShowQueue?: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10">
        <Music2 className="h-6 w-6 text-white/60" />
      </span>
      <p className="text-lg font-semibold">{title}</p>
      <p className="max-w-xs text-sm text-white/50">{hint}</p>
      {onShowQueue && (
        <button
          type="button"
          onClick={onShowQueue}
          className="mt-2 inline-flex h-9 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-medium transition hover:bg-white/20"
        >
          <ListMusic className="h-4 w-4" />
          Show queue
        </button>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------- queue */

function QueuePanel({
  queue,
  index,
  playing,
  onPlayAt,
  onRemoveAt,
  onClear,
}: {
  queue: Track[];
  index: number;
  playing: boolean;
  onPlayAt: (index: number) => void;
  onRemoveAt: (index: number) => void;
  onClear: () => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const moveInQueue = usePlayer((state) => state.moveInQueue);
  const upcoming = Math.max(0, queue.length - index - 1);

  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>("[data-active='true']");
    active?.scrollIntoView({ block: "center" });
  }, []);

  if (queue.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10">
          <ListMusic className="h-6 w-6 text-white/60" />
        </span>
        <p className="text-lg font-semibold">Queue is empty</p>
        <p className="text-sm text-white/50">Play an album or playlist.</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col lg:py-[8vh]">
      <div className="flex shrink-0 items-center justify-between gap-3 pb-3">
        <h2 className="text-lg font-semibold lg:text-2xl lg:tracking-tight">
          Up next <span className="font-normal text-white/40">· {upcoming}</span>
        </h2>
        <button
          type="button"
          onClick={onClear}
          className="rounded-full px-3 py-1.5 text-sm text-white/60 transition hover:bg-white/10 hover:text-white"
        >
          Clear
        </button>
      </div>
      <div
        ref={listRef}
        className="mc-lyrics-mask no-scrollbar min-h-0 flex-1 overflow-y-auto py-4 lg:pr-2"
      >
        <SortableList
          ids={queue.map((item, position) => `${item.id}-${position}`)}
          onMove={moveInQueue}
          className="space-y-0.5 lg:space-y-1"
          dark
          renderItem={(position, handle) => (
            <div data-active={position === index}>
              <QueueRow
                track={queue[position]}
                active={position === index}
                playing={playing}
                onClick={() => onPlayAt(position)}
                onRemove={() => onRemoveAt(position)}
                dark
                large
                past={position < index}
                handle={handle}
              />
            </div>
          )}
        />
      </div>
    </div>
  );
}

function SeekBar({ disabled, onSeek }: { disabled: boolean; onSeek: (value: number) => void }) {
  const currentTime = usePlayer((state) => state.currentTime);
  const duration = usePlayer((state) => state.duration);
  const [hover, setHover] = useState<{ ratio: number; time: number } | null>(null);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const rangeStyle = { "--range-progress": `${progress}%` } as CSSProperties;
  const remaining = Math.max(0, duration - currentTime);

  return (
    <div
      className="group/seek relative mt-5"
      onPointerMove={(event) => {
        if (event.pointerType !== "mouse" || duration <= 0) {
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        setHover({ ratio, time: ratio * duration });
      }}
      onPointerLeave={() => setHover(null)}
    >
      {hover && (
        <span
          className="pointer-events-none absolute -top-8 hidden -translate-x-1/2 rounded-md bg-black/60 px-2 py-1 text-[11px] font-semibold tabular-nums text-white backdrop-blur-md lg:block"
          style={{ left: `${hover.ratio * 100}%` }}
        >
          {formatTime(hover.time)}
        </span>
      )}
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(currentTime, duration || 0)}
        onChange={(event) => onSeek(Number(event.target.value))}
        onPointerDown={(event) => seekFromPointer(event, onSeek)}
        disabled={disabled || duration === 0}
        className="mc-range mc-range-glass"
        style={rangeStyle}
        aria-label="Position"
      />
      <div className="mt-1.5 flex justify-between text-[11px] font-medium tabular-nums text-white/50">
        <span>{formatTime(currentTime)}</span>
        <span>-{formatTime(remaining)}</span>
      </div>
    </div>
  );
}
