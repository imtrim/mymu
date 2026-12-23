const palette = ["#7c3aed", "#db2777", "#0891b2", "#ca8a04", "#16a34a", "#dc2626", "#2563eb", "#9333ea"];

const artists = Array.from({ length: 8 }, (_, index) => ({
  id: `ar${index}`,
  name: ["Ken Carson", "Arctic Monkeys", "Daft Punk", "The Cure", "Billie Eilish", "Radiohead", "Kendrick Lamar", "Massive Attack"][index],
  album_count: 1 + (index % 3),
  track_count: 8 + index,
}));

const albumTitles = [
  "A Great Chaos", "AM", "Random Access Memories", "Disintegration", "Hit Me Hard and Soft",
  "In Rainbows", "Good Kid, M.A.A.D City", "Mezzanine", "X", "Bordeaux", "Discovery", "Kiss Me, Kiss Me, Kiss Me",
];

const albums = albumTitles.map((title, index) => {
  const artist = artists[index % artists.length];
  return {
    id: `al${index}`,
    title,
    year: 1988 + index * 3,
    album_artist_id: artist.id,
    album_artist: artist.name,
    artwork_id: index === 11 ? null : `aw${index}`,
    track_count: 10,
    duration_ms: 2_400_000,
  };
});

const trackTitles = [
  "Overseas", "Hardcore", "Jennifer's Body", "Fighting My Demons", "Paranoid", "Succubus",
  "Lucky Star", "Like This", "Me N My Kup", "Nevermind", "Off The Meter", "Pots N Pans",
];

function makeTrack(album, number) {
  const artist = artists.find((item) => item.id === album.album_artist_id);
  return {
    id: `${album.id}-t${number}`,
    title: trackTitles[(number - 1) % trackTitles.length] + (number > 12 ? ` ${number}` : ""),
    disc_no: 1,
    track_no: number,
    duration_ms: 120_000 + number * 13_000,
    artist: artist.name,
    album_id: album.id,
    album: album.title,
    album_artist: artist.name,
    album_artist_id: artist.id,
    album_year: album.year,
    file_key: `${album.id}/${number}.flac`,
    size: 30_000_000,
    format: "flac",
    library_id: "lib1",
    uploaded_by: "u1",
  };
}

const albumTracks = Object.fromEntries(
  albums.map((album) => [album.id, Array.from({ length: 10 }, (_, index) => makeTrack(album, index + 1))]),
);
const allTracks = Object.values(albumTracks).flat();

const playlists = [
  { id: "pl0", name: "Road trip", description: "", owner: "admin", is_public: true, song_count: 24, duration_ms: 5_000_000 },
  { id: "pl1", name: "Late night", description: "Quiet stuff", owner: "admin", is_public: false, song_count: 12, duration_ms: 2_500_000 },
  { id: "pl2", name: "A very long playlist name to check how text wrapping works", description: "", owner: "admin", is_public: false, song_count: 3, duration_ms: 600_000 },
];

const user = {
  id: "u1",
  username: "admin",
  role: "admin",
  roles: [{ id: "r1", name: "Administrator", color: null, position: 1, permissions: 1, is_everyone: false, member_count: 1 }],
  permissions: 1,
  libraries: [{ id: "lib1", name: "Music", permissions: 0xffffff }],
};

const lyrics = {
  source: "embedded",
  synced: true,
  instrumental: false,
  lyrics: [
    "[00:00.00](AM)",
    "[00:02.00]50K, 50K",
    "[00:04.00]50K, 50K, 50K, 50K",
    "[00:06.00]50K, 50K, 50K, 50K",
    "[00:08.00]Second line of the verse",
  ].join("\n"),
};

export function artworkSvg(id) {
  const index = Math.abs([...id].reduce((sum, char) => sum + char.charCodeAt(0), 0)) % palette.length;
  const color = palette[index];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#111"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><circle cx="210" cy="90" r="50" fill="#fff" fill-opacity="0.25"/></svg>`;
}

export function respond(pathname, searchParams) {
  const page = (items) => {
    const limit = Number(searchParams.get("limit") ?? items.length);
    const offset = Number(searchParams.get("offset") ?? 0);
    return { body: items.slice(offset, offset + limit), total: items.length };
  };
  const routes = [
    [/^\/api\/v1\/auth\/me$/, () => ({ body: user })],
    [/^\/api\/v1\/auth\/setup$/, () => ({ body: { required: false, token_required: false } })],
    [/^\/api\/v1\/auth\/subsonic$/, () => ({ body: { username: "admin", password: "c2c6b0f1f0e94a3b8d1e7a7c4f5e6d7c8b9a0f1e2d3c4b5a" } })],
    [/^\/api\/v1\/auth\/sessions$/, () => ({ body: [{ id: "s1", client_name: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1", created_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-14T10:00:00Z", expires_at: "2027-01-14T10:00:00Z", current: true }] })],
    [/^\/api\/v1\/auth\/tokens$/, () => ({ body: [{ id: "t1", name: "home-assistant-integration-token-with-a-long-name", expires_at: null, created_at: "2026-12-01T10:00:00Z", last_used_at: "2026-12-14T10:00:00Z" }] })],
    [/^\/api\/v1\/status$/, () => ({ body: { worker: true, transcoder: true } })],
    [/^\/api\/v1\/libraries$/, () => ({ body: [{ id: "lib1", name: "Music", storage_id: "st1", root_prefix: "", is_import_target: true }] })],
    [/^\/api\/v1\/uploads$/, () => ({ body: [{ id: "up1", filename: "Ken Carson - Overseas.flac", size: 31_000_000, offset: 31_000_000, status: "complete", error: null, updated_at: "2026-12-14T10:00:00Z" }] })],
    [/^\/api\/v1\/artists$/, () => (searchParams.has("limit") ? page(artists) : { body: artists })],
    [/^\/api\/v1\/artists\/([^/]+)$/, (match) => {
      const artist = artists.find((item) => item.id === match[1]) ?? artists[0];
      return { body: { id: artist.id, name: artist.name, artwork_id: null, albums: albums.filter((album) => album.album_artist_id === artist.id) } };
    }],
    [/^\/api\/v1\/artists\/([^/]+)\/tracks$/, (match) => ({ body: allTracks.filter((track) => track.album_artist_id === match[1]) })],
    [/^\/api\/v1\/albums$/, () => {
      const artistId = searchParams.get("artist_id");
      const filtered = artistId ? albums.filter((album) => album.album_artist_id === artistId) : albums;
      return searchParams.has("limit") ? page(filtered) : { body: filtered };
    }],
    [/^\/api\/v1\/albums\/([^/]+)$/, (match) => {
      const album = albums.find((item) => item.id === match[1]) ?? albums[0];
      return { body: { ...album, tracks: albumTracks[album.id] } };
    }],
    [/^\/api\/v1\/tracks$/, () => page(allTracks)],
    [/^\/api\/v1\/tracks\/([^/]+)\/lyrics$/, () => ({ body: lyrics })],
    [/^\/api\/v1\/tracks\/([^/]+)$/, (match) => ({ body: allTracks.find((track) => track.id === match[1]) ?? allTracks[0] })],
    [/^\/api\/v1\/genres$/, () => ({ body: ["Hip-hop", "Rock", "Electronic", "Pop", "Indie", "Jazz", "Alternative"].map((name, index) => ({ id: `g${index}`, name, track_count: 10 + index * 7 })) })],
    [/^\/api\/v1\/search$/, () => ({ body: { artists: artists.slice(0, 2), albums: albums.slice(0, 3), tracks: allTracks.slice(0, 6) } })],
    [/^\/api\/v1\/history$/, () => ({ body: allTracks.slice(0, 8).map((track, index) => ({ ...track, played_at: `2026-12-14T0${index}:00:00Z` })) })],
    [/^\/api\/v1\/favorites$/, () => ({ body: { tracks: allTracks.slice(0, 5), albums: albums.slice(0, 4), artists: artists.slice(0, 3) } })],
    [/^\/api\/v1\/playlists$/, () => ({ body: playlists })],
    [/^\/api\/v1\/playlists\/([^/]+)$/, (match) => ({ body: { playlist: playlists.find((item) => item.id === match[1]) ?? playlists[0], tracks: allTracks.slice(0, 12), hidden_count: 0, permissions: 0xffffff } })],
    [/^\/api\/v1\/admin\/storages$/, () => ({ body: [{ id: "st1", name: "Local disk", kind: "local", access: "read_write", status: "ok", config: { root: "/srv/music-cloud/library/with/a/very/long/path/that/should/wrap" } }] })],
    [/^\/api\/v1\/admin\/libraries$/, () => ({ body: [{ id: "lib1", name: "Music", storage_id: "st1", root_prefix: "music/collection", is_import_target: true }] })],
    [/^\/api\/v1\/admin\/users$/, () => ({ body: [{ id: "u1", username: "admin", role: "admin", is_active: true, roles: user.roles }, { id: "u2", username: "very_long_username_for_testing", role: "listener", is_active: false, roles: [] }] })],
    [/^\/api\/v1\/admin\/jobs$/, () => ({ body: { queues: [{ name: "worker", pending: 0, in_progress: 1 }, { name: "transcoder", pending: 14, in_progress: 1 }], failed: [{ seq: 7, kind: "transcode", error: "ffmpeg failed: Invalid data found when processing input", attempts: 3, failed_at: 1765000000 }] } })],
    [/^\/api\/v1\/tracks\/[^/]+\/renditions(\/[^/]+)?$/, () => ({ body: { ready: false, presets: [{ id: "mp3-320", label: "MP3 320", status: "missing" }, { id: "mp3-192", label: "MP3 192", status: "missing" }, { id: "mp3-128", label: "MP3 128", status: "queued" }] } })],
    [/^\/api\/v1\/audit-log$/, () => ({ body: [{ id: "a1", actor: "admin", action: "library.permission.set", target_type: "library", target_id: "lib1-0000-1111-2222-333344445555", changes: { allow: 4096, deny: 0, target: "role:listeners" }, created_at: "2026-12-14T10:00:00Z" }] })],
    [/^\/api\/v1\/roles$/, () => ({ body: [...user.roles, { id: "r2", name: "Listeners", color: 3447003, position: 0, permissions: 0, is_everyone: true, member_count: 2 }] })],
    [/^\/api\/v1\/permissions$/, () => ({ body: [{ bit: 1, key: "administrator", label: "Administrator", group: "Server" }, { bit: 4096, key: "library_upload", label: "Upload", group: "Libraries" }] })],
    [/^\/api\/v1\/admin\/stats$/, () => ({ body: { users: 2, libraries: 1, tracks: 120, albums: 12, artists: 8, media_bytes: 3_600_000_000 } })],
  ];
  for (const [pattern, handler] of routes) {
    const match = pathname.match(pattern);
    if (match) {
      return handler(match);
    }
  }
  return { body: [] };
}

export const nowPlaying = { queue: albumTracks.al0, index: 2 };
