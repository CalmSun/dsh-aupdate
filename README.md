<p align="center"><img src="assets/icon.png" width="160" height="160" alt="dsh-aupdate 图标"></p>

<h1 align="center">dsh-aupdate</h1>

<p align="center">定时检查已装插件的 npm 新版本，串行安装、就地生效，不重启 DSH。</p>

<p align="center"><a href="https://github.com/CalmSun/dsh-aupdate"><img src="docs/assets/banner-zh-CN.svg" width="100%" alt="dsh-aupdate — 查看项目与使用说明"></a></p>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a></p>

[![Stars](https://img.shields.io/github/stars/CalmSun/dsh-aupdate?style=flat)](https://github.com/CalmSun/dsh-aupdate/stargazers) [![License](https://img.shields.io/github/license/CalmSun/dsh-aupdate)](https://github.com/CalmSun/dsh-aupdate/blob/main/LICENSE) [![npm](https://img.shields.io/npm/v/dsh-aupdate)](https://www.npmjs.com/package/dsh-aupdate) [![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.0--rc.1-4c6ef5)](https://github.com/CalmSun/dsh-aupdate/blob/main/package.json)

![版本管理](assets/screenshot-1-versions.png)

「插件」页顶栏的**版本管理**是主界面：工具条、四格现状数字、插件列表、更新记录、运行日志、关于。以上为 1.1.0 同系界面实拍，截图只裁取插件区域，不含侧栏与个人信息。

![版本级忽略](assets/screenshot-5-version-ignore.png)

展开任一插件的版本列表，每个版本旁都可以标记「不自动升级此版」；已忽略的版本带徽标，可随时恢复。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-1-zh-CN-dark.svg"><img src="docs/assets/feature-1-zh-CN-light.svg" width="260" alt="定时检查: 只读 dist-tags"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-2-zh-CN-dark.svg"><img src="docs/assets/feature-2-zh-CN-light.svg" width="260" alt="串行安装: 装后回读版本"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/feature-3-zh-CN-dark.svg"><img src="docs/assets/feature-3-zh-CN-light.svg" width="260" alt="就地生效: 不用重启"></picture>
</p>

## 一键兼容修复（1.0.9 起）

「版本管理」底部新增**一键修复兼容性问题**卡片。它会找出当前 profile 中已选、但因版本不兼容被 DSH 拒绝的插件：本地插件只修正过旧的 engines.dsh / DSH peer 声明，注册表插件换装兼容版本；变更前备份，宿主重载后回读，未激活或失败时自动恢复。需要改业务代码或依赖旧接口的插件不会被自动猜测修复，会给出原因与可执行命令。详细边界见[使用说明](docs/guide.zh-CN.md)。

## 预发布细分、GitHub Release 源与预发布标识

- **普通包的预发布 / `next` 检出**：开启「允许预发布」（`allowPrerelease`）后，普通 npm 包不再只盯 `latest`——默认同时查 `next` 标签（`prereleaseNextTag`），也可额外开启「扫描全量预发布版本」（`prereleaseAll`）。检出的候选与正式版一样经过忽略版本、大版本策略、DSH 兼容预检与失败抑制；`allowPrerelease` 关闭时这两项置灰不生效。
- **GitHub Release 更新源**：本地 `file:...tgz` 装的包（如 `dsh-ops`）即使 npm 上没发新版，也能从 GitHub Release 检出更新——默认按包内 `package.json` 的仓库地址自动识别（`githubReleaseCheck`），也可在设置里按「`包名 = owner/repo`」逐行指定仓库（`githubSources`）。下载的 `.tgz` 必须通过 SHA256 校验（优先 GitHub asset `digest`，回退 `SHA256SUMS`）与包名/版本/`engines.dsh` 预检，才用宿主 `dsh plugin add` 安装。三道安装闸、备份与自动回滚全部保留。
- **本地 tgz 包的版本管理**：本地 tgz 包在「版本管理」中显示 GitHub 徽标（不提供在线卸载按钮），展开可看到 GitHub Release 与 npm 的合并版本列表，手动切换不受自动检查总开关限制，回滚直接读按包备份目录。
- **预发布版本徽标**：更新列表、右下角提醒与版本管理列表中，形如 `x.y.z-alpha/beta/rc` 的预发布目标版本会额外显示「预发布」徽标（悬停提示是否来自 npm `next` 标签）。

## 1.1.0 细节打磨

- **修复状态按 profile 隔离**：最近一次修复结果与计划缓存都带上所属 profile 根，切换 profile 或改数据目录不会把上一份结果串进当前界面；获取修复计划失败时写入 `repairPlanFailed` 日志。
- **后台任务联动轮询**：一键修复或切版本在后台运行时，主页 `/state` 自动加速到 3 秒刷新；页面不可见时暂停 `/repair` 轮询，回到前台立即补一次。
- **结果判定更严谨**：「部分完成」里只要还存在「已修复但未验证激活」的条目，顶部徽标与配色就不会显示成已生效；修复结算后清掉旧提示，避免新旧消息并列。
- **细节与动效**：修复结果/进度卡加入轻入场过渡与状态色过渡，统一按钮、输入框与链接的键盘焦点环；`prefers-reduced-motion` 下全部关闭。

## 功能一览

- **定时检查**：分钟间隔 / 小时 / 天 / 每日四种节奏，启动即查、会话忙时自动让开、失败按抑制时长避让。
- **版本管理**：列出全部可装版本，按宿主兼容性预检标红装不上的版本，任意版本一键切换、按历史一键回滚。
- **逐版说明**：每个版本行可展开查看该版的更新说明（CHANGELOG 或 GitHub Release），点开才请求，不占 API 配额。
- **装前备份**：每次升级前把旧版本目录整份备份，可一键恢复；备份、更新记录、运行日志按保留期自动清理。
- **整包快照（版本 + 配置 + 数据）**：一键记下所有已装插件的版本、它们在 `cordis.patch.yml` 里的配置、以及 `~/.dsh` 下的数据文件；之后一键恢复；**快照可导出成文件、在新设备上导入**，用于换机器或重装后的迁移。版本只装与快照不一致的包，配置整份写回，数据文件原样写回。
- **健康体检**：多重更新器、补丁条目冲突、工具名冲突、目录缺失四类提示，可按条忽略、随时恢复。
- **运行进度与取消**：安装阶段在进度条下流式显示 pnpm 最后一行输出与已用时，支持一键取消本轮（会结束 pnpm 子进程树；已落盘的包按磁盘现场如实回报，必要时自动恢复被卸掉的原版本）。
- **版本级忽略**：在版本列表里把某个版本标成「不自动升级」；自动轮次跳过它，手动仍可切换。
- **可选的 pnpm 等待收紧**：开关开启后只对本插件拉起的 pnpm 子进程设置更短的重试/超时/并发（1 次重试、20 秒超时、并发 4），不改 profile 的 .npmrc。
- **更新说明提交兜底**：CHANGELOG 与 GitHub Release 都没有这一版说明时，退回该 tag 的提交记录列表。
- **安全兜底**：动手前留 profile 快照，串行安装后回读磁盘版本，装失败自动把包救回，兼容性预检在卸载 bundle 之前完成。
- **一键卸载**：版本页直接删除插件，与安装同一条通道、同一把锁。

## 开始使用

在插件页安装，填仓库地址：

```
https://github.com/CalmSun/dsh-aupdate
```

或者用命令行装到指定的 profile：

```sh
dsh plugin --profile desktop add dsh-aupdate@1.1.0
```

装完重启 DSH 一次（宿主半边需要新一世代才加载），之后在插件页 `dsh-aupdate` 那一行里改设置。
本插件在安装队列里把自己排到最后，避免在更新自己的过程中把自己换掉。

## 当前状态与兼容性

| 项目 | 当前依据 |
| --- | --- |
| 源码版本 | `1.1.0` · 以 [package.json](package.json) 为准 |
| 分发方式 | `npm` · [Releases](https://github.com/CalmSun/dsh-aupdate/releases) |
| DSH 兼容声明 | `engines.dsh: >=0.2.0-rc.1` |
| 本轮实测宿主 | DSH `0.3.0-rc.2`（隔离 profile 与桌面 profile） |
| 宿主 Node.js | 不单独声明，跟随宿主 |
| 开发状态 | [Issues](https://github.com/CalmSun/dsh-aupdate/issues) · [更新日志](CHANGELOG.md) |

已发布包以对应的 Release 说明为准。0.4.1 / 0.4.2 / 0.7.3 / 0.7.4 四个版本发布过 npm，但仓库里没有以该版本号提交的
`package.json`（当时拿前一提交的状态发布），因此没有对应 tag 与 Release，详见 [CHANGELOG](CHANGELOG.md) 顶部说明。

版本管理里的「可切换版本」按这台宿主的 DSH 版本逐个比对：装不了的版本标红、按钮禁用——宿主的闸门是在 bundle
已经卸下之后才拒绝的，不能让它走到那一步。装包失败不会把包弄丢：装前摸一次目录、装前装后各读一次磁盘版本，
判定 `vanished` 就按旧版本自动装回去。

[详细使用、配置与故障排查](docs/guide.zh-CN.md) · [获取帮助](SUPPORT.md) · [安全策略](SECURITY.md) · [来源说明](docs/BORROWED-FROM-UPGRADER.md)

## 开发与参与

源码检查不需要装依赖，两个文件都是纯 ESM：

```sh
node --check index.js && node --check client.js
node tools/check-repository.mjs
```

[Contributing](CONTRIBUTING.md) · [Report a bug](https://github.com/CalmSun/dsh-aupdate/issues/new/choose) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## Star History

<picture><source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=CalmSun/dsh-aupdate&amp;type=date&amp;theme=dark&amp;legend=top-left"><img src="https://api.star-history.com/chart?repos=CalmSun/dsh-aupdate&amp;type=date&amp;legend=top-left" width="900" alt="dsh-aupdate Star History"></picture>

[交互图表](https://www.star-history.com/?repos=CalmSun%2Fdsh-aupdate&type=date) · [GitHub Stars](https://github.com/CalmSun/dsh-aupdate/stargazers)

图表由外部服务按真实星标数据生成，可能缓存或暂时不可用。

## 贡献者

- [AdekSisn215](https://github.com/AdekSisn215)：定位了旧宿主上 Cordis traceable 代理导致 `connection.admit()` 抛 `without inject` 的 503 问题，并给出 `Symbol.for('cordis.original')` 解包方案（[PR #3](https://github.com/CalmSun/dsh-aupdate/pull/3)，已随 1.0.4 落地）。

## 许可

[LICENSE](LICENSE) · MIT
