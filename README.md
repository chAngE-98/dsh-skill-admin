# Skill Admin

A **DeepSeek Harness (DSH)** Host + Client plugin for organizing skills: per-workspace visibility and opt-in automation, local install/delete with trash rollback, a sidebar **Skills** panel, and **manual** upstream update checks and updates (GitHub, skills.sh, ClawHub).

> This is a free convenience tool provided **as is**. The maintainer does not verify, audit, or endorse third-party skills, upstream repositories, or marketplaces. See [SUPPORT.md](SUPPORT.md) for the full usage boundary and disclaimer.
>
> Found a security issue? Please report it privately — see [SECURITY.md](SECURITY.md) (GitHub private vulnerability reporting preferred).

## Features

- **Skills panel** in the DSH sidebar (styled after DSH's Plugins page): installed skills, source folders, upstream and update status.
- **Default-deny workspace gating**: a skill is only visible/callable in a workspace where it is explicitly enabled (or covered by an explicit global default). A skill switch controls *whether the skill exists* in that workspace; the Hook switch is a sub-switch (**manual / auto**).
- **Local install and safe delete**: install from a local skill folder; delete/replace moves the old version to `~/.dsh/skill-admin/trash/` instead of deleting it permanently.
- **Manual upstream updates**: record an upstream per skill (GitHub repository, skills.sh snapshot, or ClawHub hosted files), check for changes only when you ask, then update with a confirmation that shows local-modification, trash, and Hook compatibility warnings.
- **Safe updates**: full snapshot/staging validation, path checks, per-file SHA checks, atomic replacement inside the source root, and rollback paths that preserve old/new copies if Windows blocks a rename.
- **Declarative Hook runtime**: opt-in, version-bound adapters (currently the built-in `impeccable` adapter). Hooks are disabled by default, run with your user permissions (not sandboxed), and never run automatically unless enabled for a workspace.
- **Diagnostics**: `/skill-admin` command, NDJSON log file, and an authenticated Host JSON API used by the panel.

## Requirements

- DeepSeek Harness **0.4.0-rc.2** (`engines.dsh: "^0.4.0-rc.2"`).
- Node.js **>= 20** for development/tests (the DSH runtime provides it at runtime).
- Developed and tested on **Windows + PowerShell 7**. The Node test suite is platform-aware; macOS/Linux have not been exercised end-to-end here.
- No server services, accounts, or telemetry are required.

## Install

The repository itself is a DSH bundle (`dsh.bundle.patch` → `cordis.patch.yml`).

1. Clone or download this repository to a local folder.
2. In DSH, add the folder as a local plugin in the **Plugins** page, or from a terminal:
   ```powershell
   dsh plugin --profile desktop add <path-to-this-folder>
   ```
   (Use the profile you actually run; modifying a profile is your action.)
3. Reload/restart DSH if the plugin was already installed, then open **Skills** in the sidebar.
4. Optionally configure the plugin in the profile's `cordis.patch.yml` (see below) before first use.

> The package name in `package.json` is `@change98/dsh-skill-admin`, published on npm (public). The unscoped npm name `dsh-skill-admin` is already used by an unrelated project, so this plugin uses the `@change98` scope.

## Quick start

- **Make a skill available**: Skills → select a skill → under **Workspaces**, turn on the workspace switch. With no matching workspace rule, `defaultSkills` defaults to `[]` (nothing appears). This is intentional: the plugin shadows DSH's native user-skills candidates so hidden skills cannot be called through `/name` or model loading.
- **Hook**: for skills with an adapter, choose **Manual only** or **Auto** in the workspace. Auto runs the skill's own hook script after tool calls and at turn end; the script inherits your environment/network and is **not sandboxed**. Read the skill before enabling.
- **Check/update**: set an upstream in the detail view (**Set source…**), then click **Refresh** in the toolbar (refreshes state and sequentially checks every skill that has an upstream) or **Check for updates** for a single skill. **Update to …** opens a confirmation; the old version is moved to `~/.dsh/skill-admin/trash/`, and the baseline is saved after the new version is fully validated.
- **Versions and Hooks**: updating a skill only replaces its files. Adapters are version-bound and never upgraded automatically. If a skill's new version does not match its adapter (for example, the built-in `impeccable` adapter targets `4.13.22`), the update confirmation warns you and the Hook is automatically paused by the existing version guard until the adapter is updated.

## Configuration

Configuration lives in the DSH profile (`cordis.patch.yml`, row `id: skill-admin`). The panel writes changes through DSH's `configEditor`; `sources`, `workspaces`, `hooks`, and `upstreams` are volatile and take effect without restarting the plugin.

```yaml
- id: skill-admin
  name: '@change98/dsh-skill-admin'
  config:
    enabled: true
    providerName: skill-admin
    sources:                      # scanned roots; earlier entries win duplicate names
      - { id: user, path: ~/.dsh/skills, source: user-dsh, rank: 350 }
    policy:
      modelInvocable: false       # default: only manual /name invocation
      userInvocable: true
      overrides: {}               # per-skill { modelInvocable?, userInvocable? }
    workspaces:                   # longest path prefix wins; child workspaces inherit
      - path: 'D:\proj\ui-design'
        skills: [impeccable]      # '*' or array; explicit [] rule = deny override
        autoHooks: [impeccable]   # auto Hook skills (must also be visible)
    defaultSkills: []             # unmatched workspaces: [] = default deny, '*' or array
    hooks:
      enabled: false              # master switch; kept false until you arm Auto in a workspace
      timeoutMs: 15000
      maxAdvisoriesPerTurn: 3
      maxContextChars: 6000
      logDir: ~/.dsh/skill-admin/logs
      adapters:
        impeccable: { enabled: false }
    upstreams: {}                 # keyed by skill name; written by the panel
```

### Upstream records (`upstreams`)

Each key is a skill name from the registry. No entry means “locally maintained; no update checks”.

```yaml
upstreams:
  my-skill:
    kind: github                # github | skills-sh | clawhub
    owner: some-owner
    repo: some-repo
    ref: ''                    # optional branch/tag/commit; empty tracks the default branch
    subdir: path/inside/repo   # optional POSIX relative path
    version: '1.2.3'           # baseline metadata written by Skill Admin
    refSha: '<commit sha>'
    fingerprint: '<upstream content fingerprint>'
    localDigest: '<local content digest>'
    updatedAt: '2026-12-31T00:00:00.000Z'
  # skills-sh: { kind: skills-sh, source: owner/repo, skillId: my-skill, ... }
  # clawhub:   { kind: clawhub, slug: my-skill, owner: optional, ... }
```

Validation is strict: unknown fields are rejected. `subdir` and all upstream/install paths are checked with cross-platform safe-path rules (no `..`, absolute paths, backslashes, Windows-illegal characters, reserved device names, or trailing dots/spaces).

### Hook master switch / emergency stop

- `hooks.enabled: false` or an adapter's `enabled: false` stops automatic Hook execution even if `workspaces[].autoHooks` still lists the skill. That list is kept as your *intent*.
- Unrelated writes (toggling another skill, deleting a skill, editing another workspace) **do not** turn a stopped Hook back on.
- Choosing **Auto** in a workspace is the explicit re-arm action: it sets `hooks.enabled` and the matching adapter flags according to the workspace `autoHooks`. Removing the last auto Hook turns both back off.
- `autoHooks` is only meaningful when the skill is visible in that workspace.

## Skills panel

- **Installed**: skill list with version/source and status badge (no hook / disabled / manual / auto N), detail view, workspace tree with skill and Hook controls, upstream and update section, and delete.
- **Source folders**: add/remove source directories (removing only edits configuration). The DSH-native default user skills directory (`$DSH_HOME/skills`, or `~/.dsh/skills`) is **protected** and cannot be removed — removing it would let native DSH candidates reappear.
- **Refresh** is the single toolbar action: it re-reads state, then sequentially checks every skill that has an upstream, showing `{current}/{total}` progress. Merely opening the panel, switching tabs, or switching skills never triggers network requests. There is also a per-skill **Check for updates** button.
- **Update confirmation** lists the upstream, version transition, local-modification warning, adapter compatibility warning, and the trash location; `Esc` cancels without side effects.
- **Install skill** copies a local folder containing `SKILL.md` into a source root. Limits: 20,000 files / 128 MiB; symlinks and overlapping paths are rejected. Executable bits on POSIX are preserved.
- **Delete** moves the winning copy (directory or flat `.md`) into trash, keeps workspace visibility switches, and removes its automatic Hook settings. Reinstalling starts as manual-only.

## Host JSON API

Registered on DSH's WebServer at `/skill-admin/api`, **auth required** by default (peer-authenticated, same-origin use by the panel). Request bodies are limited to 64 KiB; responses are `Cache-Control: no-store`. Errors are `{ ok: false, error: { code, message } }`.

- `GET /skill-admin/api/state` → `{ ok: true, state }` with `plugin`, `config`, `skills` (including `upstream` and cached `update`), `sources`, `workspaces`, `adapters`.
- `POST /skill-admin/api/action` with `{ type, ... }`:
  - `set-skill { skill, workspacePath, enabled }`
  - `set-hook { skill, workspacePath, automatic }`
  - `add-source { path }`, `remove-source { id }`
  - `install-skill { path, sourceId, replace? }`
  - `delete-skill { name }`
  - `set-upstream { name, upstream }`, `remove-upstream { name }`
  - `check-updates { name? }`, `update-skill { name }`

Selected error codes: `upstream-invalid` (400), `upstream-missing` (409), `upstream-not-found` (404), `upstream-unsupported` (422), `upstream-rate-limited` (429), `upstream-unreachable` (502), `snapshot-invalid` (422), `update-unavailable` (409), `write-failed` (500), `protected-source` / `protected-path` (409/400).

## Upstream sources, limits, and `GITHUB_TOKEN`

- **GitHub public repositories**: resolves the default branch (or `ref`), commit, and recursive tree; uses the tree's git blob SHA-1 list as the fingerprint and downloads only changed files. Paths must stay inside `subdir`; submodules, symlinks, unknown tree types, truncated trees, >20,000 files, or >128 MiB are rejected.
- **GitHub download fallback**: `raw.githubusercontent.com` is tried first. If it fails with a network/timeout/unreachable error, each changed file falls back to the official `api.github.com` Git Blobs API (base64, checked against the tree's blob SHA-1 and size; 404 does not fall back). The token is sent **only** to `api.github.com`.
- **Rate limits**: anonymous GitHub API allows 60 requests/hour per IP. On networks where `raw` is blocked, a large update may consume many API requests (dozens to hundreds). Set `GITHUB_TOKEN` (or `GH_TOKEN`) in the environment before starting DSH to raise the limit; tokens are read from memory, never written to config/logs, and are not printed in errors.
- **skills.sh**: uses the public `GET https://skills.sh/api/download/{owner}/{repo}/{skillId}` snapshot. A snapshot with `>= 200` files is rejected as potentially truncated (use a GitHub upstream instead). Text files only.
- **ClawHub**: uses the public v1 hosted-file endpoints; each file's size and SHA-256 are verified. `public-github` handoff descriptors and ZIPs are not supported.
- **Not supported**: Smithery, LobeHub, other aggregator sites, non-GitHub Git hosts, private/authenticated sources, market search/one-click remote install, signatures/audits, automatic background polling, or automatic adapter upgrades.
- All upstream content is untrusted: it is written only to a hidden staging directory under the source root (`.skill-admin-staging-<random>/<name>/`, invisible to skill scanners), validated, then swapped in. Upstream files are never executed.
- Network guardrails: fixed host allowlist, HTTPS only, no credentials in URLs, max 5 allowlisted redirects, 20 s timeout per request, response size caps (GitHub API 8 MB, tree 32 MB, blob fallback 45 MB, raw/other files 32 MB, ClawHub metadata 4 MB).

## Hook runtime and adapters

- Adapters are declared in `adapters/*.json`; manifests contain strings/arrays only and are validated without executing manifest code.
- The built-in adapter `impeccable` binds skill `impeccable` **4.13.22** to the skill's own `scripts/impeccable(.cmd) hook` (protocol `claude-hook-json@1`; events `post-tool` on `write`/`edit`/`apply_patch` and `turn-stop`). The skill's engine may download its pinned binary on first use. Do not also enable the upstream `impeccable-design-hook` DSH plugin at the same time.
- Runtime conditions for an automatic Hook: plugin `enabled` → `hooks.enabled` → adapter `enabled` → workspace rule exists and `autoHooks` contains the skill → skill visible in that workspace → installed skill version exactly matches the adapter's `upstream.version`. Otherwise it is skipped and logged.
- Guardrails: per-turn advisory budget (default 3), identical-text dedupe, one Stop deep scan per turn, per-agent serialization, bounded subprocess output (256 KiB), timeout process-tree kill, and complete `UserMessage` shape for injected context.
- Hooks run with your user environment and network access; they are **not** sandboxed. Only enable them for trusted skills and workspaces.

## `/skill-admin` command

`/skill-admin help|status|list|sources|hooks|logs [n]|doctor|reload` reports workspace rules, visible/selected skills, source diagnostics, adapter state/versions/statistics, recent NDJSON logs, and health checks. `reload` rescans sources and invalidates the catalog cache.

Logs are written as NDJSON to `hooks.logDir` (default `~/.dsh/skill-admin/logs/skill-admin.jsonl`, rotated at 2 MiB with one `.1` backup). Tokens and request bodies are not logged.

## Development

```powershell
npm install          # installs the schema dependency used by Host code/tests
npm test             # node --test test/ — offline unit/integration tests (fixtures under .tmp/)
npm run check        # syntax, manifest, client safety, name consistency, zh/en dictionary parity
```

- Tests do not touch your real skills directory or DSH profiles; temporary data stays under the repository's `.tmp/` (gitignored).
- `scripts/` contains only static checks in the public tree; real-network verification scripts are kept out of the published package.
- Contributions/feedback are welcome via GitHub issues. There is no SLA or compatibility guarantee — see [SUPPORT.md](SUPPORT.md).

## Known limitations

- Updates are manual only; there is no background polling, scheduled check, or market search/remote install.
- Only directory skills can be updated (a single-file skill with an upstream is rejected with `upstream-unsupported`).
- Upstream API/format changes can break a resolver; the failing skill shows an error while other skills continue to check.
- A `raw.githubusercontent.com` outage may slow updates and consume API quota (see `GITHUB_TOKEN` above); on Windows, a hidden empty `.skill-admin-staging-*` directory can linger while DSH holds a file handle and disappears when DSH exits — it is invisible to skill scanners.
- Automatic Hooks exist only for skills with a validated adapter; other skills' hooks are not run. The `impeccable` adapter targets 4.13.22 and pauses on version mismatch until updated.
- The panel does not create, delete, or rename DSH workspaces; orphan workspace rules remain in configuration but are not counted in badges.
- Markdown/frontmatter parsing intentionally supports a small YAML subset; unsupported shapes are skipped or reported per skill.
- UI accessibility polish (full keyboard/roving tabindex, listbox semantics, light theme review, narrow-screen selected-state scrolling) is ongoing.
- Default-deny protection relies on the protected DSH user-skills source remaining configured; removing it by hand can let native DSH candidates reappear.

## License

[Apache-2.0](LICENSE) © 2026-2027 chAngE-98
