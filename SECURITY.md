# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| 0.1.x | yes |
| older | no |

Fixes are released for the latest version only. Update with `docker compose pull && docker compose up -d`.

## Reporting a Vulnerability

Please do not open a public issue. Report it privately through [GitHub security advisories](https://github.com/imtrim/mymu/security/advisories/new) and include:

- the mymu version (`MYMU_VERSION` or the image tag) and how it is deployed;
- what an attacker could do and how to reproduce it.

Remove passwords, tokens, domains and other private data from the report. mymu is maintained by one person in their free time: expect a first answer within a week, and a fix as soon as it is ready. You will be credited in the advisory unless you ask not to be.

## What mymu stores and sends

- Passwords are hashed with Argon2. Sessions and API tokens can be revoked from the profile page.
- S3 credentials are encrypted with XChaCha20-Poly1305 using `MC_MASTER_KEY` and are never returned by the API. Losing `.env` means losing access to them; leaking it exposes them.
- The worker sends track titles, artist and album names to MusicBrainz, the Cover Art Archive, LRCLIB, Deezer, Wikidata, Wikimedia Commons and, when `MC_GENIUS_TOKEN` is set, Genius. Nothing else about the server or its users leaves it. Tag and artist photo lookups can be turned off on the Admin overview page; LRCLIB is asked only when someone opens the lyrics of a track that has none synced.
- There is no telemetry.

## Hardening

- Serve mymu over HTTPS and set `MC_COOKIE_SECURE=true`.
- Behind a proxy, set `MC_TRUSTED_PROXIES` to the proxy subnet only.
- Keep `MC_LIBRARY_ACCESS=closed` unless the library should be open to every signed-in user.
