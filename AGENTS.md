# AGENTS.md

Rules for AI coding agents working in this repository.

## Project

mymu is a self-hosted music server. One Cargo workspace plus a React app:

- `crates/`: code shared by more than one service (domain, DB and migrations, queue, storage, runtime, telemetry).
- `services/api`: HTTP API, Subsonic `/rest`, tus uploads, streaming, auth and permissions.
- `services/worker`: scanning, import, tag writing, MusicBrainz/Genius lookup, artwork previews.
- `services/transcoder`: transcoding jobs from the queue, ffmpeg.
- `web/`: React + TypeScript SPA served by nginx.

Background jobs go through NATS JetStream; Postgres holds data only. Everything runs in Docker via `compose.yml`.

## Architecture rules

- Docker only: no CLI tool and no systemd units. Images reach ghcr.io only through the release workflow.
- No gRPC/protobuf, no monitoring stack, no job queue in Postgres.
- A crate used by only one service lives inside that service as a module, not in `crates/`.
- The API never scans the library; it only queues a job for the worker.
- Never edit a migration that has been applied anywhere: sqlx checks checksums and the services will refuse to start. Add a new numbered migration instead.

## Checks

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cd web && npm ci && npm run build
docker compose -f compose.yml --env-file .env.example config -q
```

- All of them must pass; CI runs the same commands.
- Do not claim something works if you have not checked it. Say what was not checked.

## Workflow

Development is trunk-based:

- `main` is the only long-lived branch and is always deployable: every push to `main` deploys to the test server after CI passes.
- Start a branch from the latest `main` and keep it short: a day or two, one topic.
- Hide unfinished work: keep it out of the interface or behind a setting.
- Delete the branch when its work is merged or dropped, locally and on GitHub.
- Never force-push or rewrite `main`.
- A release is a `vX.Y.Z` tag on `main` after the version in `Cargo.toml` and `web/package.json` is bumped and `CHANGELOG.md` has a `## [X.Y.Z] - date` section; `.github/workflows/release.yml` builds the images and the GitHub release.

## Commits and pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org) in English: `feat: add genre filter`, `fix: keep chips in one row`.
- One pull request solves one problem. Put unrelated fixes in another one.
- Pull requests are squashed, and the title becomes the commit message, so it follows the same format.
- Describe what changed, why, and how it was checked.
- Add user-visible changes to the `Unreleased` section of `CHANGELOG.md` ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/)).
- Do not merge pull requests or change repository settings. Only the maintainer does that.
- Never commit secrets. GitHub Actions secrets and variables are set by the maintainer only.
- Bots and CI commit with an address like `name@host.invalid`, never `@users.noreply.github.com`.

## Code

- No comments in code: use clear names and small functions.
- No non-English text anywhere in the repository: UI strings, error messages, docs, test data.
- Web: TypeScript runs with `noUnusedLocals` and `noUnusedParameters`.

## External services

- Calls to MusicBrainz, Genius, Deezer and Wikimedia use the generic user agent `mymu/<version> ( self-hosted music server )` and send no personal data.
- Optional integrations (for example `MC_GENIUS_TOKEN`) must be skipped cleanly when not configured.
