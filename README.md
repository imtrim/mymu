# mymu

Self-hosted music server: web player, Subsonic API, resumable uploads, auto-import, tag and cover editor, transcoding, S3.

## Layout

| Path | What it is |
| --- | --- |
| `crates/` | shared Rust libraries: domain, encryption, database and migrations, job queue, storage, runtime, telemetry |
| `services/api` | `mc-api`: HTTP API, Subsonic `/rest`, uploads `/tus`, streaming, passwords and permissions |
| `services/worker` | `mc-worker`: scanning and tag reading, inotify, upload import, tag and cover writing |
| `services/transcoder` | `mc-transcoder`: takes transcoding jobs from the queue and prepares track versions with ffmpeg |
| `web/` | React SPA and nginx serving the static files |
| `Dockerfile` | api, worker and transcoder images from one workspace |
| `compose.yml` | the whole stack, images built from source |
| `scripts/` | backup and restore |

Every component is always part of the stack.

## Running

```bash
cp .env.example /opt/mymu/.env
docker compose --env-file /opt/mymu/.env up -d --build
```

The minimum in `.env`: `POSTGRES_PASSWORD`, `MC_ADMIN_PASSWORD` and an absolute `MC_LIBRARY_PATH`. The library must be writable by `MC_UID:MC_GID` (`65534:65534` by default).

`--build` rebuilds only what changed: layers and the cargo/npm caches are reused.

If no administrator exists yet, the web client shows the first-run screen.

## CI/CD

A self-hosted GitHub Actions runner on a server with Docker does everything (`.github/workflows/ci.yml`):

- on PRs and on `main`: `cargo fmt`, `clippy`, tests, the web build and a compose check; Rust and Node run in containers, the cargo and npm caches live in the `mymu-*` Docker volumes;
- after green checks on `main`: `scripts/deploy.sh` builds the images and starts the stack (`docker compose up -d --build --wait`), unchanged layers come from the cache.

`deploy.sh` keeps its state in `MYMU_DIR` (`~/mymu` of the runner user by default): `.env`, `secrets.env` with the generated `POSTGRES_PASSWORD` and `MC_MASTER_KEY`, and `library/`. When a domain is set, a Let's Encrypt certificate is issued automatically once the A record points at the server; until then the stack serves plain HTTP.

Repository settings:

| Name | Where | Purpose |
| --- | --- | --- |
| `MC_ADMIN_PASSWORD` | Secrets | password of the `admin` user, required |
| `MC_DOMAIN` | Variables | domain of the server, for example `music.example.com` |
| `MC_EMAIL` | Variables | email for Let's Encrypt, optional |
| `MC_TRANSCODE_MODE` | Variables | `on_demand` or `on_upload` |
| `MYMU_DIR` | Variables | state directory on the server |
| `MYMU_TLS` | Variables | `auto`: certbot and port 443 inside the stack; `off`: a proxy on the host does TLS |
| `MC_HTTP_PORT` | Variables | published HTTP port, for example `127.0.0.1:8082` behind a proxy |
| `MC_TRUSTED_PROXIES` | Variables | proxy subnets whose `X-Forwarded-For` is trusted |
| `MC_GENIUS_TOKEN` | Secrets | Client Access Token from genius.com/api-clients: track credits (producers, mixing) when MusicBrainz has none; optional |

## Access modes

- **Behind a reverse proxy on the host**: `MC_TLS=off`, `HTTP_PORT=127.0.0.1:8082`, `MC_COOKIE_SECURE=true`, `MC_TRUSTED_PROXIES=172.16.0.0/12`. The proxy passes `X-Forwarded-For` and `X-Forwarded-Proto`.
- **Own TLS**: `MC_DOMAIN`, `MC_EMAIL`, a certificate via certbot (`COMPOSE_PROFILES=tls`), then `MC_TLS=on` and start with `-f compose.yml -f compose.tls.yml`.
- **Cloudflare Tunnel**: `COMPOSE_PROFILES=home`, `CLOUDFLARE_TUNNEL_TOKEN`, `MC_COOKIE_SECURE=true`.

## Queue and transcoding

Background jobs (upload import, tag writing, scans, transcoding) go through NATS JetStream. Postgres holds only data: `track_renditions` records which versions of a track are ready.

`mc-transcoder` prepares the MP3 320/192/128 versions one at a time and puts them in the `renditions` volume, and nginx serves them as plain files. The mode is set by `MC_TRANSCODE_MODE`:

- `on_demand`: a version is queued the first time it is requested at that quality; until it is ready the original is served, and the player shows that.
- `on_upload`: after every scan and import, all qualities are queued for new and changed tracks.

Failed jobs are listed under Admin → Jobs and can be retried.

## S3

1. Set `MC_MASTER_KEY` in `.env` (`openssl rand -hex 32`).
2. Admin → Storage → add S3.
3. Create a library on that storage and run a scan.

S3 secrets are encrypted with XChaCha20-Poly1305 and never returned by the API.

## Subsonic

URL `https://<domain>/rest`, the mymu user name, and either the main password or the Subsonic secret from the profile.

## Metrics

With `MC_METRICS=true` the services expose Prometheus metrics: `mc-api:8080/metrics`, `mc-worker:8081/metrics`, `mc-transcoder:8090/metrics`.

## Backup

```bash
COMPOSE_ENV=/opt/mymu/.env MC_LIBRARY_PATH=/srv/music ./scripts/backup.sh /srv/backups
./scripts/restore.sh /srv/backups/db-....sql.gz
```

Secrets (`POSTGRES_PASSWORD`, `MC_MASTER_KEY`) live only in `.env`; keep it somewhere separate.
