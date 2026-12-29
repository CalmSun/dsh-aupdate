# dsh-aupdate — detailed guide

[← README](../README.en.md) · [简体中文](guide.zh-CN.md) · [Changelog](../CHANGELOG.md) · [Support](../SUPPORT.md)

Scheduled updater for the DSH plugins installed in a profile. It checks npm on an
interval, installs one package at a time, and applies the result without restarting
DSH. A settings page lets you change the policy, read the update history, roll
a bad version back, and watch the run log without leaving the page.

The full-page view ends with a **run log** card, so you never have to go open the
file: pick the last 100 / 200 / 500 / 1000 lines (200 by default), and turn on
auto-refresh to poll every 5 seconds while you are debugging. The pending write
queue is flushed before reading, so lines from the check you just triggered are
already there. Timestamps render in local time, rotation past 1 MB is called out,
and the total line count is shown.

The host WebServer authenticates and origin-checks these routes first. Since DSH 0.2.2
it passes the admitted Peer as the handler's third argument, and `/state`, `/logs`,
`/notes` and `/versions` use that decision directly. An anonymous route may pass
`undefined`, so detect whether the argument was supplied rather than whether it is
truthy. On DSH 0.3 do not call `connection.admit(req)` again: the connection service
reads `connection.authentication`, which the proxy from a dynamic inject scope was
not given, so the call throws `without inject` and our fallback turns it into 503 —
the page then reports that the backend route is not available.

Only an older host that passes no third argument falls back to `connection.admit` /
`requestRejection`: a rejection answers 401/403, and a missing or throwing
`connection` service answers 503. Checking only the loopback address is not an
admission decision — any web page in the browser can reach 127.0.0.1. `/state` and
`/logs` are gated too; they expose the whole settings object and read the log file
off disk.

The log is read through `GET /api/dsh-aupdate/logs?lines=N` only, with the count
clamped between 1 and 1000. There is no write path: the page can look, not edit.

### Install

Plugins page → Install → paste the repository URL:

```
https://github.com/CalmSun/dsh-aupdate
```

Restart DSH afterwards (the host half loads on the next generation). The plugin
installs itself last in the queue so it cannot swap itself out mid-update.

### Behaviour

- Runs a cycle according to `scheduleMode`, first after `firstDelayMinutes` when `checkOnStart` is on
- Reads only `/-/package/<name>/dist-tags` per dependency, never a full packument
- `@deepseek-ai/dsh-*` packages follow the `next` tag; everything else follows `latest`
- Packages installed via `link:` / `file:` / `workspace:` / `portal:` are skipped
- Installs go through the profile's own `dsh plugin add`, one at a time
- After each install the version is re-read from disk; a no-op is not reported as an update
- Successful installs are applied in place via HMR, deferred while subagents are running

### Schedule

`scheduleMode` picks one rhythm; each mode keeps its own value, so switching back
and forth never loses a setting.

| Mode | Setting | Meaning |
|---|---|---|
| `minutes` | `intervalMinutes` | Every N minutes (default, 1440 means daily) |
| `hours` | `everyHours` | Every N hours, 1 to 168 |
| `days` | `everyDays` | Every N days, 1 to 30 |
| `daily` | `dailyAt` | A fixed time each day, 24-hour `HH:MM` |

The timer is "schedule the next run after this one finishes", not a fixed tick: a
cycle can take minutes, and a fixed interval would overlap two of them. With a
`dailyAt` time that has already passed or is currently running, the next run goes
to the same clock time tomorrow instead of busy-looping on zero minutes.

Invalid values are never stored: a malformed time such as `25:00` or `abc` is
rejected and the previous value is kept, and an unknown mode falls back to
`minutes`. A typo should not silently stop the scheduler.

### Failure suppression

A `name@version` that failed to install is recorded and not retried for
`suppressHours` (default 6, 0 disables). The key includes the version, so a newer
release is still attempted — that is a new fact.

Without this, one broken version makes every cycle install it again and fail
again: the log fills up, pnpm stays busy, and the outcome is already decided. The
settings page shows which entries are currently suppressed and when they expire.
A successful install clears the record.

### Policy

| Setting | Default | Meaning |
|---|---|---|
| `exclude` | `[]` | Never update these; whatever is listed stays out of auto-updates |
| `allowMajor` | `true` | When off, stay within the same major version |
| `allowPrerelease` | `false` | When off, skip prereleases of regular packages; the `next` tag of official `@deepseek-ai/dsh-*` packages is still unaffected |
| `prereleaseNextTag` | `true` | Effective only when `allowPrerelease` is on: also check a regular package's `next` dist-tag besides `latest`, and pick it when newer and compatible |
| `prereleaseAll` | `false` | Effective only when `allowPrerelease` is on: also scan prerelease versions from cached `/versions` metadata (5-minute cache) instead of pulling the full `packument` every cycle |
| `githubReleaseCheck` | `true` | Let local `file:*.tgz` packages auto-detect a GitHub repository from their installed `package.json` `repository`/`homepage`/`bugs` fields and check Releases; explicit mappings bypass this switch |
| `githubSources` | `{}` | Explicit `package → GitHub repository` map (UI rows like `dsh-ops = T-Auto/dsh-ops` or a repo URL); mapped local tgz packages always check GitHub Releases |
| `idleOnly` | `true` | Hold off while anything is busy (see below) |
| `hotReload` | `true` | Apply in place after install instead of waiting for a restart |
| `maxPerCycle` | `0` | Installs per cycle; 0 means no limit |
| `sessionIdleMinutes` | `2` | Session must be quiet this long to count as idle; 0 judges by subagents only |
| `notify` | `true` | Announce available updates in the bottom-right corner, with plugin names and versions |
| `fastFetch` | `false` | Tightens network waits only for the pnpm child processes this plugin starts: 1 retry, 20s timeout, network concurrency 4 (injected through `pnpm_config_*` env vars; your `.npmrc` and `pnpm-workspace.yaml` are untouched) |
| `ignoredVersions` | `[]` | Per-version ignore list (`name@version`, up to 500 entries); automatic checks skip these target versions (`versionIgnored`) while manual switching still works. Maintained by the "Do not auto-upgrade / Auto-upgrade this again" button on each version row |
| `historyRetentionDays` | `3` | History retention in days; 0 = forever |
| `logRetentionDays` | `3` | Log retention in days; 0 = forever |

### Install progress, cancellation and diagnostics (since 1.0.7)

- While installing or applying, the progress bar shows the latest pnpm output line and elapsed time; `progress.line` in `/state` carries only the current line, never the whole stream.
- "Cancel this cycle" calls `POST /api/dsh-aupdate/run/cancel`. Only `checking` and `installing` phases are cancellable; `applying` (hot reload) has no interruptible child process, so the button is hidden then.
- Cancelling during the scan stops at the next batch boundary, marks the run `cancelled` with reason `runCancelledScan`, and never enters install.
- Cancelling during install sends `taskkill /PID <pid> /T /F` on Windows (SIGTERM then SIGKILL elsewhere), then reads each package back from disk: packages already written are kept and recorded as installed (`cancelled`); a vanished old version is restored with a cancellation-immune command (`ignoreCancel`); unfinished packages are not recorded as failure suppression; hot apply is skipped and the run ends `cancelled` or `partial` with reason `runCancelled` stating how many were installed.
- If hot apply still leaves entries inactive after its 800ms retry, the run is `partial`, reason `reloadInactive`, `lastRun.reloadInactive` lists them, and the result card shows a "Restart DSH needed" callout; a restart reloads the modules.
- If pnpm reports build scripts awaiting approval (`allowBuilds`, `Ignored build scripts`, `onlyBuiltDependencies`), the failure detail is prefixed with the package names to approve; the plugin never edits your config on its own.
- Release notes order: CHANGELOG.md, then GitHub Release tags, then the tag's commit titles (GitHub commits API, up to 20, `source: commits`).

## Retention

Update history and the run log keep **3 days** by default. Cleanup runs before every
scheduled check and once at startup; the settings page also has an immediate Clean now
button. Each retention can be set to 1 / 3 / 7 / 30 / 90 days or Keep forever.

A rollback and the update it reverses are always removed together. Rollback eligibility is
derived from rollback records — deleting only the rollback would make an already-reverted
downgrade roll back again — so pruning groups them and decides by the newest timestamp in
the group. Log lines are filtered by their leading ISO timestamp; lines without a parseable
one are kept rather than lost.

### When it acts

Two independent signals mean "busy". Either one skips the cycle and the next one
tries again:

- **A subagent is running**: swapping code would abort it, so it waits.
- **A session was just written**: any write under `$DSH_HOME/sessions` within
  `sessionIdleMinutes` means someone is working. Installing holds the pnpm lock
  for a long time and makes the UI sluggish, so it waits for a pause.

`agent.status` alone is not enough — measured behaviour is that status can stay
`running` long after a turn ends. Judging by it, updates would never land and the
UI would show no reason why. So the second signal uses session file mtimes: those
are disk facts. If the session directory cannot be read at all the answer is
"unknown", and an unknown result **does not** hold the update back — running on
schedule is better than stopping forever because one file was unreadable.

The settings page shows how long ago the last session write was and who holds the
lock, so "why has it not updated" needs no log reading.

### One install at a time

`dsh-aupdate` never runs two cycles at once, but it cannot control anyone else: a
manual `dsh plugin add`, the plugin UI in another window, or a second host process
all collide with a cycle, and pnpm's lock is per profile directory — the collision
is an `EPERM`.

So an install takes a `.aupdate-install.lock` in the profile directory (pid plus
timestamp) and yields with a clear "another process is installing" message when it
cannot have it. A lock older than 30 minutes is treated as a crashed holder and
taken over — otherwise one crash would block updating forever. Rollback uses the
same lock.

### Snapshot before touching anything

Before installing, the profile's `package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml` and `cordis.patch.yml` are copied to
`~/.dsh/aupdate-snapshots/<timestamp>/`, keeping the newest 3.

There is deliberately **no automatic restore**. Putting an old manifest back and
letting pnpm reinstall is a longer, riskier operation used to repair a possible
failure, and guessing wrong costs more than the original problem. The snapshot is
evidence; whether to use it is a human decision. It also keeps this feature
distinct from the per-package rollback below: that one is "I want the old
version", this one is "keep the scene".

### History and rollback

Every successful install is recorded with the package name, the previous version,
the new version, and a timestamp, in `~/.dsh/aupdate-history.json`. The settings
page lists them and can roll the most recent update back to its previous version.
A rollback applies once: the same downgrade cannot be replayed. It runs the same DSH
compatibility check as a version switch first: the host's gate only refuses after the
bundle is gone, so a rollback to a version that cannot load here would leave a half
installed plugin behind.

The list keeps a fixed height and scrolls inside its own box, so a hundred entries make
that one card longer instead of pushing the whole page down.

Repeated rows for the same package with an identical `from → to`, where neither is
a rollback, collapse into the newest one. Otherwise a single failing version would
pile up one row per cycle and bury the entry you actually want to return to.
`1.0 → 1.1` and `1.0 → 1.2` are different events and stay separate.

### Settings page

The row in the plugins page shows a summary and a full page. There is **no Save button**:
every change is persisted as you make it — coalesced into one request over 350 ms, sent
serially so two requests never write the same settings file at once — and re-schedules
immediately without a restart. A number field fires per keystroke; that does not become
one request per character. The same UI lives in **the plugins-page row** and in **the plugin config page**. Since 0.8.3 it is
no longer its own page under **Settings → Plugin updates**; the extra entry is the **Settings**
button inside the plugins-page Versions tab. The first time you open the app after upgrading, a
one-shot notice says where it went.

The layout follows the `dsh-cost-meter` settings page: stacked section cards, small section
headings, one-step-muted secondary text and two button tiers. "Last run" is no longer a run
of sentences glued with `·` but three stat cards (last check / packages checked / updates)
plus a status badge. Colours and borders come from the host theme variables
(`--dsw-alias-*`), so light and dark both hold; the stylesheet is injected once and every
selector is `dsh-au-` prefixed, so no host or other plugin rule is touched.

`exclude` is a checkbox list of the plugins actually installed in this profile, with
their installed versions, instead of a textarea you had to type package names into.
Search narrows the list; Select all / Clear only touch the rows currently shown, so
"search, then select all" means what you expect.

### No duplicated hints

The Last run card states the outcome once. Clicking Check now only adds a short
"Check finished" acknowledgment that clears itself after six seconds — it no longer echoes
the same reason plus a raw status word underneath. Status words are a localized fallback
used only when no rendered reason exists.

**About aupdate** now lives at the bottom of the **Versions** tab (moved out of the settings page
in 0.8.6): version, DSH version, changelog, source repository, issue tracker and Share (copies the
project URL; the URL is also selectable if the copy fails), laid out as two key/value columns with
the project URL on its own full-width row. External links use target=_blank with
rel=noopener noreferrer.

The Star row was removed from About: the very bottom of the page carries a Star bar styled after
`dsh-free-search` (`⭐ 顺手留颗 Star，作者能高兴一整天` with `行，给你一颗 Star` on the right),
and the whole bar links to the repository.

The last run's outcome (when, how many checked, how many updatable, how many installed,
why it failed) is persisted to `~/.dsh/aupdate-lastrun.json` and survives a restart. It
used to live in memory only, so every restart reset the card to "never run" and looked
like nothing had happened.

### Display language

The page offers **Display language**: follow the system, 中文, or English. It applies at
once and, like every other setting, is persisted immediately. The choice is stored in
`~/.dsh/aupdate-settings.json` (key `lang`), so another browser or machine opens the page
in the same language. Wording only — it changes no update behaviour.

## Version manager

The plugins page gains a **Versions** tab: it lists every installed plugin, the version you have,
and every published version of it. Click one and it switches. The switch uses the same install
path as the scheduled cycle — install, read the version back from disk, append a history row,
apply in place — so it shows up in Update history and can be rolled back again.

Each version is compared against this host's DSH version first: versions that cannot run here are
marked and their button disabled (the host's gate only refuses after the bundle is gone, so it
must not be allowed to get that far). Version lists are fetched per package on demand, never on
first paint: fetching packuments for a whole page of packages is unusably slow on a mirror.

This page also embeds aupdate's own settings (the **Settings** button in the toolbar), so there is
no need to switch back to the settings page.

The toolbar is: search, the primary button, Upgrade all, Upgrade the N selected, Registries,
Copy diagnostics, Settings.

The primary button follows **Install new versions**: when that is on it reads **Check and install**
(re-queries the registry and installs what it finds); when it is off it reads **Check only** (lists
what is newer, touches nothing). It used to be called "Check now" and always ran a check-only pass,
so anyone with auto-install on saw nothing installed and had to press Upgrade all afterwards.

**Upgrade all** always installs: it sends `force`, so the auto-install switch does not gate it (that
switch governs scheduled cycles, not a button someone pressed), and it reuses a lookup less than 10
minutes old instead of re-querying.

With auto-install off, plugins that can update are sorted to the top of the list: seeing them is the
decision, and burying them below the fold is the same as not finding them. With auto-install on the
sort is unnecessary, so the list stays alphabetical.
Registries, Copy diagnostics, Settings. The three numbers on top are **Needs attention** (the
installed version declares a DSH range this host does not satisfy, or the installed version is
unreadable — those bundles are likely not loaded at all, and upgrading cannot fix them),
**Upgradable**, and **Installed**.

The **Registries** panel lists the three presets, each with its own Test button (`/-/ping` and the
root URL are fired together and whichever answers first wins, inside a 5 s budget) and a switch; a
custom URL can be tested before it is used.


## Registry and compatibility pre-check

Under Settings, **Registry** has three presets plus a custom value: **Follow pnpm** (the default,
which changes nothing) / Official / China mirror / a custom `http(s)` URL. Once picked, both
version lookups and installs use it; an install only passes it to the child process as
`npm_config_registry`, so `~/.npmrc` and pnpm's own config are never touched.

When a mirror is in use the official registry is checked too, because "already up to date" may
only mean the mirror has not synced yet. Those are listed in the Last run card as
"mirror x.y.z → upstream a.b.c".

**Check DSH compatibility first** (on by default) reads the target version's manifest (a few KB)
before installing and compares `engines.dsh` (falling back to the `@deepseek-ai/dsh*` peer range)
against the running host. Unusable versions are kept out of the install queue and leave a log
line. When the DSH version cannot be read, **nothing is blocked** — a missed block is better than
blocking on a guessed version.
### Update notices

When a check finds updates, a notice appears in the bottom-right corner listing each
plugin and its current → new version; past eight it adds "and N more", and it closes
itself after 15 seconds. Long package names are truncated on the name side so the
versions stay visible, and past six entries the list scrolls. The Last run card on the
settings page lists the same plugins and version pairs. The notice follows the
`dsh-cost-meter` peak/off-peak switch alert: a **dot badge** at the top (Updated /
Update available), a title row with `×`, one body line saying it was applied in place
without a restart, then the scrollable plugin list and a right-aligned primary "Got it"
button. `Esc` closes it too, and the entrance animation is skipped under
`prefers-reduced-motion`.

**"Updated" is only claimed once an install actually happened.** `lastRun.updates` records
which new versions were *found* — it is populated even when auto-install is off, when the
idle gate holds the run back, or when an install fails. The badge, the notice title and the
Last run stat card therefore read `installed` (minus entries ending in `!failed`): a real
install says "N updated", a check-only run says "N can update", and neither number
impersonates the other.

The Last run timestamp renders as `26/11/26 12:38` — two-digit year/month/day plus
hour:minute in local time. Seconds are dropped because they only squeeze the stat card, and
the field order is fixed to year/month/day rather than following `Intl`'s locale order, so a
Chinese locale does not produce `2026/11/26`.
Each batch is announced once — the signature is kept in
`localStorage` — and turning "Tell me when updates are found" off silences it entirely
while the log and settings page keep recording.

### Tool

`plugin_updater` with an `action` argument: `check`, `update`, `state`, or `history`.

### Why it is cheap

- dist-tags only: 24 packages went from 2.88 MB to 655 B of traffic
- Installed versions are cached by `package.json` mtime and size, so a cycle does not re-read 24 files every run
- dist-tags carry a 10-minute TTL, and batches yield to the event loop
- Measured: 3.7 s for a 24-package cycle with everything cached and nothing to install
- The idle probe walks at most four levels with one `readdir` per level: 36 ms over 251 session files here
- `maxPerCycle` caps a single occupancy: pnpm holds its lock for the whole install, so 20 packages could keep a profile busy for tens of minutes; a cap lets the rest wait for the next cycle
- History and failure tables are both stamped by `mtime+size` instead of being cached forever — these files live in `~/.dsh` and are shared across profiles, so a record another process just wrote must be visible immediately

### Logs

`~/.dsh/aupdate.log`, flushed on write and rotated when it grows. Setting overrides
live in `~/.dsh/aupdate-settings.json`.

The page renders the log newest first, so whatever just happened is at the top of the
box instead of at the bottom of a scroll. During installation it writes "Installing N/M:
<name>" for each package and, past two minutes on any one package, an explicit slow-install
notice — pnpm buffers network warnings until the command ends, so there needs to be an
anchor in the meantime. The settings page polls /state every three seconds while it is open, so progress
from an automatically scheduled cycle shows up too — not only one started by the button.

Log lines are stored as an event code plus its arguments, not as finished sentences, so
switching **Display language** re-renders history too. Lines written before 0.6.2 are
sentences and stay exactly as they were.

Reasons are events as well: the last run's reason, why a package was skipped, and the
hot-apply outcome are all stored as `{ code, args }` and rendered from the same template
tables. Free text that we did not write — pnpm errors, a host-requested restart, the lock
holder — passes through untranslated, because translating it would only mislead.

You can read this file straight from the settings page (see above). Point it
elsewhere with `DSH_AUTO_UPDATE_LOG`.

## One-click compatibility repair (1.0.9)

The repair card at the bottom of Versions reads the current host state and lists selected bundles explicitly rejected by native pluginManager with incompatible-version. It shows the host version, source, old and proposed requirements, and target version. Only eligible projects are changed; disabled or unrelated plugins are not touched.

- **Local link:/file: sources:** only engines.dsh (when present) or outdated DSH peer ranges are changed. Other fields stay intact. Atomic replacement preserves indentation, line endings and inline comments without modifying other names of a hard-linked manifest. Source code, user configuration, registry packages under node_modules, and host installation files are not modified. Legacy remote.<namespace> access needs an API migration; the card reports file, line, pattern and copyable commands for manual or upstream repair.
- **Registry sources:** pick the highest non-deprecated stable compatible release from the same registry, including an older release when needed. Reinstall through the profile command channel with backups of the original package and profile files. Installation failure, version mismatch or rejection on readback restores the item changed by this repair. A missing compatible version, unparseable target, unmanageable bundle or unreachable registry is reported instead of guessed.
- **Verification and rollback:** native readback must show an enabled bundle with no compatibility error, live declared rows whose fibers are active, and no diagnostic before the UI reports verified activation. That does not exercise every business feature. If hot apply is disabled or the host requests a restart, the card only reports files saved and pending a restart. With no native verifier, it reports that a reload was requested and activation was not verified. Rollback checks versions/hashes and refuses to overwrite your subsequent manual edits. It restores only this repair's items.
- **Recovery and coordination:** originals and JSON records live under aupdate-repairs in the plugin data directory. Repair shares busy state and the profile lock with installation, version switching and uninstall. It never grants allow-version, which only waives a risk check, and does not redo manual repairs that are already compatible.
- **Interfaces:** GET repair returns the plan, progress and recent result; POST repair starts work in the background; POST repair/rollback reverts a specific record. POST accepts JSON objects up to 4 KiB. The plugin_updater tool also supports action: repair.

Commands must name the intended profile and an existing compatible release. A regular profile uses dsh plugin --profile <profile> add <package@version>. Manage a desktop profile through its desktop-provided CLI rather than another terminal while the desktop app is running; diagnostics show the applicable entry. Never use allow-version as a substitute for a repair.
