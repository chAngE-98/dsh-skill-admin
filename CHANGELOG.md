# Changelog

All notable changes to Skill Admin are recorded here. The format loosely follows Keep a Changelog; versions follow SemVer.

## [Unreleased]

### Added

- `SECURITY.md` with the security policy, supported versions, scope, and private reporting channels.
- GitHub **Private vulnerability reporting** is enabled for the repository (preferred channel; email remains as fallback).

### Changed

- README now points to `SECURITY.md`; the public npm package includes `SECURITY.md`.

## [0.3.0] - 2027-01-01

### Added

- **Upstream sources and manual update checks**: per-skill upstream records (`upstreams` in config) for GitHub repositories, skills.sh public snapshots, and ClawHub hosted files, with baseline version/ref/fingerprint/local digest metadata.
- **Resolvers** for GitHub (tree fingerprint + changed-file downloads), skills.sh (download snapshot, rejects >=200-file snapshots as potentially truncated), and ClawHub (hosted file list with SHA-256/size verification).
- **Manual update workflow**: check one skill or all skills with an upstream, `update-available` / `up-to-date` / error states, local-modification detection, adapter compatibility impact, confirmation dialog, staged replacement, trash rollback, and baseline write-back after success.
- **Skills panel upstream UI**: upstream summary/form, update status, "update available" badge, single **Refresh** button that reloads state and sequentially checks every skill with an upstream, and an update confirmation with local-modification, trash, and Hook-pause warnings.
- **GitHub `raw` fallback**: if `raw.githubusercontent.com` is unreachable, downloads fall back to the official Git Blobs API (base64, blob SHA-1 and size verified; 45 MB cap; token only sent to `api.github.com`).
- **Built-in adapter upgraded to impeccable 4.13.22** with engine 0.1.57 protocol regression coverage.
- **Single-refresh UX**: toolbar "Check for updates" merged into **Refresh** with `{current}/{total}` progress and accessible status announcements.
- **Hardening**: hidden staging containers invisible to skill scanners; retries for transient Windows rename/cleanup failures; rollback that preserves old/new copies if replacement fails; cross-volume move failures preserve the complete copy; strict cross-platform path validation for untrusted upstream and install paths; Hook master/adapter switches behave as emergency stops until explicitly re-armed in a workspace.

### Changed

- `INSTALL_LIMITS` raised to 20,000 files / 128 MiB (needed for large skills such as ppt-master).
- Local installs preserve POSIX executable bits.
- `/skill-admin status` reports the actual `defaultSkills` value.
- Package version bumped to 0.3.0; Host/API actions `set-upstream`, `remove-upstream`, `check-updates`, `update-skill` and state fields `skills[].upstream` / `.update` added.
- Plugin icon and Skills-panel sidebar icon redesigned from a shield/check to a toolbox (plugin icon keeps the blue-green gradient; sidebar icon stays `currentColor`).

### Fixed

- GitHub `raw` outage caused all GitHub checks/updates to fail (now falls back to Git Blobs API).
- Real-world Windows update failure (`EPERM` on rename) and rollback data loss; staging directories were visible to skill scanners during updates.
- Hook emergency stop (`hooks.enabled:false` / adapter disabled) could be re-enabled by unrelated panel writes; clicking "Auto" now re-arms it.
- `isSafeRelativePath` accepted Windows-reserved names, trailing dots/spaces, and ADS colons; now rejected on all platforms.
- Removed unused exports/aliases and duplicated imports; tests no longer depend on the developer's real skills directory.

## [0.2.0] - 2026-12-30

### Added

- Sidebar **Skills** panel with installed/source tabs, workspace tree, per-workspace skill switch, Hook manual/auto sub-switch, source folder management, local install, and trash-backed delete.
- Default-deny workspace visibility (`defaultSkills: []`) with longest-prefix inheritance and explicit per-workspace override rules; hidden candidates shadow the native DSH provider.
- Volatile `sources` / `workspaces` / `hooks` config fields with live reload through `configEditor`; authenticated `/skill-admin/api` state/action endpoints and the browser panel.
- Default-deny source protection, install/delete limits and rollback, autoHooks cleanup on delete; Skills panel layout aligned with DSH's Plugins page and a full-height installed-list divider.

## [0.1.0] - 2026-12-29

### Added

- Initial Host-only MVP: multi-source skill registry, unified manual-only invocation policy, `/skill-admin` diagnostics command, NDJSON logging, and a declarative Hook runtime with the first `impeccable` adapter.
- Fixed turn-stopping `agent.steer` messages to include complete `UserMessage` fields (`id`, `role`).
