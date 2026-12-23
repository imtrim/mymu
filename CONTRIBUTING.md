# Contributing

When contributing to this repository, please first discuss the change you wish to make in an [issue](https://github.com/imtrim/mymu/issues) before making it. Small fixes such as typos can go straight to a pull request.

Please note we have a [code of conduct](CODE_OF_CONDUCT.md); please follow it in all your interactions with the project. Report security problems privately as described in [SECURITY.md](SECURITY.md), not in issues.

## Development

- Rust 1.100 (the version CI and the Dockerfile use), Node.js 26 and Docker with Compose v2.
- `docker compose up -d --build` runs the whole stack from source; `cd web && npm run dev` serves the web app with hot reload against it.
- The code layout and the architecture rules are in [AGENTS.md](AGENTS.md). They apply to people too.

## Pull Request Process

1. Work in a short branch from the latest `main`: one topic, a day or two. `main` is the only long-lived branch and is always deployable.
2. Make sure the checks from the README pass: `cargo fmt`, `cargo clippy`, `cargo test` and `npm run build` in `web/`. New behaviour needs a test, and a bug fix starts with a test that fails because of it.
3. Update the README when you change environment variables, ports, volumes or other parts of the interface, and add user-visible changes to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md).
4. Never edit a migration that has already been released: add a new numbered one in `crates/mc-db/migrations`.
5. Write the title in [Conventional Commits](https://www.conventionalcommits.org) form, for example `feat: add genre filter` or `fix: keep chips in one row`. Pull requests are squashed and the title becomes the commit message.
6. Describe what changed, why, and how you checked it. If AI helped, name the tool; you are responsible for every line and answer the review yourself.
7. The maintainer merges the pull request once the checks pass and the review is done. Versions follow [SemVer](https://semver.org) and are released by the maintainer.

## Code of Conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). Instances of unacceptable behavior may be reported through a [private report on GitHub](https://github.com/imtrim/mymu/security/advisories/new) with a title that starts with "Conduct".
