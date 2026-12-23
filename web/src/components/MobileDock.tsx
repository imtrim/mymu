import { ChevronUp, Heart, Home, Library, Pause, Play, Search, SkipForward, type LucideIcon } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { Artwork } from "@/components/Artwork";
import { usePlayer } from "@/player";
import { usePlayerUi } from "@/playerUi";
import { cn } from "@/lib/utils";

type Tab = { key: string; to: string; label: string; icon: LucideIcon };

const tabs: Tab[] = [
  { key: "home", to: "/", label: "Home", icon: Home },
  { key: "library", to: "/library", label: "Library", icon: Library },
  { key: "favorites", to: "/favorites", label: "Favorites", icon: Heart },
  { key: "search", to: "/search", label: "Search", icon: Search },
];

const ease = "ease-[cubic-bezier(0.32,0.72,0,1)]";

function activeTab(pathname: string) {
  if (pathname.startsWith("/search")) return "search";
  if (pathname.startsWith("/favorites")) return "favorites";
  if (pathname === "/" || pathname.startsWith("/profile") || pathname.startsWith("/admin")) {
    return "home";
  }
  return "library";
}

export function MobileDock({ compact, onExpand }: { compact: boolean; onExpand: () => void }) {
  const location = useLocation();
  const active = activeTab(location.pathname);
  const activeIndex = Math.max(0, tabs.findIndex((tab) => tab.key === active));
  const track = usePlayer((state) => state.queue[state.index] ?? null);
  const playing = usePlayer((state) => state.playing);
  const currentTime = usePlayer((state) => state.currentTime);
  const duration = usePlayer((state) => state.duration);
  const setPlaying = usePlayer((state) => state.setPlaying);
  const next = usePlayer((state) => state.next);
  const expand = usePlayerUi((state) => state.expand);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:hidden">
      <div
        className={cn(
          "mc-glass pointer-events-auto relative w-full overflow-hidden rounded-[26px] transition-[max-width] duration-500",
          ease,
          compact ? "max-w-[22rem]" : "max-w-[30rem]",
        )}
      >
        <div data-mini-player className="flex h-14 items-center gap-1 pl-2 pr-1">
          <button
            type="button"
            onClick={() => track && expand()}
            className="flex h-full min-w-0 flex-1 items-center gap-3 text-left"
            aria-label="Open player"
          >
            <Artwork
              size={96}
              albumId={track?.album_id}
              title={track?.album ?? "Nothing playing"}
              className="h-10 w-10 shrink-0 rounded-[10px]"
              iconClassName="h-4 w-4"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold leading-tight">
                {track?.title ?? "Nothing playing"}
              </span>
              <span className="block truncate text-[13px] leading-tight text-muted-foreground">
                {track ? (track.artist ?? "Unknown artist") : "Pick something to play"}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPlaying(!playing)}
            disabled={!track}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-transform duration-200 active:scale-90 disabled:opacity-30"
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? (
              <Pause className="h-[18px] w-[18px] fill-current" />
            ) : (
              <Play className="ml-0.5 h-[18px] w-[18px] fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={next}
            disabled={!track}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform duration-200 active:scale-90 disabled:opacity-30"
            aria-label="Next track"
          >
            <SkipForward className="h-5 w-5 fill-current" />
          </button>
          <div
            className={cn(
              "flex shrink-0 justify-center overflow-hidden transition-[width,opacity] duration-500",
              ease,
              compact ? "w-10 opacity-100" : "w-0 opacity-0",
            )}
          >
            <button
              type="button"
              onClick={onExpand}
              tabIndex={compact ? 0 : -1}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-transform duration-200 active:scale-90"
              aria-label="Show menu"
            >
              <ChevronUp className="h-5 w-5" />
            </button>
          </div>
        </div>

        {track && (
          <span className="pointer-events-none absolute inset-x-5 top-[54px] h-[2px] overflow-hidden rounded-full bg-foreground/10">
            <span
              className="block h-full bg-foreground/80 transition-[width] duration-500 ease-linear"
              style={{ width: `${progress}%` }}
            />
          </span>
        )}

        <div
          className={cn(
            "overflow-hidden transition-[height,opacity] duration-500",
            ease,
            compact ? "h-0 opacity-0" : "h-[58px] opacity-100",
          )}
          aria-hidden={compact}
        >
          <div>
            <nav className="relative mx-1.5 mb-1.5 grid h-[52px] grid-cols-4" aria-label="Sections">
              <span
                className={cn(
                  "absolute inset-y-0 rounded-[20px] bg-foreground/[0.08] transition-[left] duration-500",
                  ease,
                )}
                style={{ width: "25%", left: `${activeIndex * 25}%` }}
                aria-hidden="true"
              />
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = tab.key === active;
                return (
                  <Link
                    key={tab.key}
                    to={tab.to}
                    tabIndex={compact ? -1 : 0}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors duration-300",
                      isActive ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-[21px] w-[21px] transition-transform duration-300",
                        isActive && "scale-110",
                      )}
                      strokeWidth={isActive ? 2.4 : 2}
                    />
                    {tab.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      </div>
    </div>
  );
}
