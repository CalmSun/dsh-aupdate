<p align="center"><img src="assets/icon.png" width="160" height="160" alt="dsh-aupdate icon"></p>

<h1 align="center">dsh-aupdate</h1>

<p align="center">Scheduled updater for the DSH plugins installed in a profile — serial installs, applied in place, no restart.</p>

<p align="center"><a href="https://github.com/CalmSun/dsh-aupdate"><img src="docs/assets/banner-en.svg" width="100%" alt="dsh-aupdate — Project and usage guide"></a></p>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a></p>

[![Stars](https://img.shields.io/github/stars/CalmSun/dsh-aupdate?style=flat)](https://github.com/CalmSun/dsh-aupdate/stargazers) [![License](https://img.shields.io/github/license/CalmSun/dsh-aupdate)](https://github.com/CalmSun/dsh-aupdate/blob/main/LICENSE) [![npm](https://img.shields.io/npm/v/dsh-aupdate)](https://www.npmjs.com/package/dsh-aupdate) [![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.0--rc.1-4c6ef5)](https://github.com/CalmSun/dsh-aupdate/blob/main/package.json)

![Versions tab](assets/screenshot-1-versions.png)

The **Versions** tab in the plugins page is the main screen: toolbar, four status numbers, plugin list, update history, run log, about. Captured from the running UI, cropped to the plugin area only (no sidebar or personal information).

![Per-version ignore](assets/screenshot-5-version-ignore.png)

Expand any plugin to see its published versions; each row can be marked "do not auto-upgrade" and restored at any time.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-1-en-dark.svg"><img src="docs/assets/feature-1-en-light.svg" width="260" alt="Scheduled checks: dist-tags only"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-2-en-dark.svg"><img src="docs/assets/feature-2-en-light.svg" width="260" alt="Serial installs: read the version back"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-3-en-dark.svg"><img src="docs/assets/feature-3-en-light.svg" width="260" alt="Applied in place: no restart"></picture>
</p>

## One-click compatibility repair (since 1.0.9)

The Versions page now ends with a compatibility repair card. It lists selected profile plugins rejected by the running host: local plugins only get outdated engines.dsh or DSH peer declarations corrected; registry plugins are switched to a compatible release. Changes are backed up, reloaded through the host, and rolled back automatically if the host rejects them or the target entry is not active. Plugins whose code needs an API migration are not guessed at; the card shows diagnostics and commands you can run. See the documented limits in the English guide.

## Prerelease refinement, GitHub Release sources, and prerelease badge

- **Prerelease / `next` checks for regular packages**: with `allowPrerelease` enabled, regular npm packages are no longer limited to `latest` — the `next` dist-tag is checked by default (`prereleaseNextTag`), and scanning all prerelease versions can be enabled with `prereleaseAll`. Candidates still go through per-version ignore, major policy, DSH compatibility pre-checks and failure suppression; both sub-options are disabled and ignored while `allowPrerelease` is off.
- **GitHub Release update source**: packages installed from a local `file:...tgz` (such as `dsh-ops`) can be updated from GitHub Releases even when npm has no new version — auto-detected from `package.json` repository/homepage/bugs fields (`githubReleaseCheck`, default on) or explicit `package = owner/repo` mappings (`githubSources`). Downloaded `.tgz` assets must pass SHA256 verification (GitHub asset `digest` first, `SHA256SUMS` fallback) and package name/version/`engines.dsh` checks before installing via `dsh plugin add`. The three install safety rails, backups and automatic rollback remain in force.
- **Version management for local tgz packages**: local tgz rows show a GitHub badge (with the online uninstall button hidden); expanding them merges GitHub Release and npm versions, manual switching works even when automatic checking is off, and rollback reads the per-package backup directory.
- **Prerelease badge**: prerelease target versions (such as `x.y.z-alpha/beta/rc`) carry a "Prerelease" badge in the update list, the corner notification, and the version list (hover shows whether it came from the npm `next` tag).

## 1.1.0 polish

- **Profile-scoped repair state**: the last repair result and plan cache are bound to their profile root, so switching profiles or data homes never carries stale results into another profile; plan errors are logged as `repairPlanFailed`.
- **Coordinated background polling**: main `/state` polling speeds up to 3 seconds while a repair or version switch is in progress; `/repair` polling pauses while the page is hidden and resumes immediately when visible.
- **Stricter result labels**: when a partial repair still has an "installed but activation unverified" item, the top badge and tone never claim full success; stale notices are cleared when a repair settles.
- **Motion and focus polish**: subtle entrance/state transitions on the repair result and progress cards, a consistent keyboard focus ring, and full `prefers-reduced-motion` opt-out.

## Features

- **Scheduled checks**: minutes / hours / days / daily-at schedules, checks on start, yields while sessions are busy, backs off after failures.
- **Version management**: lists every installable version, pre-checks host compatibility and marks versions that cannot run here, one-click switch and rollback from history.
- **Per-version notes**: every version row expands to that version's release notes (CHANGELOG or GitHub Release), fetched only on demand.
- **Pre-upgrade backups**: the old package directory is backed up before each upgrade and can be restored in one click; backups, history and logs are pruned by retention.
- **Full snapshots (versions + config + data)**: record every installed plugin's version, its entry in `cordis.patch.yml`, and its data files under `~/.dsh` in one click, then restore all three later. **Snapshots can be exported to a file and imported on another machine**, which is how you migrate after switching devices or reinstalling. Only packages that differ are installed, config is written back whole, data files are written back verbatim.
- **Live install progress and cancel**: the progress bar shows the latest pnpm output line and elapsed time while installing, and offers a one-click cancel that stops the pnpm child process tree; packages already written are reported truthfully and a vanished old version is restored when needed.
- **Per-version ignore**: mark a version as "do not auto-upgrade" in the version list; scheduled cycles skip it while manual switching still works.
- **Optional pnpm wait tightening**: when enabled, only pnpm child processes started by this plugin get tighter network retry/timeout/concurrency settings (1 retry, 20s timeout, concurrency 4); your profile `.npmrc` / `pnpm-workspace.yaml` is not modified.
- **Commit fallback for release notes**: when neither CHANGELOG nor GitHub Release has notes for that version, the tag's commit titles are listed instead.
- **Health checks**: multiple updaters, patch entry-id collisions, duplicate tool names and missing directories — each hint can be ignored and restored.
- **Safety rails**: a profile snapshot before touching anything, on-disk version read-back after each serial install, automatic recovery of vanished packages, compatibility pre-checks before the bundle is unloaded.
- **One-click uninstall**: remove a plugin straight from the versions tab, through the same channel and lock as installs.

## Get started

Install from the plugins page with the repository URL:

```
https://github.com/CalmSun/dsh-aupdate
```

Or from the command line for a profile you control:

```sh
dsh plugin --profile desktop add dsh-aupdate@1.1.0
```

Restart DSH once afterwards (the host half loads on the next generation); then change settings from the `dsh-aupdate` row in the plugins page. The plugin queues itself last so it cannot swap itself out mid-update.

## Status and compatibility

| Item | Current source of truth |
| --- | --- |
| Source version | `1.1.0` · see [package.json](package.json) |
| Distribution | `npm` · [Releases](https://github.com/CalmSun/dsh-aupdate/releases) |
| Declared DSH range | `engines.dsh: >=0.2.0-rc.1` |
| Host tested this release | DSH `0.3.0-rc.2` (isolated profile and desktop profile) |
| Host Node.js | Not declared separately; follows the host |
| Development | [Issues](https://github.com/CalmSun/dsh-aupdate/issues) · [Changelog](CHANGELOG.md) |

Check the release notes for the version you install. Four versions — 0.4.1, 0.4.2, 0.7.3, 0.7.4 — were published to npm but have no commit whose `package.json` carries that number (they were published from the previous commit's state), so they have no tag and no release; see the note at the top of the [CHANGELOG](CHANGELOG.md).

Each switchable version is compared against this host's DSH version first: versions that cannot run here are marked and their button disabled — the host's gate only refuses after the bundle is gone, so it must not be allowed to get that far. A failed install does not lose the package: the directory is probed first, the on-disk version is read before and after, and a `vanished` package is restored to its previous version automatically.

[Detailed usage, configuration and troubleshooting](docs/guide.en.md) · [Support](SUPPORT.md) · [Security](SECURITY.md) · [Attribution](docs/BORROWED-FROM-UPGRADER.md)

## Development

Source checks need no install; both files are plain ESM:

```sh
node --check index.js && node --check client.js
node tools/check-repository.mjs
```

[Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/CalmSun/dsh-aupdate/issues/new/choose) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## Star History

<picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=CalmSun/dsh-aupdate&amp;type=date&amp;theme=dark&amp;legend=top-left"><img src="https://api.star-history.com/chart?repos=CalmSun/dsh-aupdate&amp;type=date&amp;legend=top-left" width="900" alt="dsh-aupdate Star History"></picture>

[Interactive chart](https://www.star-history.com/?repos=CalmSun%2Fdsh-aupdate&type=date) · [GitHub Stars](https://github.com/CalmSun/dsh-aupdate/stargazers)

The chart is generated by an external service from real star data; it may be cached or temporarily unavailable.

## Contributors

- [AdekSisn215](https://github.com/AdekSisn215): diagnosed the 503 on older hosts where the Cordis traceable proxy made `connection.admit()` throw `without inject`, and proposed unwrapping it via `Symbol.for('cordis.original')` ([PR #3](https://github.com/CalmSun/dsh-aupdate/pull/3), shipped in 1.0.4).

## License

[LICENSE](LICENSE) · MIT
