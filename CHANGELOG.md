# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- The player preloads the next and previous tracks of the queue in memory, so switching between neighbors starts without a new download.
- Played tracks are saved on the device and play without a network. The storage limit (2 GB by default, or off) and a button to delete saved tracks are in Profile → Offline; the tracks played longest ago are removed first, and signing out deletes them.

### Changed

- Stream URLs carry the file version, and the browser keeps versioned tracks in its cache; editing a file changes its URL.

## [0.1.2] - 2026-12-23

### Changed

- Updated dependencies: sqlx 0.9, argon2 0.6, rand 0.10, md-5 0.11, NATS 2.15, Alpine 3.25 with ffmpeg 9.1, Node.js 26, Vite 8 with @vitejs/plugin-react 6, TypeScript 7, Tailwind CSS 4 and lucide-react 1.96.

### Fixed

- Workers and transcoders keep reporting as online after NATS restarts.

## [0.1.1] - 2026-12-23

### Changed

- Updated dependencies: metrics 0.25 with metrics-exporter-prometheus 0.19, tower-http 0.7, lofty 0.26, zip 9, opendal 0.60, minor Rust and web updates, certbot 5.12.1 and cloudflared 2026.12.2.

### Fixed

- Release notes no longer end with the changelog link references.

## [0.1.0] - 2026-12-23

### Added

- Web player with a library of artists, albums and tracks, playlists, favorites, history, a queue with drag and drop and a full-screen player with synced lyrics.
- Search with `artist:`, `album:`, `genre:`, `year:`, `format:`, `has:`, `producer:` and `in:` filters.
- Resumable uploads with background import, a path template for imported files and an option to clear chosen tags before the lookup.
- Tag and cover editor for one or many tracks, with lookup of tags, genres, covers and credits in MusicBrainz and credits from Genius when MusicBrainz has none.
- Artist photos from Deezer and Wikimedia Commons, and small WebP previews of covers and photos.
- MP3 transcoding on demand or on upload.
- Subsonic API.
- Users, roles and per-library and per-playlist permissions, sessions, API tokens and an audit log.
- Local and S3 storage with encrypted credentials.
- Docker images for `linux/amd64` on `ghcr.io/imtrim/mymu-*`.

[unreleased]: https://github.com/imtrim/mymu/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/imtrim/mymu/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/imtrim/mymu/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/imtrim/mymu/releases/tag/v0.1.0
