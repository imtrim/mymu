import {
  ChevronLeft,
  ChevronRight,
  Heart,
  History,
  Home,
  Library,
  LogOut,
  Music2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  Tags,
  Upload,
  User,
  RotateCw,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/api";
import { useAuth } from "@/auth";
import { MobileDock } from "@/components/MobileDock";
import { Player } from "@/components/Player";
import { NavItem } from "@/components/ui/nav-item";
import { can, canAnyLibrary, canManageServer, P } from "@/permissions";
import { PageChromeProvider } from "@/pageChrome";
import { ThemeToggle } from "@/theme";
import { cn } from "@/lib/utils";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Skeleton } from "@/components/ui/skeleton";
import { qk, queryClient, usePlaylists } from "@/queries";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { checkForUpdate } from "@/lib/appUpdate";
import { useToast } from "@/toast";
import { albumsLabel } from "@/lib/plural";

const primaryNav = [
  { to: "/", label: "Главная", icon: Home, end: true },
  { to: "/search", label: "Поиск", icon: Search },
  { to: "/library", label: "Библиотека", icon: Library },
  { to: "/favorites", label: "Избранное", icon: Heart },
  { to: "/history", label: "История", icon: History },
];

const sectionLabels: Record<string, string> = {
  home: "Главная",
  search: "Поиск",
  library: "Библиотека",
  favorites: "Избранное",
  history: "История",
  playlists: "Плейлисты",
  artists: "Исполнитель",
  albums: "Альбом",
  profile: "Профиль",
  upload: "Загрузка",
  admin: "Управление",
};

function sectionLabel(pathname: string) {
  if (pathname === "/admin/roles") return "Роли";
  if (pathname === "/admin/tags") return "Теги";
  return sectionLabels[pathname.split("/")[1] || "home"] ?? "Music Cloud";
}

function parentPath(pathname: string, search: string) {
  if (pathname === "/" || pathname === "/search" || pathname === "/favorites") return null;
  if (pathname === "/library") return new URLSearchParams(search).get("view") ? "/library" : null;
  if (pathname === "/admin") return "/profile";
  if (pathname.startsWith("/admin/")) return "/admin";
  if (pathname === "/profile") return "/";
  return "/library";
}

function SearchSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {title}
      </p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function SearchLink({
  to,
  title,
  subtitle,
  onClick,
}: {
  to: string;
  title: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 transition-colors hover:bg-foreground/[0.06]"
    >
      <span className="min-w-0 truncate">{title}</span>
      <span className="shrink-0 truncate text-xs text-muted-foreground">{subtitle}</span>
    </Link>
  );
}

const PULL_ROUTES = /^\/(library|search|favorites|history|playlists(\/[^/]+)?|albums\/[^/]+|artists\/[^/]+)?$/;

function RouteSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Загрузка">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-40 w-full rounded-2xl" />
      <Skeleton className="h-40 w-full rounded-2xl" />
    </div>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("mc-sidebar-collapsed") === "1",
  );
  const [accountOpen, setAccountOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchValue, setSearchValue] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const playlists = (usePlaylists().data ?? []).slice(0, 8);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [compact, setCompact] = useState(false);
  const lastScroll = useRef(0);
  const chrome = useMemo(() => ({ setTitle: setPageTitle }), []);
  const parent = parentPath(location.pathname, location.search);
  const barTitle = pageTitle ?? sectionLabel(location.pathname);

  const canUpload = canAnyLibrary(user, P.LIBRARY_UPLOAD);
  const canManage = canManageServer(user);
  const canRoles = can(user, P.MANAGE_ROLES);
  const canTags =
    canAnyLibrary(user, P.LIBRARY_EDIT_TAGS) || canAnyLibrary(user, P.LIBRARY_UPLOAD);

  useEffect(() => {
    mainRef.current?.scrollTo(0, 0);
    lastScroll.current = 0;
    setScrolled(false);
    setCompact(false);
    document.title = `${sectionLabel(location.pathname)} · Music Cloud`;
  }, [location.pathname, location.search]);

  const pullEnabled = PULL_ROUTES.test(location.pathname);
  const {
    pull,
    refreshing,
    progress: pullProgress,
  } = usePullToRefresh(mainRef, contentRef, pullEnabled, async () => {
    const [, update] = await Promise.all([queryClient.invalidateQueries(), checkForUpdate()]);
    if (update === "pending") {
      toast("Доступна новая версия — обновится после паузы");
    }
  });

  const onMainScroll = () => {
    const y = mainRef.current?.scrollTop ?? 0;
    setScrolled(y > 44);
    const delta = y - lastScroll.current;
    if (y < 80) {
      setCompact(false);
      lastScroll.current = y;
    } else if (delta > 10) {
      setCompact(true);
      lastScroll.current = y;
    } else if (delta < -10) {
      setCompact(false);
      lastScroll.current = y;
    }
  };

  const goBack = () => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) {
      navigate(-1);
    } else if (parent) {
      navigate(parent);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!accountOpen) {
      return;
    }
    const onPointer = (event: PointerEvent) => {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [accountOpen]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, []);

  useEffect(() => {
    setSearchValue(new URLSearchParams(location.search).get("q") ?? "");
  }, [location.search]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchValue.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchValue]);

  const searchEnabled = debouncedSearch.length >= 2 && searchValue.trim().length >= 2;
  const searchQuery = useQuery({
    queryKey: qk.search(debouncedSearch),
    queryFn: () => api.search(debouncedSearch),
    enabled: searchEnabled,
    placeholderData: keepPreviousData,
  });
  const searchResults = searchEnabled ? (searchQuery.data ?? null) : null;
  const searchBusy = searchEnabled && searchQuery.isFetching;

  const signOut = async () => {
    await logout();
    navigate("/login");
  };

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    const value = searchValue.trim();
    if (value) {
      setSearchOpen(false);
      navigate(`/search?q=${encodeURIComponent(value)}`);
    }
  };

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      localStorage.setItem("mc-sidebar-collapsed", current ? "0" : "1");
      return !current;
    });
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)]">
      <div className="flex min-h-0 flex-1">
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-border/50 bg-background px-3 py-4 transition-[width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] md:flex",
            collapsed ? "w-[72px]" : "w-64",
          )}
        >
          <div className={cn("flex items-center", collapsed ? "justify-center" : "gap-2 px-1.5")}>
            <Link
              to="/"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-foreground text-background"
              aria-label="Music Cloud"
            >
              <Music2 className="h-4 w-4" />
            </Link>
            {!collapsed && (
              <span className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
                Music Cloud
              </span>
            )}
            {!collapsed && (
              <button
                type="button"
                onClick={toggleCollapsed}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Свернуть меню"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )}
          </div>

          {collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              className="mx-auto mt-2 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Развернуть меню"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <nav className="mt-4 space-y-0.5">
            {primaryNav.map((item) => (
              <NavItem
                key={item.to}
                to={item.to}
                label={item.label}
                icon={item.icon}
                end={item.end}
                collapsed={collapsed}
              />
            ))}
          </nav>

          {!collapsed && playlists.length > 0 && (
            <div className="mt-5 min-h-0">
              <div className="flex items-center justify-between px-2.5">
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Плейлисты
                </p>
                <Link to="/playlists" className="text-[11px] text-muted-foreground hover:text-foreground">
                  Все
                </Link>
              </div>
              <div className="mt-1 space-y-0.5">
                {playlists.map((playlist) => (
                  <NavLink
                    key={playlist.id}
                    to={`/playlists/${playlist.id}`}
                    className={({ isActive }) =>
                      cn(
                        "block truncate rounded-xl px-3 py-1.5 text-sm transition-colors",
                        isActive
                          ? "bg-muted font-medium text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )
                    }
                  >
                    {playlist.name}
                  </NavLink>
                ))}
              </div>
            </div>
          )}

          {(canUpload || canManage || canRoles || canTags) && (
            <div className="mt-auto space-y-0.5 border-t border-border pt-3">
              {!collapsed && (
                <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  Управление
                </p>
              )}
              {canUpload && (
                <NavItem to="/upload" label="Загрузка" icon={Upload} collapsed={collapsed} />
              )}
              {canTags && <NavItem to="/admin/tags" label="Теги" icon={Tags} collapsed={collapsed} />}
              {canRoles && (
                <NavItem to="/admin/roles" label="Роли" icon={ShieldCheck} collapsed={collapsed} />
              )}
              {canManage && (
                <NavItem to="/admin" label="Управление" icon={Settings} collapsed={collapsed} end />
              )}
            </div>
          )}

          <div className={cn("relative", (canUpload || canManage || canRoles || canTags) ? "mt-2" : "mt-auto")} ref={accountRef}>
            <button
              type="button"
              onClick={() => setAccountOpen((current) => !current)}
              className={cn(
                "flex w-full items-center rounded-md py-2 transition-colors hover:bg-muted",
                collapsed ? "justify-center" : "gap-2.5 px-2",
              )}
              aria-expanded={accountOpen}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                {user?.username.slice(0, 1).toUpperCase()}
              </span>
              {!collapsed && (
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-medium">{user?.username}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {user?.roles[0]?.name ?? "Слушатель"}
                  </span>
                </span>
              )}
            </button>

            {accountOpen && (
              <div className="absolute bottom-full left-0 z-40 mb-2 w-56 rounded-2xl border border-border/60 bg-popover/95 p-1.5 shadow-2xl backdrop-blur-2xl animate-scale-in">
                <Link
                  to="/profile"
                  onClick={() => setAccountOpen(false)}
                  className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm hover:bg-muted"
                >
                  <User className="h-4 w-4" />
                  Профиль
                </Link>
                <div className="flex items-center justify-between rounded-md px-2.5 py-2 text-sm">
                  <span>Тема</span>
                  <ThemeToggle />
                </div>
                {canManage && (
                  <Link
                    to="/admin"
                    onClick={() => setAccountOpen(false)}
                    className="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm hover:bg-muted"
                  >
                    <Settings className="h-4 w-4" />
                    Управление
                  </Link>
                )}
                <div className="my-1 h-px bg-border" />
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <LogOut className="h-4 w-4" />
                  Выйти
                </button>
              </div>
            )}
          </div>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <header
            className={cn(
              "absolute inset-x-0 top-0 z-30 hidden h-16 items-center gap-3 border-b px-8 transition-[background-color,border-color] duration-300 md:flex",
              scrolled
                ? "border-border/50 bg-background/75 backdrop-blur-2xl backdrop-saturate-150"
                : "border-transparent bg-transparent",
            )}
          >
            <Link to="/" className="flex items-center gap-2 md:hidden" aria-label="Music Cloud">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-foreground text-background">
                <Music2 className="h-4 w-4" />
              </span>
            </Link>

            <div className="hidden items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground transition hover:bg-foreground/[0.12] hover:text-foreground active:scale-90"
                aria-label="Назад"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => navigate(1)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground transition hover:bg-foreground/[0.12] hover:text-foreground active:scale-90"
                aria-label="Вперёд"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div ref={searchBoxRef} className="relative min-w-0 flex-1 sm:max-w-md">
              <form onSubmit={submitSearch} className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  ref={searchRef}
                  value={searchValue}
                  onChange={(event) => {
                    setSearchValue(event.target.value);
                    setSearchOpen(true);
                  }}
                  onFocus={() => setSearchOpen(true)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSearchOpen(false);
                    }
                  }}
                  placeholder="Поиск"
                  className="h-10 w-full rounded-full border border-transparent bg-foreground/[0.06] pl-10 pr-16 text-sm outline-none transition placeholder:text-muted-foreground focus:border-foreground/20 focus:bg-background focus:ring-4 focus:ring-foreground/5"
                />
                <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">
                  Ctrl K
                </kbd>
              </form>

              {searchOpen && searchValue.trim().length >= 2 && (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 max-h-96 overflow-y-auto rounded-2xl border border-border/60 bg-popover/95 p-2 text-sm shadow-2xl backdrop-blur-2xl animate-scale-in">
                  {searchBusy && !searchResults ? (
                    <p className="px-2 py-3 text-muted-foreground">Ищем…</p>
                  ) : !searchResults ||
                    (searchResults.artists.length === 0 &&
                      searchResults.albums.length === 0 &&
                      searchResults.tracks.length === 0) ? (
                    <p className="px-2 py-3 text-muted-foreground">Ничего не найдено</p>
                  ) : (
                    <div className="space-y-2">
                      {searchResults.artists.length > 0 && (
                        <SearchSection title="Исполнители">
                          {searchResults.artists.slice(0, 3).map((artist) => (
                            <SearchLink
                              key={artist.id}
                              to={`/artists/${artist.id}`}
                              title={artist.name}
                              subtitle={albumsLabel(artist.album_count)}
                              onClick={() => setSearchOpen(false)}
                            />
                          ))}
                        </SearchSection>
                      )}
                      {searchResults.albums.length > 0 && (
                        <SearchSection title="Альбомы">
                          {searchResults.albums.slice(0, 3).map((album) => (
                            <SearchLink
                              key={album.id}
                              to={`/albums/${album.id}`}
                              title={album.title}
                              subtitle={album.album_artist}
                              onClick={() => setSearchOpen(false)}
                            />
                          ))}
                        </SearchSection>
                      )}
                      {searchResults.tracks.length > 0 && (
                        <SearchSection title="Треки">
                          {searchResults.tracks.slice(0, 5).map((track) => (
                            <SearchLink
                              key={track.id}
                              to={track.album_id ? `/albums/${track.album_id}` : "/search"}
                              title={track.title}
                              subtitle={track.artist ?? track.album ?? ""}
                              onClick={() => setSearchOpen(false)}
                            />
                          ))}
                        </SearchSection>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <Link
              to="/profile"
              className="ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-foreground/[0.08] text-sm font-semibold transition hover:bg-foreground/[0.14] active:scale-90"
              aria-label="Профиль"
            >
              {user?.username.slice(0, 1).toUpperCase()}
            </Link>
          </header>

          <div className="pointer-events-none fixed inset-x-0 top-0 z-30 md:hidden">
            <div
              className={cn(
                "absolute inset-0 border-b border-border/50 bg-background/75 backdrop-blur-xl backdrop-saturate-150 transition-opacity duration-200",
                scrolled ? "opacity-100" : "opacity-0",
              )}
            />
            <div className="relative flex h-[calc(2.75rem+env(safe-area-inset-top))] items-end px-3 pb-1">
              {parent && (
                <button
                  type="button"
                  onClick={goBack}
                  className={cn(
                    "pointer-events-auto flex h-9 w-9 items-center justify-center rounded-full text-foreground transition",
                    !scrolled && "mc-glass",
                  )}
                  aria-label="Назад"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
              )}
              <p
                className={cn(
                  "absolute inset-x-16 bottom-2.5 truncate text-center text-[17px] font-semibold transition-opacity duration-200",
                  scrolled ? "opacity-100" : "opacity-0",
                )}
              >
                {barTitle}
              </p>
            </div>
          </div>

          <main ref={mainRef} onScroll={onMainScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
            {pullEnabled && (
              <div className="pointer-events-none sticky top-0 z-20 h-0 md:hidden" aria-hidden={!refreshing}>
                <div
                  className={cn(
                    "mc-glass absolute left-1/2 flex h-9 w-9 -translate-x-1/2 items-center justify-center rounded-full",
                    pull === 0 && "opacity-0",
                  )}
                  style={{
                    top: `${Math.max(0, pull / 2 - 18) + (parent ? 40 : 4)}px`,
                    opacity: refreshing ? 1 : pullProgress,
                  }}
                  role={refreshing ? "status" : undefined}
                  aria-label={refreshing ? "Обновляем" : undefined}
                >
                  <RotateCw
                    className={cn("h-4 w-4", refreshing && "animate-spin")}
                    style={refreshing ? undefined : { transform: `rotate(${pullProgress * 300}deg)` }}
                  />
                </div>
              </div>
            )}
            <div
              ref={contentRef}
              className={cn(
                "mx-auto w-full max-w-[1400px] px-4 pb-[calc(9.5rem+env(safe-area-inset-bottom))] md:px-8 md:pb-32 md:pt-24",
                parent ? "pt-12" : "pt-3",
              )}
            >
              <PageChromeProvider value={chrome}>
                <ErrorBoundary resetKey={location.pathname}>
                  <Suspense fallback={<RouteSkeleton />}>
                    <div key={location.pathname} className="animate-page-in">
                      <Outlet />
                    </div>
                  </Suspense>
                </ErrorBoundary>
              </PageChromeProvider>
            </div>
          </main>

          <Player />
        </div>
      </div>

      <MobileDock compact={compact} onExpand={() => setCompact(false)} />
    </div>
  );
}
