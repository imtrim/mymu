# mymu

A self-hosted music server: a web player with synced lyrics and a full-screen mode, a Subsonic API for mobile and desktop apps, resumable uploads, a tag and cover editor that looks tags up in MusicBrainz and Genius, on-the-fly transcoding and storage on a local disk or S3.

## Features

- **Web player.** Library of artists, albums and tracks, playlists, favorites, history, a queue with drag and drop, a full-screen player with synced lyrics from LRCLIB, light and dark themes.
- **Search.** Plain text plus filters in the box: `artist:`, `album:`, `genre:`, `year:2010-2019`, `format:flac`, `has:lyrics`, `producer:`, `in:tracks`.
- **Uploads.** Resumable uploads over tus. New files are tagged, renamed by a path template and imported in the background.
- **Tags.** A tag and cover editor for one track or many. Lookup fills empty tags, genres, covers and credits (producers, mixing, engineers) from MusicBrainz, with Genius as an optional fallback for credits.
- **Artist photos** from Deezer and Wikimedia Commons.
- **Transcoding.** MP3 320/192/128 versions made on demand or right after upload.
- **Subsonic API** at `/rest` for apps such as DSub, Symfonium or Feishin.
- **Users and roles** with per-library and per-playlist permissions, sessions and API tokens, an audit log.
- **Storage** on a local disk or S3, several libraries per server.

## Getting Started

mymu runs as a set of containers: PostgreSQL, NATS, the API, the worker, the transcoder and nginx with the web app. Released images are published to `ghcr.io/imtrim/mymu-*`.

### Prerequisites

- A Linux server with Docker Engine and the Docker Compose plugin (Compose v2).
- `linux/amd64`. On other platforms build the images from source.
- A folder for the music library, writable by the user the containers run as (`65534:65534` by default).

### Installing

1. Download `mymu-X.Y.Z.tar.gz` from the [latest release](https://github.com/imtrim/mymu/releases/latest) and unpack it:

   ```sh
   tar -xzf mymu-X.Y.Z.tar.gz
   cd mymu-X.Y.Z
   cp .env.example .env
   ```

2. Edit `.env`. The minimum is:

   ```sh
   POSTGRES_PASSWORD=a-long-random-password
   MC_ADMIN_PASSWORD=at-least-12-characters
   MC_LIBRARY_PATH=/srv/music
   MC_MASTER_KEY=output-of-openssl-rand-hex-32
   ```

3. Start the stack:

   ```sh
   docker compose up -d
   ```

4. Open `http://<server>/` and sign in as `admin` with `MC_ADMIN_PASSWORD`. If no administrator exists yet, the web app shows a first-run screen instead.

To update, set the new `MYMU_VERSION` in `.env` (or keep `latest`) and run `docker compose pull && docker compose up -d`.

To build from source instead, clone the repository, copy `.env.example` to `.env` and run `docker compose up -d --build`.

### Configuration

Settings are environment variables in `.env`; `.env.example` lists all of them.

| Variable | Purpose |
| --- | --- |
| `MYMU_VERSION` | image tag to run, `latest` by default |
| `POSTGRES_PASSWORD` | database password, required |
| `MC_ADMIN_PASSWORD` | password of the `admin` user created on first start |
| `MC_LIBRARY_PATH` | absolute path of the music library on the host, required |
| `MC_MASTER_KEY` | 32-byte hex key that encrypts S3 credentials (`openssl rand -hex 32`) |
| `MC_TRANSCODE_MODE` | `on_demand` (default) or `on_upload` |
| `MC_IMPORT_PATH_TEMPLATE` | where imported files go, `{albumartist}/{year} - {album}/{disc}-{track} {title}.{ext}` by default |
| `MC_GENIUS_TOKEN` | optional Genius Client Access Token from genius.com/api-clients for track credits |
| `HTTP_PORT` | published HTTP port, `80` by default |
| `MC_COOKIE_SECURE` | `true` when the server is reached over HTTPS |
| `MC_TRUSTED_PROXIES` | proxy subnets whose `X-Forwarded-For` is trusted |
| `MC_METRICS` | `true` to expose Prometheus metrics |

## Running the tests

The same checks run in CI on every pull request.

### Unit and integration tests

```sh
cargo test --workspace --locked
```

### Coding style tests

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cd web && npm ci && npm run build
docker compose -f compose.yml --env-file .env.example config -q
```

`npm run build` type-checks the web app with `tsc --noEmit` before bundling it.

## Deployment

### HTTPS

- **Behind a reverse proxy on the host**: `MC_TLS=off`, `HTTP_PORT=127.0.0.1:8082`, `MC_COOKIE_SECURE=true`, `MC_TRUSTED_PROXIES=172.16.0.0/12`. The proxy passes `X-Forwarded-For` and `X-Forwarded-Proto`.
- **Let's Encrypt in the stack**: set `MC_DOMAIN` and `MC_EMAIL`, get a certificate with certbot (`COMPOSE_PROFILES=tls`), then set `MC_TLS=on` and start with `-f compose.yml -f compose.tls.yml`.
- **Cloudflare Tunnel**: `COMPOSE_PROFILES=home`, `CLOUDFLARE_TUNNEL_TOKEN`, `MC_COOKIE_SECURE=true`.

### Transcoding

Background jobs (imports, tag writing, scans, transcoding) go through NATS JetStream; PostgreSQL holds only data. `mc-transcoder` prepares MP3 320/192/128 versions one at a time into the `renditions` volume, and nginx serves them as plain files.

- `on_demand`: a version is queued the first time it is requested; until it is ready the original is served, and the player says so.
- `on_upload`: every scan and import queues all qualities for new and changed tracks.

Failed jobs are listed under Admin → Jobs and can be retried.

### S3

1. Set `MC_MASTER_KEY` in `.env`.
2. Admin → Storage → add S3.
3. Create a library on that storage and run a scan.

S3 credentials are encrypted with XChaCha20-Poly1305 and never returned by the API.

### Subsonic

Point the app at `https://<domain>/rest` and sign in with a mymu user name and either the account password or the Subsonic secret from the profile page.

### Metrics

With `MC_METRICS=true` the services expose Prometheus metrics at `mc-api:8080/metrics`, `mc-worker:8081/metrics` and `mc-transcoder:8090/metrics`.

### Backup

```sh
COMPOSE_ENV=/opt/mymu/.env MC_LIBRARY_PATH=/srv/music ./scripts/backup.sh /srv/backups
./scripts/restore.sh /srv/backups/db-....sql.gz
```

Secrets (`POSTGRES_PASSWORD`, `MC_MASTER_KEY`) live only in `.env`; keep a copy of it somewhere safe.

### Continuous deployment

`scripts/deploy.sh` builds and starts the stack from a checkout and keeps its state in `MYMU_DIR`. The `deploy` job in `.github/workflows/ci.yml` runs it on a self-hosted runner after every push to `main`; it reads `MC_ADMIN_PASSWORD` and `MC_GENIUS_TOKEN` from repository secrets and `MC_DOMAIN`, `MC_EMAIL`, `MC_TRANSCODE_MODE`, `MYMU_DIR`, `MYMU_TLS`, `MC_HTTP_PORT`, `MC_TRUSTED_PROXIES` from repository variables.

## Built With

- [Rust](https://www.rust-lang.org) with [axum](https://github.com/tokio-rs/axum), [sqlx](https://github.com/launchbadge/sqlx) and [lofty](https://github.com/Serial-ATA/lofty-rs): the API, worker and transcoder.
- [PostgreSQL](https://www.postgresql.org): the catalog, users and settings.
- [NATS JetStream](https://nats.io): the job queue.
- [FFmpeg](https://ffmpeg.org): transcoding.
- [React](https://react.dev), [Vite](https://vite.dev), [TanStack Query](https://tanstack.com/query) and [Tailwind CSS](https://tailwindcss.com): the web app.
- [nginx](https://nginx.org): static files, streaming and TLS.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for the development workflow and the pull request process, and the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems are reported privately, see [SECURITY.md](SECURITY.md). What works for keyboard and screen reader users is in [ACCESSIBILITY.md](ACCESSIBILITY.md).

## Versioning

mymu follows [Semantic Versioning](https://semver.org). The versions are listed on the [releases page](https://github.com/imtrim/mymu/releases), and the changes in [CHANGELOG.md](CHANGELOG.md).

## Authors

- [imtrim](https://github.com/imtrim)

See also the list of [contributors](https://github.com/imtrim/mymu/contributors).

## License

mymu is licensed under the MIT License, see [LICENSE](LICENSE).

## Acknowledgments

- [MusicBrainz](https://musicbrainz.org) and the [Cover Art Archive](https://coverartarchive.org) for tags and covers.
- [LRCLIB](https://lrclib.net) for synced lyrics.
- [Genius](https://genius.com) for track credits.
- [Deezer](https://www.deezer.com) and [Wikimedia Commons](https://commons.wikimedia.org) for artist photos.
- The [Subsonic API](http://www.subsonic.org/pages/api.jsp) and the apps that speak it.
