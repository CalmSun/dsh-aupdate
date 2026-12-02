<p align="center"><img src="assets/icon.png" width="160" height="160" alt="dsh-aupdate icon"></p>

<h1 align="center">dsh-aupdate</h1>

<p align="center">Scheduled updater for the DSH plugins installed in a profile — serial installs, applied in place, no restart.</p>

<p align="center"><a href="https://github.com/CalmSun/dsh-aupdate"><img src="docs/assets/banner-en.svg" width="100%" alt="dsh-aupdate — Project and usage guide"></a></p>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a></p>

[![Stars](https://img.shields.io/github/stars/CalmSun/dsh-aupdate?style=flat)](https://github.com/CalmSun/dsh-aupdate/stargazers) [![License](https://img.shields.io/github/license/CalmSun/dsh-aupdate)](https://github.com/CalmSun/dsh-aupdate/blob/main/LICENSE) [![npm](https://img.shields.io/npm/v/dsh-aupdate)](https://www.npmjs.com/package/dsh-aupdate) [![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.0--rc.1-4c6ef5)](https://github.com/CalmSun/dsh-aupdate/blob/main/package.json)

![Versions tab](assets/screenshot-1-versions.png)

The **Versions** tab in the plugins page is the main screen: toolbar, four status numbers, plugin list, update history, run log, about.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-1-en-dark.svg"><img src="docs/assets/feature-1-en-light.svg" width="260" alt="Scheduled checks: dist-tags only"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-2-en-dark.svg"><img src="docs/assets/feature-2-en-light.svg" width="260" alt="Serial installs: read the version back"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-3-en-dark.svg"><img src="docs/assets/feature-3-en-light.svg" width="260" alt="Applied in place: no restart"></picture>
</p>

## Get started

Install from the plugins page with the repository URL:

```
https://github.com/CalmSun/dsh-aupdate
```

Or from the command line for a profile you control:

```sh
dsh plugin --profile desktop add dsh-aupdate@0.9.10
```

Restart DSH once afterwards (the host half loads on the next generation); then change settings from the `dsh-aupdate` row in the plugins page. The plugin queues itself last so it cannot swap itself out mid-update.

## Status and compatibility

| Item | Current source of truth |
| --- | --- |
| Source version | `0.9.10` · see [package.json](package.json) |
| Distribution | `npm` · [Releases](https://github.com/CalmSun/dsh-aupdate/releases) |
| Declared DSH range | `engines.dsh: >=0.2.0-rc.1` |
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

[交互图表](https://www.star-history.com/?repos=CalmSun%2Fdsh-aupdate&type=date) · [GitHub Stars](https://github.com/CalmSun/dsh-aupdate/stargazers)

图表由外部服务按真实星标数据生成，可能缓存或暂时不可用。

## License

[LICENSE](LICENSE) · MIT
