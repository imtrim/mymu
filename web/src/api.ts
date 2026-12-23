export type Role = "admin" | "uploader" | "listener";

export type RoleRecord = {
  id: string;
  name: string;
  color: number | null;
  position: number;
  permissions: number;
  is_everyone: boolean;
  member_count: number;
};

export type LibraryAccess = {
  id: string;
  name: string;
  permissions: number;
};

export type User = {
  id: string;
  username: string;
  role: Role;
  roles: RoleRecord[];
  permissions: number;
  libraries: LibraryAccess[];
};

export type PermissionInfo = {
  bit: number;
  key: string;
  label: string;
  group: string;
};

export type PermissionOverwrite = {
  resource_type: "library" | "playlist";
  resource_id: string;
  target_type: "role" | "user";
  target_id: string;
  allow: number;
  deny: number;
};

export type AuditRecord = {
  id: string;
  actor: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  changes: Record<string, unknown>;
  created_at: string;
};

export type ArtistDetail = {
  id: string;
  name: string;
  artwork_id: string | null;
  albums: Album[];
};

export type Genre = {
  id: string;
  name: string;
  track_count: number;
};

export type Artist = {
  id: string;
  name: string;
  artwork_id?: string | null;
  album_count: number;
  track_count: number;
};

export type Album = {
  id: string;
  title: string;
  year: number;
  album_artist_id: string;
  album_artist: string;
  artwork_id: string | null;
  track_count: number;
  duration_ms: number;
};

export type Track = {
  id: string;
  title: string;
  disc_no: number;
  track_no: number;
  duration_ms: number | null;
  artist: string | null;
  album_id: string | null;
  album: string | null;
  album_artist: string | null;
  album_artist_id: string | null;
  album_year: number | null;
  file_key: string;
  file_etag?: string;
  size: number;
  format: string | null;
  library_id: string;
  uploaded_by: string | null;
};

export type AdminStats = {
  users: number;
  libraries: number;
  tracks: number;
  albums: number;
  artists: number;
  media_bytes: number;
};

export type ScanRunRecord = {
  id: string;
  library_id: string;
  library_name: string;
  mode: string;
  status: string;
  counters: Record<string, number>;
  error: string | null;
  started_at: string;
  finished_at: string | null;
};

export type UploadRecord = {
  id: string;
  filename: string;
  size: number;
  offset: number;
  status: string;
  error: string | null;
  updated_at: string;
};

export type LyricsResponse = {
  source: "embedded" | "lrclib" | "none";
  synced: boolean;
  instrumental: boolean;
  lyrics: string | null;
};

export type HistoryEntry = Track & {
  played_at: string;
};

export type AlbumDetail = Album & {
  tracks: Track[];
};

export type SearchResults = {
  artists: Artist[];
  albums: Album[];
  tracks: Track[];
};

export type Playlist = {
  id: string;
  name: string;
  description: string;
  owner: string;
  is_public: boolean;
  song_count: number;
  duration_ms: number;
};

export type PlaylistDetail = {
  playlist: Playlist;
  tracks: Track[];
  positions: number[];
  hidden_count: number;
  permissions: number;
};

export type Favorites = {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
};

export type ServiceStatus = {
  worker: boolean;
  transcoder: boolean;
};

export type Storage = {
  id: string;
  name: string;
  kind: string;
  access: string;
  status: string;
  config: Record<string, unknown>;
};

export type Library = {
  id: string;
  name: string;
  storage_id: string;
  root_prefix: string;
  is_import_target: boolean;
};

export type AdminUser = {
  id: string;
  username: string;
  role: Role;
  is_active: boolean;
  roles: RoleRecord[];
};

export type SubsonicCredentials = {
  username: string;
  password: string;
};

export type ApiToken = {
  id: string;
  name: string;
  expires_at: string | null;
  created_at: string;
  last_used_at: string | null;
};

export type CreatedToken = {
  id: string;
  name: string;
  token: string;
};

export type SessionInfo = {
  id: string;
  client_name: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  current: boolean;
};

export type SetupStatus = {
  required: boolean;
  token_required: boolean;
};

export type FailedJob = {
  seq: number;
  kind: string;
  error: string;
  attempts: number;
  failed_at: number;
};

export type QueueOverview = {
  queues: { name: string; pending: number; in_progress: number }[];
  failed: FailedJob[];
};

export type RenditionStatus = "ready" | "queued" | "failed" | "stale" | "missing";

export type RenditionList = {
  presets: { id: string; label: string; status: RenditionStatus }[];
};

export type TagChanges = {
  title?: string;
  artist?: string;
  album_artist?: string;
  album?: string;
  year?: number;
  track_no?: number;
  disc_no?: number;
  genres?: string[];
  lookup?: boolean;
};

export type ServerSettings = {
  metadata_lookup: boolean;
  album_choice: "latest" | "keep";
  organize_files: boolean;
  artist_photos: boolean;
};

export type TagEdit = {
  id: string;
  user_id: string;
  track_ids: string[];
  changes: TagChanges;
  artwork_mime: string | null;
  status: string;
  error: string | null;
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") {
      throw caught;
    }
    throw new ApiError(0, "Can't reach the server");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    const message = body?.error || response.statusText || `Server error (${response.status})`;
    if (response.status === 401 && (!path.startsWith("/api/v1/auth/") || path === "/api/v1/auth/me")) {
      unauthorizedHandler?.();
    }
    throw new ApiError(response.status, message);
  }

  return response;
}

const ARTWORK_VERSION = 2;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
  const text = response.status === 204 ? "" : await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export type Page<T> = {
  items: T;
  total: number;
};

async function requestPage<T>(path: string): Promise<Page<T>> {
  const response = await send(path);
  return {
    items: (await response.json()) as T,
    total: Number(response.headers.get("X-Total-Count") ?? 0),
  };
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function patch<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

function put(path: string): Promise<void> {
  return request<void>(path, { method: "PUT" });
}

function remove(path: string): Promise<void> {
  return request<void>(path, { method: "DELETE" });
}

export const api = {
  setupStatus: () => request<SetupStatus>("/api/v1/auth/setup"),
  setup: (username: string, password: string, setupToken: string) =>
    post<User>("/api/v1/auth/setup", {
      username,
      password,
      setup_token: setupToken,
    }),
  login: (username: string, password: string) =>
    post<User>("/api/v1/auth/login", { username, password }),
  logout: () => post<void>("/api/v1/auth/logout"),
  me: () => request<User>("/api/v1/auth/me"),
  uploads: () => request<UploadRecord[]>("/api/v1/uploads"),
  subsonicCredentials: () => request<SubsonicCredentials>("/api/v1/auth/subsonic"),
  rotateSubsonic: () => post<SubsonicCredentials>("/api/v1/auth/subsonic/rotate"),
  changePassword: (body: { current_password: string; new_password: string }) =>
    post<void>("/api/v1/auth/password", body),
  sessions: () => request<SessionInfo[]>("/api/v1/auth/sessions"),
  deleteOtherSessions: () => remove("/api/v1/auth/sessions"),
  deleteSession: (id: string) => remove(`/api/v1/auth/sessions/${id}`),
  tokens: () => request<ApiToken[]>("/api/v1/auth/tokens"),
  createToken: (body: { name: string; expires_in_days?: number }) =>
    post<CreatedToken>("/api/v1/auth/tokens", body),
  deleteToken: (id: string) => remove(`/api/v1/auth/tokens/${id}`),

  status: () => request<ServiceStatus>("/api/v1/status"),
  libraries: () => request<Library[]>("/api/v1/libraries"),
  artists: () => request<Artist[]>("/api/v1/artists"),
  artistsPage: (params: { limit: number; offset: number; libraryId?: string }) => {
    const query = new URLSearchParams({
      limit: String(params.limit),
      offset: String(params.offset),
    });
    if (params.libraryId) query.set("library_id", params.libraryId);
    return requestPage<Artist[]>(`/api/v1/artists?${query.toString()}`);
  },
  creditNames: (query: string, role = "producer") =>
    request<string[]>(`/api/v1/credits?${new URLSearchParams(query ? { role, q: query } : { role }).toString()}`),
  artist: (artistId: string) =>
    request<ArtistDetail>(`/api/v1/artists/${artistId}`),
  artistArtworkUrl: (artistId: string, version?: string | number | null, size?: number) =>
    `/api/v1/artists/${artistId}/artwork?v=${version ?? ARTWORK_VERSION}${size ? `&size=${size}` : ""}`,
  setArtistArtwork: (artistId: string, body: { artwork_base64: string; artwork_mime: string }) =>
    request<void>(`/api/v1/artists/${artistId}/artwork`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  findArtistArtwork: (artistId: string) =>
    request<void>(`/api/v1/artists/${artistId}/artwork/lookup`, { method: "POST" }),
  artistTracks: (artistId: string) =>
    request<Track[]>(`/api/v1/artists/${artistId}/tracks`),
  albums: (artistId?: string) =>
    request<Album[]>(
      `/api/v1/albums${artistId ? `?artist_id=${encodeURIComponent(artistId)}` : ""}`,
    ),
  albumsPage: (params: {
    limit: number;
    offset: number;
    sort: string;
    artistId?: string;
    libraryId?: string;
  }) => {
    const query = new URLSearchParams({
      limit: String(params.limit),
      offset: String(params.offset),
      sort: params.sort,
    });
    if (params.artistId) {
      query.set("artist_id", params.artistId);
    }
    if (params.libraryId) {
      query.set("library_id", params.libraryId);
    }
    return requestPage<Album[]>(`/api/v1/albums?${query.toString()}`);
  },
  tracksPage: (params: {
    limit: number;
    offset: number;
    libraryId?: string;
    genreId?: string;
    missingArtwork?: boolean;
    missingYear?: boolean;
    mine?: boolean;
  }) => {
    const query = new URLSearchParams({
      limit: String(params.limit),
      offset: String(params.offset),
    });
    if (params.libraryId) query.set("library_id", params.libraryId);
    if (params.genreId) query.set("genre_id", params.genreId);
    if (params.missingArtwork) query.set("missing_artwork", "true");
    if (params.missingYear) query.set("missing_year", "true");
    if (params.mine) query.set("mine", "true");
    return requestPage<Track[]>(`/api/v1/tracks?${query.toString()}`);
  },
  genres: (libraryId?: string) =>
    request<Genre[]>(
      `/api/v1/genres${libraryId ? `?library_id=${encodeURIComponent(libraryId)}` : ""}`,
    ),
  track: (id: string) => request<Track>(`/api/v1/tracks/${id}`),
  lookupTracks: (ids: string[]) => post<{ tracks: Track[] }>("/api/v1/tracks/lookup", { ids }),
  album: (id: string) => request<AlbumDetail>(`/api/v1/albums/${id}`),
  albumZipUrl: (id: string) => `/api/v1/albums/${id}/download`,
  history: () => request<HistoryEntry[]>("/api/v1/history"),
  trackLyrics: (trackId: string) =>
    request<LyricsResponse>(`/api/v1/tracks/${trackId}/lyrics`),
  scrobble: (trackId: string) =>
    post<void>(`/api/v1/tracks/${trackId}/scrobble`),
  search: (query: string | URLSearchParams) =>
    request<SearchResults>(
      `/api/v1/search?${typeof query === "string" ? new URLSearchParams({ q: query }).toString() : query.toString()}`,
    ),

  playlists: () => request<Playlist[]>("/api/v1/playlists"),
  playlist: (id: string) => request<PlaylistDetail>(`/api/v1/playlists/${id}`),
  createPlaylist: (name: string, description?: string) =>
    post<PlaylistDetail>("/api/v1/playlists", { name, description }),
  updatePlaylist: (
    id: string,
    body: { name?: string; description?: string; is_public?: boolean },
  ) => patch<PlaylistDetail>(`/api/v1/playlists/${id}`, body),
  playlistM3uUrl: (id: string) => `/api/v1/playlists/${id}/m3u`,
  deletePlaylist: (id: string) => remove(`/api/v1/playlists/${id}`),
  reorderPlaylist: (id: string, positions: number[]) =>
    request<void>(`/api/v1/playlists/${id}/order`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ positions }),
    }),
  addToPlaylist: (id: string, trackId: string) =>
    post<PlaylistDetail>(`/api/v1/playlists/${id}/tracks`, { track_id: trackId }),
  removeFromPlaylist: (id: string, positions: number[]) =>
    post<unknown>(`/api/v1/playlists/${id}/tracks/remove`, { positions }),

  favorites: () => request<Favorites>("/api/v1/favorites"),
  starTrack: (id: string) => put(`/api/v1/tracks/${id}/star`),
  unstarTrack: (id: string) => remove(`/api/v1/tracks/${id}/star`),
  starAlbum: (id: string) => put(`/api/v1/albums/${id}/star`),
  unstarAlbum: (id: string) => remove(`/api/v1/albums/${id}/star`),
  starArtist: (id: string) => put(`/api/v1/artists/${id}/star`),
  unstarArtist: (id: string) => remove(`/api/v1/artists/${id}/star`),

  streamUrl: (trackId: string, quality?: string, version?: string) => {
    const params = new URLSearchParams();
    if (quality && quality !== "original") {
      params.set("quality", quality);
    }
    if (version) {
      params.set("v", version);
    }
    const query = params.toString();
    return query ? `/api/v1/stream/${trackId}?${query}` : `/api/v1/stream/${trackId}`;
  },
  renditions: (trackId: string) => request<RenditionList>(`/api/v1/tracks/${trackId}/renditions`),
  requestRendition: (trackId: string, preset: string) =>
    post<{ ready: boolean }>(`/api/v1/tracks/${trackId}/renditions/${encodeURIComponent(preset)}`),
  downloadUrl: (trackId: string) => `/api/v1/download/${trackId}`,
  artworkUrl: (albumId: string, size?: number) =>
    `/api/v1/artwork/${albumId}?v=${ARTWORK_VERSION}${size ? `&size=${size}` : ""}`,

  roles: () => request<RoleRecord[]>("/api/v1/roles"),
  permissionCatalog: () => request<PermissionInfo[]>("/api/v1/permissions"),
  createRole: (body: { name: string; color?: number | null; permissions: number }) =>
    post<RoleRecord>("/api/v1/roles", body),
  updateRole: (
    id: string,
    body: { name?: string; color?: number | null; permissions?: number },
  ) => patch<RoleRecord>(`/api/v1/roles/${id}`, body),
  deleteRole: (id: string) => remove(`/api/v1/roles/${id}`),
  assignRole: (userId: string, roleId: string) =>
    request<void>(`/api/v1/users/${userId}/roles/${roleId}`, { method: "PUT" }),
  unassignRole: (userId: string, roleId: string) =>
    remove(`/api/v1/users/${userId}/roles/${roleId}`),
  availableRoles: () =>
    request<{ id: string; name: string; color: number | null; is_everyone: boolean }[]>(
      "/api/v1/roles/available",
    ),
  availableUsers: () => request<{ id: string; username: string }[]>("/api/v1/users/available"),
  auditLog: () => request<AuditRecord[]>("/api/v1/audit-log"),
  libraryPermissions: (id: string) =>
    request<PermissionOverwrite[]>(`/api/v1/libraries/${id}/permissions`),
  setLibraryPermission: (
    id: string,
    targetType: "role" | "user",
    targetId: string,
    body: { allow: number; deny: number },
  ) =>
    request<PermissionOverwrite>(
      `/api/v1/libraries/${id}/permissions/${targetType}/${targetId}`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  deleteLibraryPermission: (id: string, targetType: "role" | "user", targetId: string) =>
    remove(`/api/v1/libraries/${id}/permissions/${targetType}/${targetId}`),
  playlistPermissions: (id: string) =>
    request<PermissionOverwrite[]>(`/api/v1/playlists/${id}/permissions`),
  setPlaylistPermission: (
    id: string,
    targetType: "role" | "user",
    targetId: string,
    body: { allow: number; deny: number },
  ) =>
    request<PermissionOverwrite>(
      `/api/v1/playlists/${id}/permissions/${targetType}/${targetId}`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  deletePlaylistPermission: (id: string, targetType: "role" | "user", targetId: string) =>
    remove(`/api/v1/playlists/${id}/permissions/${targetType}/${targetId}`),
  admin: {
    stats: () => request<AdminStats>("/api/v1/admin/stats"),
    scan: () => post<{ queued: boolean }>("/api/v1/admin/scan"),
    storages: () => request<Storage[]>("/api/v1/admin/storages"),
    createStorage: (body: {
      name: string;
      kind: string;
      access: string;
      config: Record<string, unknown>;
    }) => post<Storage>("/api/v1/admin/storages", body),
    deleteStorage: (id: string) => remove(`/api/v1/admin/storages/${id}`),
    libraries: () => request<Library[]>("/api/v1/admin/libraries"),
    createLibrary: (body: {
      name: string;
      storage_id: string;
      root_prefix?: string;
      is_import_target?: boolean;
      access?: { everyone: boolean; roles: string[]; users: string[] };
    }) => post<Library>("/api/v1/admin/libraries", body),
    deleteLibrary: (id: string) => remove(`/api/v1/admin/libraries/${id}`),
    users: () => request<AdminUser[]>("/api/v1/admin/users"),
    createUser: (body: { username: string; password: string; role: Role }) =>
      post<AdminUser>("/api/v1/admin/users", body),
    updateUser: (
      id: string,
      body: { role?: Role; is_active?: boolean; password?: string },
    ) => patch<AdminUser>(`/api/v1/admin/users/${id}`, body),
    deleteUser: (id: string) => remove(`/api/v1/admin/users/${id}`),
    jobs: () => request<QueueOverview>("/api/v1/admin/jobs"),
    retryJob: (seq: number) => post<void>(`/api/v1/admin/jobs/${seq}/retry`),
    settings: () => request<ServerSettings>("/api/v1/admin/settings"),
    saveSettings: (body: ServerSettings) =>
      request<ServerSettings>("/api/v1/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    tagEdits: () => request<TagEdit[]>("/api/v1/admin/tag-edits"),
    createTagEdit: (body: {
      track_ids: string[];
      changes: TagChanges;
      artwork_base64?: string;
      artwork_mime?: string;
    }) => post<TagEdit>("/api/v1/admin/tag-edits", body),
  },
};
