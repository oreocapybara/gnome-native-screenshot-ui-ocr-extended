# Releases are published from commit prefixes

Date: 2026-12-08

## What happened

Releasing took three manual steps: run the Prepare Release workflow, merge its
version PR into `dev`, then merge `dev` into `main`.

Merging #26 into `main` without a version bump published nothing new. The Release
workflow succeeded and replaced the v0.1.2 zips with the new code, while the
v0.1.2 tag stayed on the old commit. #26 held the fixes for #21 (`ClickGesture`
on older Shells) and #22 (GNOME 51).

## Decision

Merging into `main` is the only release step. The commit messages since the last
tag pick the version:

| Commit | Release |
|---|---|
| `fix:`, `perf:`, `refactor:` | patch |
| `feat:` | minor |
| `!` after the type, or `BREAKING CHANGE:` | major |
| anything else only | none |

A `version-name` in `metadata.json` higher than the last tag overrides this.

Pull requests into `dev` and `main` list their commit titles as the description.

## Considered

- **A label on the release PR picks the version.** More control, but easy to
  forget.
- **Commit the version bump from the workflow.** `main` only accepts pull
  requests, so the version is written into the zips at build time instead.

## Consequences

- `metadata.json` in the repo can lag behind the latest release. Tags are the
  record of what was released.
- A wrong commit prefix gives a wrong version.
- `dev` to `main` must use merge commits. Squashing hides the prefixes.
- The Prepare Release workflow is removed.
- Uploading to extensions.gnome.org is still manual.

The logic is in `.github/scripts/next-version.js`, tested by
`tests/next-version.test.js`.
