# 更新日志

本文件记录每个版本的变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

每个 GitHub Release 的说明与此处对应，内容均来自实际提交。

> **关于 0.4.1 / 0.4.2 / 0.7.3 / 0.7.4**：这四个版本发布到了 npm，但仓库里没有以该版本号提交的
> `package.json`（是拿前一个提交的状态发布的）。因此它们**没有对应的 git tag 与 Release**，
> 也不在下面的 `## [x.y.z]` 列表里。要装请用 npm 版本号，或直接装 latest。

## [Unreleased]

- 普通包预发布细分检查：`allowPrerelease` 开启后，新增 `prereleaseNextTag`（默认开，额外检查 npm `next` 标签）与 `prereleaseAll`（默认关，扫描未挂标签的预发布版本）两个子开关。
- GitHub Release 更新源：新增 `githubReleaseCheck`（默认开）与 `githubSources` 显式仓库映射；本地 `file:*.tgz` 包可自动从 `package.json` 识别 GitHub 仓库并检查 Release，下载后强制 SHA256 与 `engines.dsh` 校验再经宿主 `plugin add` 安装；支持本地 tgz 包的合并版本列表、手动切换与按包备份回滚；原 tgz 文件已丢失时拒绝用 npm 同名包冒充救回或回滚。
- 预发布版本标识：`x.y.z-alpha/beta/rc` 形式的预发布目标版本在更新列表、提醒与版本管理中显示「预发布」徽标（next 标签来源带悬停说明）。

## [1.1.0] — 2026-12-27

在 1.0.9「一键兼容修复」基础上做细节打磨与状态一致性收口，保持功能范围不变，重点降低跨 profile 串状态与后台任务刷新滞后的风险。

### 修复

- **修复状态按 profile 隔离**：`lastRepair` 与 `repairStatusCache` 都记录所属 profile 根，读取时按当前 `repairRoot()` 校验；切换 profile 或测试数据目录时，不会把上一份修复结果与计划缓存串进当前界面。
- **修复计划错误留痕**：`GET /repair` 构建计划失败时写入 `repairPlanFailed` 日志，便于排查而不把异常丢给前端。
- **后台任务联动刷新**：`/state` 新增 `switching` 字段；主页轮询在 update / repair / switch 任一后台任务运行时加速到 3 秒，避免修复完成后四格统计卡停在旧值。
- **修复轮询可见性**：`RepairCard` 在页面隐藏时暂停 `/repair` 轮询，回到前台由 `visibilitychange` 立即补一次，降低后台标签页的请求量。
- **结果判定与提示**：「部分完成」里若仍有「已修复但未验证激活」的条目，顶部徽标与配色不再显示成已生效；修复结算后清掉上一轮的启动失败提示。

### 界面与测试

- 修复结果与进度卡加入轻入场过渡与状态色过渡；统一 `button / input / summary / a` 的键盘焦点环；`prefers-reduced-motion` 下全部关闭。
- 新增 `aupdate-110-test.mjs`（10 条断言），覆盖 profile 隔离、切换/修复轮询节奏、未验证项徽标、焦点环与减少动态效果；全部 33 个 `aupdate-*.mjs` 测试通过。
- 同步 README 中英文、详细说明与 npm 包描述到 1.1.0；截图保持只裁取插件区域，不含侧栏与个人信息。

## [1.0.9] — 2026-12-25

### 新增

- **一键兼容修复**：在「版本管理」底部新增修复卡片。它只列出已选且被当前宿主以 incompatible-version 拒绝的 profile bundle，并展示宿主版本、本地/registry 来源、旧声明、修复前范围和目标版本。可自动处理的本地插件只修正过旧的 engines.dsh 或 DSH peer 声明；登记在 npm registry 的插件换装兼容的正式版本，必要时可以降级。来源、版本范围和目标版本的原始数据来自宿主与 registry，不会原地修改依赖包。
- **修复安全与可追溯**：本机文件原子替换，保留原 manifest 的缩进、换行与同行注释，避免原地写入导致硬链接的其他名称随之改变。修改或换装前保留原文件或原包备份；任何安装失败、热重载拒绝、版本不符或回读未激活时仅恢复本次修复的项目。用户后续手动改动过的文件不会被覆盖；不支持自动处理的项目保留可复制的中英文诊断与命令。绝不自动执行 allow-version 风险豁免。
- **真实激活回读**：宿主热重载后经原生 pluginManager 读取 bundle 状态与活动条目；只有目标 bundle 已启用、没有兼容性错误、声明条目 fiber 为 active 且无诊断时才显示「已验证激活」。此项不代表业务操作已通过验收。需要重启时单独提示；未提供原生回读时显示等待验证。
- **接口和工具**：HTTP 增加 repair 计划/进度/最近结果、后台修复和按记录回滚入口（与旧接口共用宿主准入）；plugin_updater 增加 action: repair，返回 status、repaired、unrepaired、installed/skipped 等字段。修复与更新/切版本共用忙状态和 profile 锁，状态只保留轻量进度/最近结果，完整计划由 GET repair 按需读取。
- **文档**：同步版本号、说明和更新日志。

## [1.0.8] — 2026-12-17

在真实重启后的 DSH 1.0.7 界面与路由上实测发现并修复几处取消/提示缺陷，同时更新展示截图与文档。

### 修复（实测发现）

- **扫描阶段取消不生效**：1.0.7 的取消只在 pnpm 子进程存在时起作用；点「检查并安装」后的扫描阶段（约 10 秒）点「取消本轮」只会把 `cancelRequested` 置真，扫描仍会跑完，更新轮次甚至继续进入安装路径。现在每批开始与每个包查询前都检查取消信号，取消后立即停止后续查询；状态记为 `cancelled`，原因 `runCancelledScan`（新增中英文模板），不进入安装，也不会被写成「没有更新」。
- **热生效阶段仍显示取消按钮**：`applying` 阶段子进程已退出，点取消没有可中断的对象。`cancelActiveRun()` 现在只在 `checking` / `installing` 阶段返回 true；`/state` 新增 `cancellable` 字段，界面据此隐藏取消按钮，`runCancelled` 原因区分「已装好 N 个」与「没有安装任何插件」。
- **取消时已落盘的批量安装结果未标 `cancelled`**：`installBatch` 中落盘版本等于目标版本的包现在也带 `cancelled: result.cancelled === true`，与逐包路径一致，结果卡能如实显示取消时哪些已装好。
- **恢复「自动升级」后提示文案仍是旧状态**：版本行点「恢复自动升级此版」成功后会一直显示「此版本被标记为不自动升级」的提示；现在按操作结果显示新的 `versionUnignoredNote`（中英文）。
- **`cancelActiveRun()` 在直接驱动 `runOnce` 时被空闲守卫短路**：仅当既没有运行中的轮次也没有活动子进程时才返回 false；有活动子进程即可取消。恢复命令 `ignoreCancel` 不受取消信号影响，已在真实 Windows 子进程上测试。

### 展示与文档

- 重新截取运行中 1.0.7 的界面截图，并只裁取右侧插件区域（1160×956），去掉侧栏、账户名、会话列表、个人目录路径等无关信息；替换 `assets/screenshot-1-versions.png`、`assets/screenshot-2-settings.png`，新增 `assets/screenshot-5-version-ignore.png`，移除含个人路径信息的旧截图 `screenshot-3-exclude.png`、`screenshot-4-history-log.png`。
- README 中英文嵌入主界面与版本级忽略截图；`docs/guide.zh-CN.md` 与 `docs/guide.en.md` 补充 `fastFetch`、`ignoredVersions` 设置说明与「安装过程、取消与诊断」章节；`package.json` 描述与关键词更新到当前能力面。
- 新增/扩充测试 `aupdate-107-test.mjs`（由 23 条增至 34 条）：真实 `cmd.exe` 子进程流式输出与取消、`ignoreCancel` 恢复、扫描阶段取消提前结束且不进入安装、各静态标记。

## [1.0.7] — 2026-12-17

按竞品调研优先级补齐「安装过程可观测可取消、pnpm 等待优化、版本级忽略、需重启提示、说明兜底与构建批准提示」。

### 新增

- **安装过程流式进度与一键取消**：安装阶段进度条下方实时显示 pnpm 最新一行输出（只保留当前行，不把整段流塞进 /state）与已用时；进度条旁新增「取消本轮」按钮（`POST /run/cancel`）。取消会向本插件拉起的 pnpm 子进程树发 `taskkill /T /F`（其他平台 SIGTERM→SIGKILL），装到一半已落盘的包照常回读：已装好的记录、被卸掉的旧版按既有逻辑自动恢复，已取消的不计入失败抑制；取消后跳过热生效并如实报 `cancelled/partial`（原因 `runCancelled`）。
- **版本级忽略（`ignoredVersions`）**：设置覆盖层保存 `pkg@version` 清单（最多 500 条）；扫描自动更新目标时跳过（原因 `versionIgnored`）；版本列表每行新增「不自动升级此版 / 恢复自动升级此版」按钮和「已忽略此版本」徽标，手动切换仍可用。
- **可选的 pnpm 网络等待收紧（`fastFetch`，默认关）**：开启后仅对本插件拉起的 pnpm 子进程 env 注入 `pnpm_config_fetch_retries=1`、`pnpm_config_fetch_timeout=20000`、`pnpm_config_network_concurrency=4`、`pnpm_config_fetch_concurrency=4`（已用本机 pnpm 11 验证 `config get` 能读到这些 `pnpm_config_*` 变量）；不改 `.npmrc` 或 `pnpm-workspace.yaml`。设置页「安装源」区新增开关。
- **需重启提示块**：上一次结果含 `reloadInactive` 或 `reload=restart` 时，卡片显示醒目的「需重启 DSH」说明块（含未恢复条目清单），把 1.0.6 的 `partial` 结果讲清楚。
- **pnpm 构建批准提示**：识别 `allowBuilds` / `Ignored build scripts` / `onlyBuiltDependencies` 等错误文本，在安装失败详情前附加「需要批准构建脚本：包名…」提示；不自动改配置。
- **更新说明提交兜底**：CHANGELOG 与 GitHub Release 都拿不到时，按 `v<version>` 询问 GitHub commits API（最多 20 条）列提交标题，标为 `source: commits`。
- **测试**：新增 `aupdate-107-test.mjs`（23 条断言）。

### 兼容性说明

- `aupdate-105-test.mjs` 的版本断言此前要求等于 1.0.5，已改为「主 1.0、次≥5」形态；其余既有测试保持通过。
- 本轮未接入 `updateBundle`、宿主重启助手或 WebDAV/Gist 云同步：宿主原生接口在不同 0.2.x/0.3.x 版本上契约不确定，云同步会增加凭据与冲突面；当前以子进程 env 与公开路由实现，风险更低。

## [1.0.6] — 2026-12-17

修正就地生效（hotApply）对宿主「条目未激活」异常的判定：pkg 已经全部装好、只是个别插件条目在重载瞬间没恢复时，不再把整轮报成「失败」。

### 背景

2026-12-17 15:08 的一轮自动更新里，dsh-cost-meter、dsh-providers-hub、dsh-tokenbank、dshmarket 四个包均已安装成功并写入磁盘，但随后的就地生效被记为失败：宿主 `hmr.reconcileProfile` 抛出 `dsh: warning: 2 entries did not activate rea-mcp (@deepseek-ai/dsh-mcp-client): failed to import: Error: ENOENT … dsh-mcp-client\node_modules\@deepseek-ai\schemastery\lib\index.mjs argus-mcp (…)`。这次 pnpm 批量更新把 `@deepseek-ai/schemastery` 从嵌套目录提升到 profile 顶层，运行中的进程仍按旧路径解析导致两条 MCP 配置未能重新激活。

### 修复

- **识别宿主的激活拒绝**：新增 `activationFailureOf(error)`，从错误文本解析条目数、每个条目的 `id (name): detail`，完整原文保留（上限 2000 字符）而不是只留 400 字符截断。
- **有限重试**：`hotApply` 第一次遇到这类异常时，等待 800ms 后再调用一次 `reconcileProfile`；成功则照常返回 `done`。
- **重试用尽如实报需重启**：返回 `status: 'restart'`、`reason: { code: 'reloadInactive', args: [数量, 条目名列表, 首条细节] }`，并带 `entries` 清单与 `warnings`。`applyUpdates` 因此把整轮标为 `partial`（部分完成）而不是 `failed`，结果原因写明「热生效未完成：N 个插件条目没有恢复运行（…）；已安装的新版本已经写入磁盘，请重启 DSH…」。真正的异常（例如 `HMR is disposed`）仍是 `failed`，不重试。
- **持久化与界面**：`lastRun` 新增 `reloadInactive: { count, names, entries }`，`readLastRun` 与 `/state` 的 `lastRun` 一并透出；日志模板新增 `hotApplyRetry` 与 `hotApplyInactive`（中英文）。
- **切换版本不误伤**：`switchVersion` 不再把 `reloadInactive` 当作该版本「加载不起来」而自动退回并拉黑；它属于宿主重载其它条目时的环境问题，包本身已装入并落盘。

### 测试

- 新增 `aupdate-106-test.mjs`（19 条断言）：首次未激活重试一次成功→done 且 reconcile 调两次；两次都未激活→restart + reloadInactive（条目数 2、名字 `rea-mcp、argus-mcp`、entries 数组、完整原文保留）；普通异常仍 failed 且不重试；warnings/pending/restartReason 语义不变；源码标记。
- `node --check`、`tools/check-repository.mjs`、`tools/check-admit-request.mjs` 与全部 31 个 `aupdate-*.mjs` 通过。

### 说明

- 这次现象的上游原因是宿主 HMR 与 pnpm 重新提升依赖后的 Node 模块解析缓存不一致；插件侧只能如实报告并有限重试，不能保证重试一定成功。若仍显示 `reloadInactive`，请完全重启 DSH 后确认条目是否恢复。

## [1.0.5] — 2026-12-16

界面动效与加载体验打磨、轮询与渲染的性能优化，并修两处小问题。所有动效只改 `transform` / `opacity` / 颜色，不触发布局，且完整支持 `prefers-reduced-motion`。

### 界面与动效

- **拨动开关**：设置卡片里的开关从原生 `accent-color` 复选框换成自绘的胶囊轨道 + 圆形滑块，滑块走 spring 曲线平移；原生 `checkbox` 仍作透明的可访问性载体，保留 Tab / 空格 / 读屏语义与 `focus-visible` 描边。
- **运行进度条**：`/state` 的 `progress` 有值时，在「上一次」卡片里显示进度条——安装阶段按 `index/total` 显示确定进度并平滑过渡，生效（applying）阶段显示不确定滑条；保留原文字徽标，并补上 `role="progressbar"` 与 `aria-valuenow`。
- **加载骨架**：自动更新卡片首次加载、日志刷新、版本管理首屏（包列表、更新记录等）改为闪光骨条占位，不再先闪「…」「暂无记录」再被数据顶掉；版本页用 `loaded` 标志门控，请求失败后仍显示空态而不是永久骨架。
- **入场与微交互**：标题与卡片依次轻量上浮入场；标题左侧加渐变竖条；卡片悬停描边加深并带一层很轻的投影；统计格悬停上浮 2px；按钮悬停上浮 1px、按下回弹微缩（spring 曲线）。
- **版本列表**：展开的版本表与更新说明带轻微展开动画；当前版本所在行有淡绿底与左侧标线；展开按钮补上 `aria-expanded`；滚动条改成细圆角滑块（只作用于插件自己的容器）。
- **通知卡**：入场带回弹，底部新增与自动关闭同时长的倒计时线；手动关闭或到点关闭都先淡出再移除，并清理定时器。
- **减少动态效果**：`@media (prefers-reduced-motion: reduce)` 下关闭全部动画与过渡，进度条退化为静态条。

### 性能

- **版本管理轮询**：页面不可见时跳过 15 秒 / 3 秒的 `/state` 轮询，切回可见立即补一次；`LogCard` 的 5 秒自动刷新同样在后台暂停，回到前台立刻补刷。
- **相同状态不重渲染**：`VersionsTab` 的 `reload` 对前后两次 `/state` 做序列化比较，内容一致时复用旧 state 对象，React 跳过整棵版本列表与下方卡片的重渲染。
- **更新提醒**：`startUpdateNotifier` 在窗口隐藏时不拉 `/state`，改为 30 秒后再看；回到前台由 `visibilitychange` 立即检查一次；增加执行中标志，避免重叠请求。

### 修复

- **切换显示语言后已展开的更新说明不跟着切**：`ReleaseNotes` 的 effect 依赖补上 `LANG`，会按新语言重新取正文。
- **`aupdate-102-test.mjs` 写死日期导致过期**：用例把 `2026-12-16T00-00-00-000Z` 当「比刚创建的快照更新」的 id，跨过该时刻后它排不到第一，两条例行断言因此失败。改为相对当前时间 +1 分钟生成 id。

### 测试

- 新增 `aupdate-105-test.mjs`：用假 `__ModuleLoader__` / 假 React / 假 ctx 加载 `client.js` 并调用 `apply()`，验证三个槽位注册（且不注册 `settings.section`）；并静态断言 1.0.5 的开关、骨架、进度条、通知倒计时、当前行高亮、`aria-expanded`、语言依赖、隐藏时暂停轮询、同态不重渲染、CSS 新增类与花括号配平、`prefers-reduced-motion` 兜底。
- `node --check index.js`、`node --check client.js`、`node tools/check-repository.mjs`、`tools/check-admit-request.mjs` 与全部 30 个 `aupdate-*.mjs` 通过。

## [1.0.4] — 2026-12-15

修低版本宿主兜底的准入：先解包 Cordis traceable 代理，再以真实 connection 实例调用 `admit` / `requestRejection`。思路移植自 GitHub PR #3（AdekSisn215）。

### 修复

- **旧宿主兜底路径上 `connection.admit()` 可能因 traceable 代理抛 `without inject` 而回 503**：`serviceOf(scope, 'connection')` 经 `reflect.get` 拿到的是 Cordis 的 traceable 代理而非服务实例；宿主 0.2.3 起，代理的 `get` 会把 `authentication` 这类「名字恰好也是已注册服务」的属性读取转发到调用方 ctx，本插件没 inject `connection.authentication`，`admit.call(connection, req)` 内部读 `this.authentication` 就抛错，被 `admitRequest` 的 catch 收成 503。现在先 `propOf(connection, Symbol.for('cordis.original'))` 解包，得到对象/函数就以真实实例为 `this` 调用 `admit` 或 `requestRejection`；取不到、为 null 或 getter 抛错时退回原 `connection`，行为不变。
- 说明：DSH 0.3 的主路径自 1.0.0 起已改为直接沿用宿主传入的第三参（不再二次调用 `admitRequest`），不受此问题影响；本次加固的是 handler 收不到第三参时走的兜底路径。权限语义未变：决定仍由宿主的 `connection.admit` 做出，无 connection、无可用方法、调用抛错一律 503，rejection 状态照常透传。
- 导出 `admitRequest` 供测试直接调用。

### 致谢

- 感谢 GitHub PR #3 的作者 AdekSisn215 定位问题并给出 `Symbol.for('cordis.original')` 解包思路；该 PR 分支基于 0.9.27、与当前 main 冲突且版本号为已停用的 0.9.28，这里把核心改动移植到 1.0.3 之上。

### 测试

- 新增 `aupdate-104-test.mjs`（离线，不需要真实宿主）：traceable 代理下放行、拒绝 401 透传、非数字 rejection 回 403、普通对象不变、旧宿主 `requestRejection` 经代理、缺 connection 503、original 无准入方法 503、original getter 抛错回退 503、admit 抛错 503、original 为 null 回退 connection。
- 全部 29 个测试文件通过；`node --check index.js`、`node --check client.js`、`tools/check-repository.mjs` 通过。

## [1.0.3] — 2026-12-15

修整机快照漏插件：数据文件改为有界递归收集（只收能归属到已装插件的文件），并把 link:/file: 本地插件也记进快照。

### 修复

- **数据文件漏掉一批插件**：以前只按「`~/.dsh` 顶层条目名 == 包名归一后的短名」匹配。实测很多插件的数据目录名与包名对不上（`dsh-mneme` → `memory/`、`dsh-providers-hub` → `jet-hub/`、`dsh-connect-workbuddy` → `workbuddy-vault/`、`dsh-email` → `data/dsh-email/`、`dsh-cost-meter` → `storages/cost-meter/`、`@montersy123/dsh-skill-market` → `storages/@montersy123/dsh-skill-market/data/`），这些插件的数据全被漏掉。现在 `collectDataFiles()` 在 `~/.dsh` 下做有界递归（最多 5 层，跳过 `profiles/plugins/sessions/attachments/cache/logs/...` 等运行时与大目录，跳过任何层级的 `cache/node_modules/tmp` 与 `ledger.json.*` 明细目录），把 `.json/.jsonl/.yaml/.yml/.ini/.conf/.cfg/.txt/.md` 的小文件都收进快照。
- **归属与范围**：按包名短名或别名表（`DATA_ALIASES`）认出归属的才收，记到对应包名下并计入 `dataCount`；认不出归属的一律不收——实测那里面是宿主自己的凭据（`.credentials.yaml`、`relay*.json`）、未安装插件留下的旧数据（`our-free-model/` 等）与别的集成配置（`integrations/`），不是「已装插件的数据」。
- **本地插件（`link:` / `file:` / `workspace:` / `portal:`）被漏出快照清单**：`dependencyFacts` 为可更新性过滤了它们，快照却因此漏掉。新增 `snapshotPackageRows()`：profile 声明的所有已装依赖都记，本地插件条目附带 `spec`。恢复时本地插件不走 npm（`pnpm add pkg@版本` 对它们没有意义），记入 `localSkipped` 并在界面提示「本地插件不走 npm，未重装」。

### 限额调整

- 单文件 256KB → 4MB、单包 2MB → 8MB、单张快照 16MB → 32MB：真实数据里有 2.2MB 的 cost-meter 账本、近 1MB 的 mneme 记忆 md。`memory.db`（150MB）这类大二进制仍被文件上限挡掉，不会进快照。
- `DATA_EXTS` 增加 `.md`（mneme 的 `memory/*.md` 是文本记忆）。

### 仍不收的

- `memory/memory.db`（SQLite，约 150MB）、`data/dsh-email/contacts-v2.sqlite3` 等二进制数据库；`skills/`、`sessions/`、`attachments/`、浏览器配置、运行时等大目录。
- 任意层级名字带 `cache` 的目录与文件（`jet-hub/cache`、`storages/session_projcache`、`overview-cache.v3`、`registry-cache.json`…）与任意层级的 `sessions/`——实测 `storages/session_projcache/sessions/` 有 289 个会话缓存文件、约 13.5MB，不能当插件数据收。
- 无归属的文件：未安装插件的旧数据（`our-free-model/`、`channel-pack/` 等）、别的集成配置（`integrations/`）与宿主凭据。
- **注意**：归属到已装插件的文件按原样收进快照，其中可能包含插件自己的登录令牌或用户内容（如 dsh-connect-workbuddy 的 `workbuddy-vault/` 含 accessToken/refreshToken，dsh-easyrewrite 的 `EasyRewrited_Sessions/` 是会话改写记录，dsh-free-search 的 `free-search-payloads.json` 是工具载荷）。快照与导出的 JSON 是明文，请自行妥善保管。
- 点文件/点目录（`.credentials.yaml`、`.codearts-*`、`.workbuddy-*`…）与文件名含 `credential/secret/password/passwd/cookie/relay` 的凭据类文件——整机快照可以被导出、拷贝，不能把令牌与密码打包进去。
- `*.tmp` / `*.bak` 临时与备份副本。

### 测试

- 新增 `aupdate-103-test.mjs`：覆盖本地插件进清单并带 spec、恢复时列入 `localSkipped` 而不尝试 npm 安装、别名与嵌套目录的数据归属、无归属文件（`mystery-dir`、`our-free-model`、`integrations`）被排除、顶层与嵌套的 `sessions/`/缓存目录与缓存文件（`storages/session_projcache/sessions/`、`overview-cache.v3`、`registry-cache.json`）、点文件与凭据类文件、自身落盘、`.tmp` 被排除。

## [1.0.2] — 2026-12-15

修整机快照的数据目录错位：配置了备份目录之后，快照收不到真正的 ~/.dsh 插件数据，恢复也会写错位置；另修若干边界问题。

### 修复

- **整机快照的数据文件找错目录**（0.9.23 引入）：快照创建与恢复都用了 `aupdateHome()`，而它会优先返回用户设置的「备份目录」（如 `D:\下载\文档\backup`）。结果配置了备份目录之后：快照从备份目录里按名字找「插件数据」，真正的 `~/.dsh` 插件数据一个都收不到（日志里「数据 1 个文件」收的是导出目录里那份旧快照本身）；恢复时又把数据写进备份目录而不是 `~/.dsh`。新增 `dataHome()` 专指宿主数据目录（`~/.dsh`，测试可用 `DSH_AUPDATE_DATA_HOME` / `AUPDATE_HOME` 重定向），创建与恢复统一改用它；`/state.paths` 增加 `data` 字段。
- **dsh-aupdate 自己的落盘被当成插件数据收进快照**：`dataFilesOf` 对 `dsh-aupdate` 跳过，并排除 `aupdate-backups/exports/snapshots/version-snapshots` 四个目录。旧快照里已经收进去的旧快照文件不受影响，但新快照不会再自我嵌套。
- **批量安装部分成功时整份还原 manifest**：策略拒绝（minimumReleaseAge）后原来一律 `restoreManifests`，会把同一轮里已经装成功的包也退回旧 pin，而 `node_modules` 里已是新版，清单与磁盘对不上。现在只有「这一轮一个都没装成功」时才整份还原；快照恢复路径同理。`restoreManifests` 增加 `keep` 参数备用。
- **hotApply 的超时定时器未清理**：成功路径上 180 秒的 `setTimeout` 一直挂着，每热重载一次就多一个。改为在 `finally` 里 `clearTimeout`。

### 效率

- **`listVersionSnapshots()` 加缓存**：它要把每张快照 JSON 整份读出来（含 base64 数据，可达数百 KB），而 `/state` 每 15 秒被拉一次。现在按「目录 + 文件名 + mtime + 大小」做戳，没变化直接返回上次结果。

### 文案

- 整机快照说明里的「~/.dsh 下的数据文件」改为「宿主数据目录（~/.dsh）下的插件数据文件」，中英文同步。

### 测试

- 新增 `aupdate-102-test.mjs`：覆盖 `dataHome()` 与 `backupRoot` 分离（配置 backupRoot 后快照仍从 ~/.dsh 取数据、恢复到 ~/.dsh）、dsh-aupdate 自我排除、aupdate-* 目录排除、`restoreManifests` 的 keep 语义、`listVersionSnapshots` 缓存命中与失效。

## [1.0.1] — 2026-12-15

两块备份并存并改名为「离线包副本（按包）」与「整机快照（版本 + 配置 + 数据）」，同时补上交叉指引，说清各自分工与何时用哪个。本次没有功能变更，也不改数据结构。

### 变更

- **「按包备份」改名为「离线包副本（按包）」**：说明改为「每次安装或恢复前，把这个包的整个目录留一份副本；装坏了可以离线救回单个包，不联网。想连配置和数据一起备份，用下面的「整机快照」。」
- **「整包快照」改名为「整机快照（版本 + 配置 + 数据）」**：说明改为「记下所有已装插件的版本、cordis.patch.yml 的整份配置、以及 ~/.dsh 下的数据文件；可导出、可导入，用于换机器或批量试新版本。只救单个包请用上面的「离线包副本」。」
- 中英文文案同步更新，COPY.zh 与 COPY.en 的键保持完全对称。
- 同步更新安装命令、源码版本行与 Issue 模板中的版本占位符到 1.0.1。

### 说明

- 本次只改界面文案与版本号，不改任何功能逻辑，也不改数据结构或存储格式。

## [1.0.0] — 2026-12-15

适配 DSH `0.3.0-rc.2`：修复设置页整页 503 与 `plugin_updater` 工具结果被新宿主拒绝，并让装前兼容性判断真正对齐宿主的 semver 规则。

### 修复

- **设置页读不到设置、版本页空列表（后端路由全部 503）**：0.3 的 WebServer 已经在进入处理器前完成准入，并把 Peer 作为第三个参数（`(req, res, peer)`，匿名路由可为 `undefined`）传入。插件此前又调用一次 `connection.admit(req)`；连接服务内部的 `connection.authentication` 需要注入，而从动态 inject 作用域拿到的代理没有它，于是抛出 `without inject`，被 `admitRequest` 的 catch 统一变成 503。现在有宿主传来的第三参就直接沿用其准入结果（按参数是否传入判断，不按真假值），只有旧宿主不传第三参时才回退到 `admit` / `requestRejection`。四个 HTTP 路由都经这一处统一处理。
- **`plugin_updater` 的 `status` 在新宿主上直接报 schema 错误**：`output.schema` 把 `updates` / `installed` / `skipped` 声明为 `string[]`，而 status 分支把 lastRun 里的 `{ name, from, to }` 原样返回，宿主报 `value.updates[0] must be a string` 并丢弃结果。现在与 check/update 一样映射成 `包名 旧版本 -> 新版本` 字符串；`reason` 也先按当前语言渲染，不再把 `{ code, args }` 塞进模板得到 `[object Object]`。
- **HMR 把需要重启的改动误报为已热生效**：0.3 的 `hmr.reconcileProfile()` 用 `pending` 报告无法在本进程换掉的模块，仅看 `restartReason` 会把它当 `done`。现在 `pending` 非空返回 `restart`，新增原因 `reloadPending`，不再谎报已生效；`restartReason` 与 `warnings` 的原有优先级不变。
- **装前兼容性预检与宿主判定不一致**：宿主用 `semver.satisfies(runtime, range, { includePrerelease: true })`。旧实现遇到 `||` 一律放行，也不支持连字符区间，且 `^`、`~` 的预发布边界与 npm 不同；`engines.dsh` 存在但为空时还会错误地退回 peer，多个 dsh peer 只看第一条。现在本机实现了与 npm semver 7.8 一致的展开与比较（OR、比较符、连字符、通配、`^`、`~`、`~>`、预发布、构建元数据），并按宿主规则：有 `engines.dsh`（包括空串/非法类型）就只看它，否则所有 `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` peer 都要满足，只有 peer 的三个 `workspace:` 写法等价当前运行时；无效 range 不再当作放行。版本列表标红、装前拦截、健康体检三处统一使用同一个判定函数。
- 同步更新安装命令、源码版本与中英文指南的准入说明到 1.0.0。

### 验证

- 新增 31 例回归测试：覆盖新宿主三参（含 `undefined`）不再二次准入、旧宿主两参仍走 `admit`、拒绝回 401、`status` 输出符合 schema、`reason` 本地化、HMR 的 pending/restart/warning，以及 `||`、`^`、`~`、连字符、`engines.dsh` 独占、多 peer、`workspace:*` 等兼容性边界。
- 本实现与 npm semver 7.8.1（`includePrerelease: true`）做了 4,240 例定向差分和 21,000 例随机差分，零不一致。
- 在隔离的 DSH `0.3.0-rc.2` web profile 中实测：`GET /state`、`GET /logs`、`GET /versions`、`POST /state` 都从 503 恢复为 200，`dshVersion` 为 `0.3.0-rc.2`；真实镜像的 `dsh-ops@0.5.7`（OR 与预发布）被标为不兼容，`dsh-context@0.95.3` 被标为兼容。
- 历史 24 个测试文件全部通过；`node --check index.js`、`node --check client.js`、`node tools/check-repository.mjs` 通过。

## [0.9.27] — 2026-12-09

精简：去掉重复的下载入口与一段死代码，合并重复的路径行。

### 移除

- **「下载到浏览器」**：它和「保存到指定文件夹」产出同一个文件，只是落点不同；
  而浏览器不允许页面选择文件夹，留着只会让人以为能指定目录。现在只保留一个导出动作。
  随之移除的还有 GET `/snapshots/export` 路由与 `sendDownload` 助手——
  它们唯一的调用方就是那个按钮，留着只是多一条没人走的分支（也正是它挂错
  POST 分支导致过 404）。
- **`managerProbe`**：探测宿主 pluginManager 有哪些方法，探测结果只被塞进 `/state`，
  界面上没有任何地方使用。属于历史遗留的死代码，整段删除。

### 合并

- 快照卡片原来用两行分别显示「保存位置」与「导出目录」，现在合并为一行：
  `快照：<目录> · 导出：<目录>`。

### 保持不变

- 按包备份与整包快照两种粒度都保留：前者存包目录、可离线救单个包；后者存版本+配置+数据。
  二者用途不同，属于互补而非重复——是否合并成一种，需要你确认，我没有擅自删。
- 保存到指定文件夹、导入、恢复、两处删除按钮均保留。

### 测试

- 重写 `aupdate-0925-test.mjs`（11 例）为「精简后的反证」：确认下载按钮、blob 代码、
  GET 导出路由、sendDownload、managerProbe 都已不存在，同时确认保留的接口仍在。
- 更新 `aupdate-0926-test.mjs`（26 例）：路由清单去掉 `/snapshots/export`，其余 19 个
  按 method 分支校验；保留导出目录设置的三项断言。
- 全部 24 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.26] — 2026-12-09

修「下载」一直 404 的路由错误，并让导出目录可以单独指定。

### 修复

- **下载一直报「下载失败 · 404」**：根因不是准入，而是路由挂错了分支。
  `/snapshots/export` 被放在 `method === 'POST'` 分支里，而客户端是 GET 请求，
  一路落到末尾的 404 兜底。现在移到 GET 分支。
  这个错误从 0.9.22 就在（当时的下载链接同样是 GET），所以「导出/下载」从来没真正
  成过——不是偶发。

### 新增

- **导出目录可单独指定**：设置里新增「导出目录」。留空用
  `<备份目录>/aupdate-exports`；填绝对路径就直接存进那个文件夹，不再套子目录。
  想直接落到 `D:\backup` 这种目录，填它即可。
- 快照行的主按钮文案改为「保存到指定文件夹」，与它的实际行为一致。

### 测试

- 新增 `aupdate-0926-test.mjs`（29 例）：按 method 分支逐个校验 20 个路由归属
  （GET 5 个、POST 15 个），并覆盖导出目录的默认值、指定值、实际落点与清空回默认。
  这条结构测试直接锁住「路由挂错分支」这类错误。
- 全部 24 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.25] — 2026-12-09

修「下载」点了没反应，并把「下载」与「导出到备份目录」的区别写清楚。

### 修复

- **下载按钮点了没反应**：上一版「下载」是 `<a href download>`，那是普通导航请求，
  拿不到宿主准入要的凭据，会被 401 挡掉——表现就是点了什么都不发生。现在改成与其它
  接口一致的 `fetch` 取字节，再用 blob + 临时链接触发保存，准入走同一条路。
- 下载失败现在会给出提示（含 HTTP 状态码），不再静默失败。

### 说明

- **浏览器下载永远无法指定文件夹**：这是浏览器的安全限制，网页无权选择保存位置。
  要让文件落到指定目录，请用「导出到备份目录」——它由服务端把 json 写进
  `<备份目录>/aupdate-exports/`，完成后回显完整路径。按钮改为主按钮样式，
  并在卡片上直接显示导出目录。
- 「下载到浏览器」的按钮文案与 tooltip 都标明「落到浏览器默认下载目录」。

### 测试

- 新增 `aupdate-0925-test.mjs`（13 例）：确认下载不再用裸链接、改用 fetch + blob、
  有文件名与 objectURL 回收、失败有提示；`/state.paths` 含 `exports`；
  导出文件确实落在 `exports` 目录下。
- 全部 23 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.24] — 2026-12-08

导出改成服务端落盘，两处备份支持单条删除，并修按钮间距。

### 修复

- **导出无法指定文件夹**：原来「导出」是一个 download 链接，只能落到浏览器的默认
  下载目录——网页自身没有权限选择下载文件夹，这不是界面问题。现在「导出到备份目录」
  改走服务端 POST /snapshots/export-to，把 json 写进 <备份目录>/aupdate-exports/
  并回显完整路径；设置里改了备份目录，导出文件也跟着去那里。浏览器下载入口保留为
  「下载」，两条路都留着。
- **按钮上下重叠**：列表行内边距 6px→8px、行间补 2px、操作区 gap 6→8 并允许换行、
  恢复与删除按钮包成一组（组内 6px）；卡片操作行补 4px/6px 外边距。

### 新增

- **按包备份可单条删除**：POST /backups/delete，每个版本旁边多一个「删除」。
  只删备份副本，不动 node_modules 里正在用的包；包目录空了会一起清掉。
- **整包快照可单条删除**：POST /snapshots/delete，只删快照文件。
- 两处删除都要点两次确认（第一次变成「确认删除？」），避免误触。

### 安全

- 删除按包备份时校验包名（npm 名称规则）与版本号（可解析），拒绝 ../ 之类
  的路径拼接。
- 导出与删除的 id 都过同一套白名单校验。

### 测试

- 新增 aupdate-0924-test.mjs（24 例）：导出落盘路径与内容、导出不存在的快照、
  删除快照（含重复删除）、删除按包备份（含清空包目录）、删除参数校验、
  不影响已装插件，以及前端两处删除按钮、按钮组样式与行距修复。
- 全部 22 个测试文件通过；check-repository.mjs 通过。

## [0.9.23] — 2026-12-08

修快照的两个显示与落盘问题，并让备份目录可以指定。

### 修复

- **快照时间显示成 UTC**：列表把 `at`（ISO UTC）直接截断显示，`2026-12-08T12-03-09Z`
  就显示成「2026-12-08 12:03」，比本地时间慢 8 小时。改用与其它时间一致的
  `formatWhen`（本地时区，`YY/MM/DD HH:mm`）。
- **清空备份目录被误报「没存下来」**：`writeOverrides` 用 `next[key] !== undefined`
  判断是否写入成功，而「清空备份目录」的合法结果就是删掉这个键，于是被当成
  没保存并写一条告警。现在显式记录「已处理」的键。

### 新增

- **备份目录可指定**：设置页「备份目录」填绝对路径（如 `D:\dsh-backup`），
  按包备份、版本快照、manifest 快照三类落盘都会改到那里；留空用默认的 `~/.dsh`。
  支持 `~` 展开；相对路径与含 `..` 的路径会被拒绝（不会生效，也不会覆盖已有设置）。
- **界面显示实际保存位置**：快照卡片直接写出「保存位置：<目录>」，
  `/state` 也带 `paths`（三类目录），不用再猜文件存哪了。

### 说明

- 改备份目录后，**已有的旧文件不会自动搬过去**：新目录里看不到旧快照。
  要保留就先导出，再在新目录导入。
- 日志仍固定写在 `~/.dsh/aupdate.log`，不随备份目录走。

### 测试

- 新增 `aupdate-0923-test.mjs`（18 例）：路径清洗（盘符 / POSIX / `~` / 相对路径 /
  `..` / 裸分隔符）、设置生效后 `aupdateHome` 与三类目录都跟着走、
  真的写到指定目录、非法值不覆盖已有设置、清空回默认、
  以及「列表不再用截断 UTC 的旧写法」。
- 全部 21 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.22] — 2026-12-08

快照支持导出成文件与从文件导入——换设备、重装之后的迁移通道。

### 新增

- **导出一张快照**：列表每行加了「导出」，走 `GET /snapshots/export?id=…`，
  以 `content-disposition: attachment` 下发一个
  `dsh-aupdate-snapshot-<id>.json`。内容就是快照原文（版本清单 + 整份
  `cordis.patch.yml` + 数据文件 base64），拷到哪台机器都能用。
- **导入一份快照**：卡片上的「导入快照」选一个 json 文件，
  走 `POST /snapshots/import`。**只落盘、不执行恢复**——导入不该顺手改动
  当前环境，要不要装回去由用户在列表里再点一次。
- 导入做三层校验，任何一层不过整份拒绝（不做「部分导入」，半份快照比没有更危险）：
  1. 结构：`packages` 必须是非空数组；
  2. 内容：包名要过 npm 名称规则、版本号要能被解析；非法条目丢弃，
     但至少要有 1 条合法的；
  3. 路径：数据文件必须是 `~/.dsh` 内的相对路径，绝对路径、盘符、`..` 一律拒绝。
- 导入上限：配置 4MB、单文件 256KB、单张快照 16MB、请求体 64MB。
- 连续导入同一份文件不会互相覆盖：id 冲突时自动加序号。

### 说明

- 导出/导入传的是明文 JSON（含配置与数据文件），**里面可能有敏感信息**
  （例如某些插件把 token 存在自己的设置文件里）。传递与存放自己注意。
- 导入后不会自动恢复到当前环境，也不会覆盖已有快照。

### 测试

- 新增 `aupdate-0922-test.mjs`（25 例）：正常导入、非法结构整份拒绝、
  合法条目保留、数据路径安全（`../`、盘符、绝对路径）、超大配置拒绝、
  连续导入不覆盖、导出内容可再次导入（往返一致）。
- 全部 20 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.21] — 2026-12-08

整包快照从「只记版本」扩成「版本 + 配置 + 数据」。

### 新增

- **插件配置一起备份**：配置只有一处真源——profile 根目录的 `cordis.patch.yml`。
  整个文件整份存、整份写回，不做 YAML 解析再序列化，注释与键序原样保留。
  一开始试过按条目切分、只存「这个插件那一条」，实测行不通：24 个依赖里只有 5 个
  能按包名对上 patch 条目——很多插件的条目 id 与包名不同（`dsh-windows-mcp` 对应
  `windows-mcp-bridge`），还有些插件根本没有 patch 条目。整个文件才几十 KB，
  整份存取完整、简单、没有匹配误差。
- **插件数据一起备份**：`~/.dsh` 下的数据文件按包名归一出的短名匹配
  （`dsh-windows-mcp` → `windows-mcp`、`@linxin666/dsh-pet` → `pet`、
  `dsh-mobile-plugin` → `mobile`），只收小体积配置类文件
  （`.json/.jsonl/.yaml/.yml/.ini/.conf/.cfg/.txt`），跳过日志；
  单文件上限 256KB、单包 2MB、单张快照 16MB。
- **恢复可选择只恢复版本**：请求里 `restoreConfig: false` / `restoreData: false`
  可以只动版本，不动配置与数据。
- 恢复前会照常留一份 manifest 快照（含 `cordis.patch.yml`），配置改坏了也能退。
- 快照数量保留 10 张之外，再加一道总量上限 120MB：超过就从最旧的开始删，
  避免「配置整份存 + 数据文件」把磁盘悄悄吃掉几十 MB。

### 说明

- 数据文件的定位靠名字匹配，没有统一规范：`dsh-mneme` 的数据在 `memory/`、
  `dsh-open-market` 的在 `dsh-market/`，这类对不上的**不会**被收进快照。
  界面上每个快照直接显示「配置几条、数据几个文件」，看到 0 就知道没收到。
- 0.9.20 拍的老快照只有版本清单，列表里会标「旧快照：只有版本清单」。

### 测试

- 新增 `aupdate-0921-test.mjs`（23 例）：patch 切块与按 id 整块替换/追加/幂等、
  数据文件匹配与扩展名过滤、快照里带配置与数据、恢复写回、可只恢复版本。
- 全部 19 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.20] — 2026-12-08

新增「整包版本快照」：一键备份所有已装插件的版本，一键恢复那套版本组合。

### 新增

- **整包版本快照（一键备份 / 一键恢复）**：版本管理页新增一张卡片，点「备份当前
  版本」把 profile 里每个插件当前装的是哪一版记成一张清单（存在
  `~/.dsh/aupdate-version-snapshots/`，只存清单不存包体，一张几 KB）。
  之后点「恢复到这套版本」就能把那套组合装回去。
- 和已有的「按包备份」分工明确，两个都保留：按包备份存的是**目录内容**，
  用来救单个包（离线、不依赖源）；版本快照存的是**版本清单**，用来把整套版本
  组合搬回去（换机器、批量试新版本之前拍一张）。
- **恢复只装不一致的包**：先算差异，已经在目标版本上的包完全不动，避免一次恢复
  把几十个包全部重装。自身排在最后：换掉自身之后这一轮剩下的代码就来自旧模块了。
- **恢复走 pnpm 安装而不是拷目录**：目标版本不一定在本机备份里，而 pnpm 能拿到
  任何还留在源上的版本。
- 恢复过程持 profile 锁，与定时轮次、切版本、卸载互斥；恢复前另留一份 manifest
  快照；策略拒绝时按 0.9.16 的路径还原被改脏的 manifest。
- 快照保留最近 10 张，超出自动淘汰最旧的。

### 安全

- 快照 id 直接来自界面，做了白名单校验（必须以数字开头、只允许时间戳字符），
  挡掉路径穿越与脏值。

### 测试

- 新增 `aupdate-0920-test.mjs`（19 例）：备份内容与版本、目录缺失的包不进清单、
  列表排序、非法 id 被拒、恢复不存在的快照、版本一致时「没有需要装的」、
  保留上限与淘汰顺序。
- 全部 18 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.16] — 2026-12-08

修 0.9.15 暴露出的一个连锁问题：被 pnpm 策略拒绝的安装会把 profile 改脏，
改脏之后整个 profile 的任何 pnpm 操作都失败。

### 修复

- **安装失败后把被改脏的 manifest 还原回去**：pnpm 的流水线是「先写
  `package.json` 与 `pnpm-lock.yaml`、再做供应链策略校验」。策略一旦拒绝，
  退出码是 1，可磁盘上已经被改脏了：依赖被钉到新版本、锁文件里多了一条不过
  策略的条目。之后这个 profile 的任何 pnpm 操作都会在锁文件校验那一步失败。
  实测 12-08：`dsh-mobile-plugin@0.5.170` 被 `minimumReleaseAge` 拒绝后，
  profile 的 `package.json` 钉着 0.5.170、锁文件里也有它，连装 dsh-aupdate
  自己都装不进去——0.9.15 就是这样被挡在门外的。
  现在策略拒绝后会从装前快照还原 `package.json` 与 `pnpm-lock.yaml`。
- **只还原这两份，不动 `pnpm-workspace.yaml`**：那个文件里可能有宿主机刚追加的
  策略排除项（装新包时宿主自己会往里加一条），盖回去等于把它的改动也抹了。

### 说明

- 还原用的是「动手前快照」（`snapshotProfile`），此前它只被当作事后证据。
  现在它在策略拒绝这一路承担了实际修复作用——这是它第一次被写回。
- 快照缺失或写入失败时安全返回 0，不抛错、不拦住这一轮。

### 测试

- 新增 `aupdate-0916-test.mjs`（10 例）：还原两份文件、不动
  `pnpm-workspace.yaml`、无快照时安全返回、快照缺文件时只还原存在的那些。
- 全部 17 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.15] — 2026-12-08

修两个从 0.7 时代就存在的判定错误，以及 pnpm 供应链策略拒绝被当成安装故障。

### 修复

- **兼容性预检与失败抑制双双从未生效**：检查阶段把逐包结论分成「要装」与「不动」
  两堆时，判据是「有没有 `target`」。而「兼容性拦下」与「抑制窗口内」这两类结论
  **都带着 `target`**（界面要拿它显示「当前 → 目标」那一对），于是它们被塞进安装
  队列——宿主明确装不了的版本照样去装，刚失败过的版本每轮重试。
  日志里的证据：12-08 06:24 那三轮，同一个装不上的 `dsh-mobile-plugin@0.5.170`
  在 68 秒内被重试了三次，每次都是同一个原因失败。现在判据改成「有没有 `why`」，
  分类逻辑抽成纯函数 `splitAnswers`。
- **pnpm 的 `minimumReleaseAge` 拒绝被当成安装故障**：这个策略会拒绝「发布不满
  N 小时」的版本，而它在几小时后自然满足——是可预期的时间问题，不是故障。
  以前把它记进失败抑制表，等于用一个错误的理由把版本按住，日志也只说「失败」。
  现在识别出来单独标成「暂缓」，并记下 pnpm 给出的门槛时刻，到点之前不再重试。
- **抑制窗口支持明确的到期时刻**：失败记录新增可选的 `until` 字段，
  `suppressedUntil` 优先用它；策略拒绝的到期时间由门槛决定，拿「失败时刻 + 抑制
  时长」去估会算错。
- **合并安装的结果标明归属**：0.9.13 合并安装后，多个包的日志共用同一段 pnpm
  输出，两条记录的正文一模一样（12-08 01:33 的 `dsh-context` 与
  `dsh-sessions-manager` 就是如此），看不出是哪个包出的问题。现在每个包的
  detail 前缀包名。

### 测试

- 新增 `aupdate-0915-test.mjs`（17 例）：第一、二组直接锁住分类 bug
  （带 why 的抑制项与兼容性拦下项都不得进安装队列），另用真实日志原文验证
  `policyRejectionOf` 能取出发布时刻与门槛时刻，并确认普通失败不被误判。
- `aupdate-vanish-restore-test.mjs` 的源码切片补入新函数，否则沙箱里
  `policyRejectionOf` 未定义。
- 全部 16 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.14] — 2026-12-04

修一个从 0.9.2 起就存在的回滚 bug，并修掉测试污染真实备份目录的问题。

### 修复

- **从备份恢复之后点「回滚」，会去装一个不存在的版本**：日志 15:26:39 用户把
  dsh-free-search 从备份恢复到 0.9.96，`restoreBackup` 写了一条历史
  `from:'backup'`、`to:'0.9.96'`、`tag:'restore'`；15:27:44 点回滚时
  `pickRollbackTarget` 只排除 `tag==='rollback'`，选中了这行，于是拿字面量
  `'backup'` 去 `pnpm install`——pnpm 报「The latest release is 0.9.97」，
  因为 `dsh-free-search@backup` 不存在。从备份恢复不是一次「从 A 升到 B」的更新，
  它没有可回滚的 `from`，`from` 只是来源标记。
- **改法**：回滚目标要求 `from` 与 `to` 都必须是能被解析的版本号，任何来源标记
  或脏值都会被跳过，改为选下一条真正有版本号的更新行；一条都没有时明确返回
  「没有可回滚的记录」，而不是拿脏值去撞 pnpm。
- **测试污染真实备份目录**：0.9.13 的合并安装测试直接 import 真模块，
  `backupPackage` 走的 `backupRoot()` 固定指向 `~/.dsh/aupdate-backups`，
  于是假包 pkg-a/pkg-b/pkg-c 的备份落进了真实备份目录（每个只有 1 个
  package.json，时间戳与那次测试吻合）。已从真实目录清掉这三个假包，
  `backupRoot()` 新增 `AUPDATE_BACKUP_ROOT` 环境变量重定向，测试在 import 前设置。

### 测试

- 新增 `aupdate-0914-test.mjs`（14 例）：第一组直接复现日志里那条 restore 行、
  断言它不再被选中并改选真版本号的行；另覆盖只有 restore 行、非版本号 from/to
  （backup/unknown/latest/link: 等）被拦住、已回滚过的行不重复回滚。
- 全部 15 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.13] — 2026-12-04

安装效率优化。一轮里多个包合成一次 pnpm 调用，依赖树只解析一次。

### 改进

- **合并安装**：此前一轮装 N 个包就是 N 次 pnpm 进程，每次都要把整个 profile 的
  依赖树重新解析一遍（实测本机 185 个依赖）。现在多个包合成一条
  `pnpm add pkg1@v1 pkg2@v2 …`，解析只做一次。实测依据：日志里 14:28 那一轮
  三个包串行耗时 2m28s + 13.4s + 28.8s，其中大头是每次都要重跑的解析。
  单包、批次含自身、目录被占这三种情况不合并，行为与旧版完全一致。
- **合并后仍逐包判定**：pnpm 对多个包是一条命令、一次事务，要么都装上要么都不动，
  但失败时可能已经装上一部分。所以不按「命令退出码」判断，而是逐个回读磁盘版本：
  装上的是成功，没装上的是失败，旧目录消失的走原来的 `restorePackage` 救回。
  不会误报 vanished。
- **慢装告警按整轮计时**：合并后一个 pnpm 进程跑完所有包，没有逐包边界，
  再按包各报一次只会刷屏。新增 `installTimeoutBatch` 模板。
- **进度显示改成整轮**：合并安装时显示「正在装 N 个」，不再有「第 2/3 个」这种
  逐包进度——合并后那个数字没有对应的事实。

### 测试

- 新增 `aupdate-0913-test.mjs`（11 例）：用独立脚本文件模拟 pnpm，覆盖全部装上、
  整批失败、部分装上三种结果，以及单包不合并、含自身不合并两个退路。
  特别验证「整批失败时不会误报 vanished」与「部分装上时逐包判定正确」。
- `installBatch` 与 `installOne` 加入导出，供测试直接调用。
- 全部 14 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.12] — 2026-12-04

一轮全面检查后落地的六项改进：两项消除重复开销，一项修正判定错误，三项修显示与交互。

### 修复

- **体检表把「目录缺失」显示成「正常」**：healthOf 靠 installedVersion 返回空串来
  识别缺失，但那个函数读不到 manifest 时会退回 package.json 里的版本号，永远
  不会返回空串——目录真的没了，体检表却显示正常。现在直接看 manifest 在不在
  盘上。
- **忽略冲突提示的反馈文案与列表对不上**：单条忽略成功后那条已从列表消失，
  提示却写「已忽略 1 条」。单条忽略改成「已更新」，「全部恢复」仍显示条数。
- **更新说明折叠块重渲染时展开态会丢**：版本行重渲染会重建 `<details>`，展开
  状态靠 onToggle 回写 DOM，多个版本行同时展开会互相打断。改成由 state 驱动
  `open` 属性。

### 改进

- **体检表与勾选清单共用一趟扫描**：settingsSnapshot 此前让 packageChoices 与
  healthOf 各自遍历一遍依赖、各读一遍每个包的 manifest；/state 把两者放进同一个
  响应，等于同一批文件读两遍。现在合成一趟 `dependencyFacts`，与备份、冲突一起
  走原有的 30 秒缓存，dshVersion 也从每包一次降为每趟一次。
- **同一版的更新说明只查一次 GitHub**：客户端在 StrictMode 下会把 effect 跑两遍，
  同一版因此发两个 HTTP 请求。宿主侧加 in-flight 去重，第二个请求等第一个的结果。
- **版本列表加了「刷新」按钮**：此前展开某个包后列表就被记在本地，服务端 5 分钟
  缓存也绕不过去——刚发的版本要等 5 分钟才看得见。按钮走已有的 fresh=1 通路
  重新取这一个包。刷新只读版本表，不占 busy，不会禁用同层的切换与卸载。
- **体检行去掉 backups 死字段**：healthOf 每行都算了一遍备份份数，客户端从不读它
  （BackupCard 本来就按包分组列全量），省掉这个每行一次的过滤。

### 测试

- 新增 `aupdate-0912-test.mjs`（16 例）：覆盖缺失判定、版本号回退、清单与体检表
  同源、excluded 标记不变量、并发取说明不抛错等分支。
- 全部 13 个测试文件通过；`check-repository.mjs` 通过。

## [0.9.11] — 2026-12-02

更新 GitHub 与 npm 上的介绍文案，跟上 0.9.2 以来积累的功能。无代码改动。

### 文档

- **npm 包描述**（package.json 的 description）：补上逐版更新说明、按包备份与一键恢复、一键卸载、健康体检与冲突提示、保留期自动清理——旧描述停在「可看全部版本并回滚」的阶段。
- **GitHub 仓库简介**（About）：同步补齐，中英双语。
- **README（中/英）**：新增「功能一览 / Features」小节，把定时检查、版本管理、逐版说明、装前备份、健康体检、安全兜底、一键卸载七块能力列成清单；英文版顺手修掉两处残留的中文标签（交互图表、图表说明句）。
- 安装命令示例与源码版本行更新到 0.9.11。

## [0.9.10] — 2026-12-02

修 0.9.9 带出来的一个解析错位。

### 修复

- **行内代码里的 HTML 标签被删掉，导致后半段格式全乱**：0.9.9 的
  `notesInline` 用一条正则同时匹配加粗和代码，而 `notesBlocks` 在此之前
  已经把 `<...>` 当标签全局删了一遍。于是 `\`<pre>\`` 这种行内代码被吃掉
  标签后剩下一个孤零零的反引号，配对从此错位——后面的 `**加粗**` 要么
  整段不生效，要么把不该加粗的也加粗了。真实的 CHANGELOG 里
  `<pre>`、`<details>` 这类写法很常见，所以这不是边角情况。
- **改法**：先按反引号把文本切成「普通段 / 代码段」交替的序列，代码段
  原样保留、不参与任何后续解析；只在普通段里删标签、切加粗。标签清理
  也从 `notesBlocks` 挪进了 `notesInline`，作用范围正好是它该在的地方。
- 补了 3 例单测：代码段里的标签不被删、代码段里的 `**加粗**` 原样保留、
  加粗与代码混排时片段顺序正确。渲染单测从 28 例增到 31 例。

## [0.9.9] — 2026-12-02

把「更新说明」从一坨纯文本改成可读的排版。

### 改进

- **更新说明按段落块渲染**：以前把整段 markdown 塞进 `<pre>`，标题符号、列表符号、
  `**加粗**`、反引号全当普通字符显示，读起来是一堵墙。现在解析成三种块——标题、
  条目、段落——分别配样式：标题用 11.5px 加粗的次级色，条目带一个圆点前缀并缩进
  12px，段落用 12px 常规字重的正文字色。正文不再用等宽字体。
- **行内语法就地生效**：`**粗体**` 渲染成加粗，反引号渲染成浅底行内代码块。
  只处理这两种——斜体、表格、删除线在更新说明里极少出现，硬解析反而容易在残缺
  标记上出错。
- **默认只铺 7 段，其余折起来**：说明正文动辄几十行，全铺出来会把整个版本列表
  挤成一堵墙。现在默认最多显示 7 个块，超出的部分用「展开其余 N 段」按钮放出，
  展开后可以「收起」。按钮上带剩余段数，点之前就知道有多少。
- **单段超过 220 字自动截断**：接在上面那条后面，防止某一段长篇大论吃掉整屏。
  截断处补省略号，且不会把加粗/代码标记截成半个。
- **清掉不提供信息的行**：HTML 注释、图片语法、`---` 分隔线、围栏代码块、
  「Full Changelog」自动尾巴、只有 `@用户名` 的贡献者行、行首的 commit 短哈希。
  这些都是自动生成的装饰，删掉之后正文才是真正改了什么。
- **正文容器高度从 260px 收到 220px**：配合上面两条，一屏能同时看到说明和版本行。

### 说明

- 服务端取数链路没动，仍然是「点开才请求」，缓存与降级逻辑保持 0.9.8 的样子。
- 渲染逻辑是纯函数（`notesBlocks` / `notesInline` / `notesNode`），
  新增 28 例单测覆盖段落合并、代码块丢弃、实体还原、截断、类名挂载等分支。

## [0.9.8] — 2026-12-02

修 0.9.7 带出来的两个问题。

### 修复

- **更新说明全都显示「这一版没有找到说明」**：客户端拼 URL 时用了
  `endpoint('notes') + '?name=…&version=…' + langQuery()`，而 `langQuery()`
  自己就以 `?` 开头，于是实际请求变成
  `…&version=1.0.0?lang=zh`——`version` 被解析成 `1.0.0?lang=zh`，
  服务端的版本号格式校验直接不通过，返回空。现在改成用 `&lang=` 拼接。
  这是纯客户端拼接错误，服务端取数链路本身是好的（实测四个包都能拿到说明）。
- **冲突提示忽略后仍然显示**：0.9.3 的设计是「被忽略的条目留在列表里但变淡」，
  但用户的意思是「忽略之后就不该再出现」。现在 `/state` 的 `conflicts`
  只返回未被忽略的条目，被忽略的单独放进 `conflictsIgnored`；
  界面在列表下方显示一行「已忽略 N 条 · 全部恢复」，既能确认忽略生效，
  又留了反悔入口。
- `/conflicts/ignore` 支持一次传多个 key（`keys` 数组），配合「全部恢复」。

### 测试

新增 `aupdate-notes-url-test.mjs`（8 个用例）：锁住 notes URL 不再拼 `langQuery()`、
URL 里只有一个问号、忽略后条目不在可见列表、被忽略的单独归类、
全部忽略后可见列表为空、清空后恢复可见。

## [0.9.7] — 2026-12-02


### 新增

- **每个历史版本可展开查看更新说明**：版本管理页展开某个插件后，每一版下面多一个
  「更新说明 · x.y.z」折叠块，点开就能看到这一版改了什么。链路照 dsh-open-market 的做法，
  但按「省配额」重排了顺序：

  1. **仓库的 `CHANGELOG.md`** —— 走 `raw.githubusercontent.com`，不占 GitHub API 配额；
     一次拿全文再本地按标题切分
  2. **GitHub Releases 的 `v<version>`** —— 只在 CHANGELOG 里切不出这一版时才查。
     tag 命名各家不同，依次试 `v1.2.3` / `1.2.3` / `<包名>-v1.2.3` / `<短名>-v1.2.3` /
     `<包名>@1.2.3` / `<短名>@1.2.3` 六种，且要求 `tag_name` 精确相等
  3. 都没有 → 显示「这一版没有找到说明」，并给一个「查看原文」链接

  仓库地址从**本地** `node_modules/<包>/package.json` 的 `repository` 字段读，
  认 `git+https` / `https` / `github:owner/repo` / `{url}` 四种写法，
  非 GitHub 的仓库直接不显示这个折叠块。

  关键设计：
  - **点开才请求**。一个插件列表里有几十个版本，全预取会立刻打满配额。
  - **结果缓存 6 小时**；没取到只缓存 2 分钟，这样失败能较快重试。
  - **任何失败都不抛给界面**：取不到就是「没有找到说明」，不让版本列表本身报错。
  - 403/429 单独识别为「额度用完了」，且立即停止试剩下的 tag——不白耗配额。
  - 响应体上限 512 KB、超时 12 秒，边读边计，超了立即中止。

- 新增 `GET /api/dsh-aupdate/notes?name=&version=`。
- 新增文案键 `notesTitle`、`notesLoading`、`notesFailed`、`notesEmpty`、
  `notesRateLimited`、`notesRetry`、`notesSource`（中英各一份）。

### 测试

新增 `aupdate-notes-test.mjs`（16 个用例）：切分边界（嵌套小节保留、不越界到下一版）、
五种标题写法、找不到时返回 null、不把 `1.0.0` 误配成 `1.0.00`、
仓库地址四种写法解析、非 GitHub 与缺失字段返回 null。

真实数据验证（本机已装插件）：5 个包的仓库地址全部解析正确；
`dsh-aupdate@0.9.6` 从 Release 取到 706 字、`dsh-open-market@0.5.0` 取到 1375 字、
`dsh-cost-meter@1.9.100` 取到 970 字；`dsh-aupdate@0.4.1` 因为没有 Release
而正确降级到 CHANGELOG；同一版本第二次调用命中缓存（277ms 对 11277ms）。

## [0.9.6] — 2026-12-02


0.9.5 发布后自查发现两个问题，都在这一版修掉。

### 修复

- **按包备份保留期选了不生效（0.9.5 引入）**：新增的 `backupRetentionDays` 只加进了
  `OVERRIDEABLE` 白名单，但 `writeOverrides` 里没有对应的分支。它会落到最后那支
  「只认布尔」的兜底上被**静默丢弃**——界面上选了「7 天」，POST 返回 200、日志记了
  settingsChanged，文件里却没有这个键，下次打开又跳回默认值。
  这与 0.8.4 修过的 `registryMode` / `registryUrl` 是同一个坑，我这次又踩了一遍。
  现在三个保留期限共用一支数字分支，按 `RETENTION_CHOICES` 校验取值。
- **`/state` 每次轮询都重扫一遍插件目录**：体检、冲突检测、备份列表都要遍历
  `node_modules`、读每个包的 manifest、扫补丁与源码，而页面打开时 `/state`
  每 15 秒被拉一次。光是「看着这一页」就每 15 秒把几十个包重读一遍。
  现在三项共用一份 30 秒缓存；安装、恢复、卸载三个写入路径会主动让它失效，
  所以操作后不必等过期就能看到新结果。
- `healthOf` 不再自己调一次 `listBackups`，改由调用方传入，少扫一遍盘。

### 测试

- 新增 `aupdate-retention-write-test.mjs`（6 个用例）：按包保留期写入返回 ok、
  真的落盘、三个保留期同时落盘、非法天数被拒、0 表示永久保留被接受、
  字符串天数被接受。第一个用例就是这次那个「白名单加了但没写分支」的回归锁。
- `aupdate-vanish-restore-test.mjs` 补上 `invalidateScanCache` 的桩。

## [0.9.5] — 2026-12-02


### 修复

- **冲突提示的「忽略」按钮点不动（0.9.4 引入）**：0.9.4 修作用域时把判断写成了
  `const busy = props.busy === true ? '*' : ''` 配 `disabled: busy === ''`。
  空闲时 `busy` 恰好是空串，于是**空闲状态下按钮全部禁用**，点了没反应。
  现在直接用布尔值，语义不会再搞反。
- **工具条不再显示检查结果**：点「检查并安装 / 只检查 / 一键升级」后，
  工具条不再冒出「检查完成」这类文字。结果本来就完整显示在下面的「上一次」卡片里
  （查了多少个、装成几个、为什么没装），工具条再重复一句是噪音。
  请求本身失败、或后端说「已经有一轮在跑」时仍会提示——那是需要立刻知道的信息。

### 新增

- **按包备份的保留期限**：设置页「保留期限」新增「按包备份保留」，
  可选 1 / 3 / 7 / 30 / 90 天或永久，默认 7 天。到期在每次定时检查前、
  DSH 启动时、以及手动点「立即清理」时清掉。
  它与「每个包只留最近 3 份」是两道独立的闸：那道管份数，这道管时间——
  一份备份可能几十 MB，时间到了就该走，不必等到被新备份挤掉。
  清理后空掉的包目录会一并删除，不在 `~/.dsh` 下留空壳。
- 新增 `backupRetentionDays` 设置键（走覆盖层，与其它保留期限一致）。

### 测试

新增 `aupdate-backup-retention-test.mjs`（5 个用例）：两份备份都在、按天清掉过期那份、
新的保留、0 表示永久保留、清理后仍能正确列出剩余。

## [0.9.4] — 2026-12-02


### 修复

- **版本管理页整页空白（0.9.3 引入，严重）**：`HealthCard` 是独立组件，却在它的
  冲突按钮里直接引用了 `VersionsTab` 的局部状态 `busy`。只要页面渲染到那两个按钮，
  就抛 `ReferenceError: busy is not defined`，整页崩溃成空白。现在改由
  `VersionsTab` 通过 props 传入。
- 加了一条防复发的静态检查思路：组件内引用的标识符必须在组件参数或局部声明里能找到。

## [0.9.3] — 2026-12-02


0.9.3 修两个 0.9.2 带出来的问题：一条假冲突提示，和一个会挡住更新的死锁。

### 修复

- **「多个包声明了同一个 bundle 补丁」是误报**：0.9.2 只比较补丁的**文件名**，
  而 `dsh.bundle.patch` 是相对各个包自己目录的路径，人人都有一个
  `cordis.patch.yml`——那是常态不是冲突。实测把本机 21 个包全列进了这一条。
  现在改为比较补丁里**挂载的条目 id**：宿主用它区分插件，两个包挂同一个 id 才真的会打架。
  修完后本机只剩 1 条提示（装了多个更新器），那条是有意义的。
- **死进程留下的安装锁会挡住更新**：`takeProfileLock` 原先只按「锁龄 30 分钟」
  判断是否接管，从不检查写锁的进程还在不在。DSH 重启后上一个进程留下的锁还在盘上，
  而它已经死了——锁龄可能只有几分钟，于是更新被白白挡住，日志里只会反复出现
  「另一个进程正在装」，而那个进程早就不存在了。现在接管前先探测持有者的进程号
  （`pidAlive`，只用 `process.kill(pid, 0)`，探测不出结果时保守地让开），
  确认已死就直接接管，并写一条 `tookOverDeadLock` 说明接管原因。

### 新增

- **冲突提示可以逐条忽略**：每条冲突结论带一个稳定标识（类型 + 排序后的包名），
  点「忽略这条」后它不再出现在列表里；被忽略的条目仍保留在页面底部并变淡，
  旁边是「恢复这条」，免得忽略之后就再也找不回来。忽略的是**这条结论**而不是那个包——
  同一个包在别的检查里出问题仍然会报出来。忽略清单存在设置覆盖层（`conflictIgnore`），
  重启后仍然有效。
- 新增 `POST /api/dsh-aupdate/conflicts/ignore`（`undo: true` 表示恢复）。
- 新增日志模板 `tookOverDeadLock`、`conflictIgnored`；新增文案键
  `conflictIgnore`、`conflictRestore`、`conflictIgnoredCount`（中英各一份）。

### 测试

- 新增 `aupdate-conflict-ignore-test.mjs`（7 个用例）：同文件名不同条目 id 不报冲突、
  同条目 id 报冲突、详情是条目 id、忽略与恢复、忽略键与包名顺序无关、忽略一条不影响另一条
- `aupdate-conflicts-test.mjs` 改为直接 import 模块，不再用源码切片提取函数
  （源文件里新增正则字面量后，切片器会被其中的花括号带偏）
- `index.js` 的导出列表补上 `conflictsOf`、`conflictKey`、`applyConflictIgnore`、
  `healthOf`、`backupPackage`、`listBackups`、`pidAlive`、`looksLikeManager`、
  `toolNamesOf`，测试不必再自己拼装依赖

## [0.9.2] — 2026-12-02


0.9.2 把「更新」这条链路补成闭环：**备得下、看得到、退得回、删得掉**。

### 新增

- **按包备份与恢复**：每次安装前把旧版本目录整份拷到
  `~/.dsh/aupdate-backups/<包名>/<版本>/`，每个包只留最近 3 份。
  它与原来的 manifest 快照是两件事：快照存「profile 当时的配置现场」，
  按包备份存「这个包当时的完整内容」。恢复走 `POST /restore`，直接把目录覆盖回去，
  不重跑 pnpm、不碰网络，比回滚那次安装快得多；恢复后照样回读磁盘版本确认，
  再走一次热加载。本机 profile 用 `nodeLinker: hoisted`，包目录是真实目录而不是
  软链，所以整目录复制就是有效备份。
- **插件体检**：列出每个已装插件的已装版本、`engines.dsh` 声明、目录是否在盘上、
  是否被记为加载失败过，并按「正常 / 目录缺失 / 加载失败过 / DSH 不兼容」分类。
  这些全部来自本地 manifest 与磁盘事实，不做推测。
- **冲突提示**：扫描四类重叠——装了多个更新器或市场类插件、多个包声明同一个
  bundle 补丁、多个包注册同一个工具名、profile 声明了但目录不在盘上。
  前三类是**启发式**（读包声明与源码），界面明确标注为「提示」；最后一类是确定性事实。
  包名判定按分段匹配，只认 `update` / `aupdate` / `autoupdate` 这类形式，
  避免 `restore` 因为含 `store` 被误判。
- **一键卸载**：版本列表每一行多一个卸载按钮，点两次确认后执行
  `dsh plugin remove`。只有这一个最小场景，不做通用插件管理面板——
  那与 dsh-open-market 的定位重合，属于要避开的冲突；本插件也不会卸载自己。
- **宿主插件管理服务探测**：`/state` 带上 `manager` 字段，列出本机实际能拿到的
  `pluginManager` 实例与方法名（`listBundles` / `removeBundle` / `setBundleEnabled` 等）。
  这一步**只探测、不调用**：市场插件的源码显示宿主的插件操作走这个服务，但它的
  具体签名需要在目标宿主上确认过才能接，不能照抄别家的用法。

### 变更

- `installOne` 在 `canTouch` 之后、执行安装之前调用 `backupPackage`；
  备份失败只写日志、不拦更新。
- 新增日志模板 `backupFailed`、`restored`、`restoreRequest`、`uninstalled`、
  `uninstallRequest`，新增原因模板 `backupMissing`、`restoreFailed`、`restoreMismatch`、
  `selfUninstall`、`uninstallFailed`、`uninstallIncomplete`，
  新增中英文案键各 30 条（键对称由自检保证）。
- 版本页在「更新记录」之后插入「按包备份」与「插件体检」两张卡片。

### 测试

- `aupdate-vanish-restore-test.mjs` 增加一个用例，断言「安装前确实备份了旧版本」
- 新增 `aupdate-backup-test.mjs`（6 个用例）：备份内容、scoped 包名转义与还原、
  保留份数上限、重复备份复用、源目录缺失时安全返回
- 新增 `aupdate-conflicts-test.mjs`（12 个用例）：多更新器、单更新器不误报、
  同补丁、同工具名、声明缺失判为确定、`link:` 包不参与、名称判定四个边界

## [0.9.1] — 2026-11-29


0.9.1 是**界面风格**的一轮，把插件页和版本管理页的观感对齐到 [dsh-open-market](https://github.com/polang233/dsh-plugin-index)：
奶白纸面、墨色描边、硬偏移投影、马卡龙底色、实心胶囊徽标和「带底色 + 描边」的次按钮。
**只改样式与提示文案，插件行为、接口、调度和数据格式全部没动**。

### 变更
- 样式语言整体改写为市场那一套，全部颜色走宿主的 `--dsw-alias-*` 并带字面兜底，
  亮色暗色都对得上：
  - **区块卡片**：纸面 + `1px` 描边 + 顶部硬偏移投影 + 马卡龙渐变底色，小节标题多一枚带色圆角方块
  - **现状四格**：数字放大到 19px 加粗，格子带马卡龙底色
  - **徽标 / 胶囊**：从半透明色块改成实心胶囊，语义色改为更暗的正文色，保证 WCAG AA 对比
  - **按钮**：次按钮变成圆角胶囊（淡蓝底 + 描边 + 轻微投影），主按钮保留实心墨色
  - **输入框**：纸面 + 描边，聚焦时描边加深并加一圈蓝光晕
  - **版本列表 / 更新记录 / 包清单**：统一圆角与行内悬停底色，行内标记用胶囊
  - **Star 条**：底色从灰黄改为琥珀马卡龙，描边走主题色
  - **通知浮层**：同一套卡片语言（纸面 + 描边 + 硬偏移投影）
- 引入 `--au-*` 一组本地变量，**只在 `.dsh-au-wrap` 下声明**，不污染宿主和其它插件；
  浮层不在 `.dsh-au-wrap` 子树里，所以它的变量在自身重新声明，不依赖继承。
- 投影全部用 `box-shadow`，不改变盒子尺寸，避免布局跳动和滚动条抖动。

### 修复
- **去掉了「这一轮已开始，进度看上面」这句提示**：`POST /run` 改成立即返回后加上去的文案，
  用户觉得多余。现在点按钮后只回「检查完成」，实际进度看「上一次」卡片。
  `runStarted` 文案键（中英各一条）与它的使用处一并删除，键对称由自检保证。

## [0.9.0] — 2026-11-29
0.9.0 是一次**功能与健壮性**的更新，不是文档改版。0.8.x 一路修到 13，这次补齐了几处
真正的缺口，并把两个长期没有入口的能力（清除加载失败记录、版本列表强制刷新）做完整。

### 修复
- **装失败时的「包消失自动救回」是死代码**（0.8.8 引入）：`installOne` 里「装前读一次磁盘版本」
  这一行排在 `runOnce` **之后**，读到的已是旧目录被删掉之后的状态，`before` 恒为 `null`，
  两个 `vanished` 分支永远不会成立——最强调的那道安全线没在工作。现在改回装前读取，
  并补了 `aupdate-vanish-restore-test.mjs`：4 个用例覆盖「删除后失败」「成功但磁盘无包」「
  普通失败不误判」，修复前 3 个失败，修复后全过。

### 新增
- **清除「这一版加载不起来」的记录**：此前 `noteBadVersion` 记下的版本永久标红禁用，
  没有任何出口。现在版本列表里带「加载失败过」的行多了一个**清除记录**按钮，
  清完重新拉该包的版本列表，按钮即恢复可点。新增 `POST /api/dsh-aupdate/versions/clear`。
- **记录按宿主版本失效**：`load!` 记录现在存下当时的 DSH 版本，`badVersionOf` 在宿主换了
  版本后自动放行（旧结论是针对另一个宿主的）。读不到当前版本时仍然拦，宁可保守。
- **回滚前做 DSH 兼容性预检**：`rollbackOne` 与 `switchVersion` 走同一套 `compatOf` 判定。
  不先问一句，宿主闸门会在 bundle 已经卸下之后才拒绝，留下一半装的状态。
  被拦时写 `rollbackBlocked` 日志，界面提示该版本需要哪个 DSH 版本。
- **`maxPerCycle` 截断项不再静默丢弃**：被压到下一轮的条目记进 `report.deferred`，
  随 `/state` 透出，「上一次」卡片显示「本轮限量，还有 N 个排到下一轮」——
  之前这些条目从「可升级」里凭空消失，只能翻日志。
- **`POST /run` 立即返回**：原来要等整轮跑完（最坏 N × 420 秒）才回话，连接先超时。
  现在只回 `{ started: true }`，结果由客户端轮询 `/state` 里的 `lastRun` 拿到，
  并给这个 `promise` 加了未处理拒绝的兜底。界面提示从「检查完成」改成「这一轮已开始」。
- **`GET /versions` 支持 `fresh=1`**：绕过 5 分钟缓存，刚发新版时不必等缓存过期才看见。
- **版本列表说明截断**：包的历史版本超过 80 个时，界面明确写「共 N 个版本，这里列最近 M 个」，
  不再让人以为更老的版本不存在。

### 变更
- 新增日志模板 `runRejected`、`rollbackBlocked`、`badVersionCleared`；新增文案键
  `versionsBadClear`、`versionsBadClearDone`、`versionsTruncated`、`versionsDeferred`、
  `runStarted`（中英各一份，键对称由 `tools/check-repository.mjs` 校验）。
- `installOne` 的装前读取位置前移，注释与实现重新对齐。
- `lastRun` 与 `/state` 的 `lastRun` 增加 `deferred` 字段。

## [0.8.13] — 2026-11-29

### 新增
- 中英双 README：`README.md` 与 `README.en.md` 互为对照，顶部带语言切换
- `docs/assets/banner-{zh-CN,en}.svg` 横幅与三张 `feature-*-{zh-CN,en}-{light,dark}.svg` 特性卡，
  用 `<picture>` 跟随系统深浅色，不依赖外部图床
- `docs/guide.zh-CN.md` / `docs/guide.en.md`：把原来的实现细节从 README 挪出来，README 只留入口
- `CONTRIBUTING.md`、`AGENTS.md`、`SECURITY.md`、`SUPPORT.md`
- `.github/`：issue 模板（bug / feature）、PR 模板、`release.yml` 分类规则、`labels.json`、`dependabot.yml`
- `tools/check-repository.mjs` 与 CI：中英文案键对称、`dsh-au-` 类名与样式表闭合、README 图片存在性、
  版本号与 CHANGELOG 一致、无本机路径与凭据
- README 底部 Star History 图

### 变更
- README 从 688 行改成入口页：图标、一句话、横幅、徽章、首屏截图、三张特性卡、安装、状态与兼容性、
  开发与参与、Star History、许可；详细说明见 `docs/guide.*.md`
- `package.json` 的 `files` 增加 `README.en.md`、`CONTRIBUTING.md`、`SECURITY.md`、`SUPPORT.md`
- `engines.dsh` 与兼容性说明在 README 里单独成表，不再散落在正文

### 修复
- 自检脚本解析 `COPY` 时会被嵌套对象里的同名键误导，改成在 `const COPY = {` 之后定位并跳过字符串字面量

## [0.8.12] — 2026-11-29

### 新增
- 展示素材：`assets/icon.png`(512)、`assets/icon-180.png`(180) 与四张 1400 宽截图
- 仓库根 `screenshots.json`，供插件市场按 App Store 方式展示截图（1–8 条，路径相对该文件）
- README 顶部图标与「界面」小节四张截图的表格

### 变更
- `package.json` 的 `files` 增加 `screenshots.json` 与 `assets`
- 描述字段更新：原文还写着「在设置→插件更新里有独立一页」，该页在 0.8.3 已撤

## [0.8.11] — 2026-11-29

### 新增
- 记住「这一版在这台宿主上加载不起来」的版本（`load!` 前缀，与装失败的记录分开）
- 切换入口直接拒绝已知坏版本；版本列表把那些行标红「加载失败过」并禁用按钮

### 修复
- 回退后虽然又跑了一次热加载，但没记结果，日志看不出「现在好了没有」

## [0.8.10] — 2026-11-29

### 修复
- **把 `blocked` 当成换代码失败**：0.8.9 只判 `failed`，而宿主带 warning 时返回 `blocked`，
  于是盘上是坏版本、界面却报「已切换」
- **重复挂载路由**：热重载后两个实例并存时第二次注册抛 `duplicate prefix route`，
  现在只挂一次，命中重复时复用并记一条「不是错误」
- **日志风暴**：会话在写导致每几百毫秒一轮，同一原因 9 秒写 18 条；现在同一原因 10 分钟内只写一条
- **包数误报**：用「升级选中」跑子集时报「检查 1 个插件」，现在报 profile 全部依赖数

## [0.8.9] — 2026-11-29

### 修复
- 切换版本后热加载失败，不再报「已切换」：自动退回原版本、写一条 `rolledBack` 历史、
  再热加载一次，并返回「这一版加载不起来，已退回 X」

## [0.8.8] — 2026-11-29

### 新增
- **装前探测**：目标目录读不了（Windows 上常见 `EPERM`）就跳过这一轮，不记失败、不抑制
- **装后复查**：装前有、装后读不到 → 判定 `vanished`，按原版本自动恢复
- 恢复失败时在「现状」卡片用红字提示「包被卸掉了且没能恢复，需要手动重装」

### 修复
- 「webServer 还没就绪」不再写成「设置页会显示不可用」——那是等待，不是故障
- `report` 字面量补 `lagged`/`blocked` 初始化，避免 push 到 undefined

## [0.8.7] — 2026-11-27

### 变更
- 工具条移到「现状」卡片上方（先给操作，再看数据）
- Star 条跳转改为仓库首页
- 运行日志高度与更新记录一致（200px）
- 内嵌设置卡底部增加「收起设置」按钮

## [0.8.6] — 2026-11-27

### 变更
- **版本管理页成为主界面**：工具条 → 现状 → 插件列表 → 更新记录 → 运行日志 → 关于 → Star 条
- 设置卡只留参数调节，观测类内容全部搬到版本管理页
- 「关于」改两列键值布局；删掉「点个星」（Star 条在页面最底部）

### 移除
- 设置卡里的「上一次」「更新记录」「运行日志」「关于」，以及随之无用的
  `fire`、`doRollback`、进度轮询与六个 state（客户端 2343 → 2278 行）

## [0.8.5] — 2026-11-27

### 修复
- **开着自动安装，点「检查更新」却不装**：按钮固定发 `check`，而 `check` 一律只查不装
  - 主按钮语义跟随设置：开 → 「检查并安装」，关 → 「只检查」
  - 「一键升级」带 `force`，不再被「自动安装」开关挡住（那个开关管定时轮次，不管人手按的按钮）
- 未开自动安装时，可更新插件排到列表最上方

## [0.8.4] — 2026-11-27

### 修复
- **`registryMode` / `registryUrl` 保存后被静默丢弃**：`writeOverrides` 末尾兜底只认布尔，
  字符串键必须有专门分支。表现为接口回 200、日志记了 `settingsChanged`，但设置文件里没有这个键，
  界面又弹回默认值（0.7.5 起「安装源」实际从未生效）
- 写盘前统计「传了但一个都没落下」的键，记一条 `settingsDropped`
- 客户端保存后比对服务端快照与提交值，没存下来的显示「这些没存下来：…」而不是「已保存」

## [0.8.3] — 2026-11-27

### 变更
- 取消「显示位置」四个开关（连同 localStorage 镜像与改开关后自动重载）
- 不再注册 `settings.section`：「设置 → 插件更新」不再单独占一页
- 新增一次性「设置页搬家」提示（`localStorage` 去重，22 秒自动消失）

### 重构
- 通知卡抽成通用 `showNotice({badge,title,body,rows,more,dismissLabel,ms})`

### 修复
- 更新提醒原先「先标记再弹」，若那一刻已有卡片在显示，这一轮提醒会被吞掉；改为真的弹出来才标记

## [0.8.2] — 2026-11-27

### 修复
- 显示开关改完后就地重载读到的是旧镜像，切换第一次看起来「没生效」

## [0.8.1] — 2026-11-27

### 新增
- 版本管理页补齐：三格统计、一键升级、升级选中、检查更新（绕过缓存）、注册表面板
  （三档预设 + 每行 5 秒预算并联测 `/-/ping` 与根地址 + 自定义源）、复制诊断
- 设置内嵌到版本管理页
- 四个「显示位置」开关（0.8.3 已取消）

### 效率
- 版本列表按包按需拉缩略 packument；兼容性检查只在「已决定要装」时发一次请求

## [0.8.0] — 2026-11-27

> 与 [0.7.5](#075--2026-11-27) 代码完全相同：0.8.0 先发布，0.7.5 随后以同一份代码重发，现已弃用。

### 新增（0.8.0 与 0.7.5 相同）

### 新增
- **插件页「版本管理」标签**：列每个已装插件的全部已发布版本，点一下切过去
- **安装源**：跟随 pnpm / 官方源 / 大陆镜像 / 自定义
- **装前 DSH 兼容性预检**：按 `engines.dsh`（没有才看 `@deepseek-ai/dsh*` peer）
- **镜像落后标记**：用镜像时顺手比官方源，落后的写进「上一次」

## [0.7.5] — 2026-11-27

> 与 [0.8.0](#080--2026-11-27) 代码完全相同（0.8.0 先发布，0.7.5 随后重发）。**此版本已弃用**，请安装 latest。

## [0.7.4] — 2026-11-26

### 变更
- 「上一次」时间改为 `26/11/26 12:38`（两位年/月/日 + 时:分，本地时区）
- 「可更新」改为「已更新」，并且**只在真的装成后才说**（读 `installed`，剔掉带 `!failed` 的条目）
- 通知卡照 `dsh-cost-meter` 的峰/谷提醒重做：圆点徽标 + 标题行 + 正文 + 可滚动清单 + 右对齐主按钮

## [0.7.3] — 2026-11-26

### 变更
- 版面照 `dsh-cost-meter` 的设置页重做：分区卡片、小号分区标题、两级按钮、四色状态徽标
- 颜色与边框全部改走 `--dsw-alias-*` 主题变量，亮/暗色都对

### 效率
- 111 处内联 `style` 改为一次性注入的样式表 + `dsh-au-` 前缀类名
  （内联样式没有 hover/focus，且每次渲染重建几十个对象）

## [0.7.2] — 2026-11-25

### 修复
- 信息栏重复提示：`reason` 与状态词被拼成一句，与卡片里的原因逐字重复
- 英文状态词（`done`）泄漏到界面

## [0.7.1] — 2026-11-25

### 新增
- 设置页新增「关于 aupdate」信息组（版本、更新日志、源码仓库、反馈问题、点个星、分享）

## [0.7.0] — 2026-11-24

### 修复
- **进度只在手动点击时显示**：轮询写在 `fire()` 里，而更新多由定时器自动触发，自动轮次不读进度。
  改为常驻 3 秒轮询，界面据此显示「正在安装第 N/M 个」

## [0.6.9] — 2026-11-24

### 新增
- 安装进度实时显示与慢装超时提示

## [0.6.8] — 2026-11-24

### 修复
- 更新提醒显示 `undefined ? → ?`：后端存句子、前端读对象。改为结构化 `{name, from, to}`，两代格式都兼容

## [0.6.7] — 2026-11-24

### 新增
- 定期清理更新记录与运行日志，保留期限可选（默认 3 天）；回滚记录与其对应的更新一起保留

## [0.6.6] — 2026-11-24

### 变更
- 「立刻检查」按钮移进「上一次」卡片

## [0.6.5] — 2026-11-24

### 修复
- 切到 English 后自己跳回「跟随系统」（`load()` 依赖 `LANG`，切语言时重跑读到服务端旧值）

## [0.6.4] — 2026-11-24

### 变更
- 取消保存按钮，所有设置改为立即保存（攒 350ms 合并、请求串行、失败补回队列）

## [0.6.3] — 2026-11-24

### 变更
- 运行结果里的原因也做成事件码（`{code, args}`），随显示语言切换

## [0.6.2] — 2026-11-24

### 变更
- 日志内容跟随显示语言切换（zh/en）

## [0.6.1] — 2026-11-24

### 新增
- 设置页可选显示语言（跟随系统 / 中文 / English）

## [0.6.0] — 2026-11-24

### 变更
- 取消 `allow` 白名单，只保留 `exclude`
- 「上一次」结果持久化到磁盘，重启后不再变回「还没跑过」
- 更新记录改为可滚动，避免记录栏把页面顶长
- 日志中文化

## [0.5.0] — 2026-11-24

### 新增
- 「不自动更新的包」改为勾选清单（从 `/state` 拿已装列表，不用手抄包名）
- 发现可更新时在右下角弹提醒
- 日志倒序显示（最新在最上面）
- 「设置 → 插件更新」独立一页

## [0.4.2] — 2026-11-23

### 安全
- 设置页接口接入宿主连接准入（`connection.admit` / `requestRejection`），未授权请求返回 401

## [0.4.1] — 2026-11-23

### 修复
- 日志时间按本地时区显示（原先是 UTC）

## [0.4.0] — 2026-11-23

### 新增
- 设置页可直接查看运行日志

### 修复
- 面板「下一轮」显示真实等待时间，不再漏掉启动后那次短期检查
- 路由注册改为可重放，避免与 `webServer` 就绪时机赛跑

## [0.3.2] — 2026-11-22

### 修复
- 卡片副标题一直为空：文案键叫 `subtitle`，代码里写成了 `T.sub`

## [0.3.1] — 2026-11-22

### 修复
- 策略分支与回滚重放判断的两处 bug

## [0.3.0] — 2026-11-22

### 新增
- 跨进程锁（同一 profile 同时只装一个）
- 会话空闲探测（有子任务或会话正在写时让开）
- 单轮安装上限
- 动手前留快照

## 0.1.0 / 0.2.0 — 2026-11-22（未发布到 npm）

> 这两个版本只存在于仓库历史里，没有发布到 npm。首个公开发布版是 **0.3.0**。

### 新增
- 首个版本：定时检查 registry、串行安装、就地生效不重启
- 更新策略（跨大版本 / 预发布）、更新记录与按包回滚
- 四种调度模式（每 N 分钟 / 每 N 小时 / 每 N 天 / 每天固定时刻）（0.2.0）
- 失败抑制：装失败的 `包名@版本` 一段时间内不再重试（0.2.0）
- 更新记录去重（0.2.0）

[0.8.12]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.12
[0.8.11]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.11
[0.8.10]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.10
[0.8.9]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.9
[0.8.8]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.8
[0.8.7]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.7
[0.8.6]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.6
[0.8.5]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.5
[0.8.4]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.4
[0.8.3]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.3
[0.8.2]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.2
[0.8.1]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.1
[0.8.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.8.0
[0.7.5]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.5
[0.7.4]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.4
[0.7.3]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.3
[0.7.2]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.2
[0.7.1]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.1
[0.7.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.7.0
[0.6.9]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.9
[0.6.8]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.8
[0.6.7]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.7
[0.6.6]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.6
[0.6.5]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.5
[0.6.4]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.4
[0.6.3]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.3
[0.6.2]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.2
[0.6.1]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.1
[0.6.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.6.0
[0.5.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.5.0
[0.4.2]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.4.2
[0.4.1]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.4.1
[0.4.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.4.0
[0.3.2]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.3.2
[0.3.1]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.3.1
[0.3.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.3.0
[0.2.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.2.0
[0.1.0]: https://github.com/CalmSun/dsh-aupdate/releases/tag/v0.1.0
