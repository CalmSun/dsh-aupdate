# 更新日志

本文件记录每个版本的变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

每个 GitHub Release 的说明与此处对应，内容均来自实际提交。

> **关于 0.4.1 / 0.4.2 / 0.7.3 / 0.7.4**：这四个版本发布到了 npm，但仓库里没有以该版本号提交的
> `package.json`（是拿前一个提交的状态发布的）。因此它们**没有对应的 git tag 与 Release**，
> 也不在下面的 `## [x.y.z]` 列表里。要装请用 npm 版本号，或直接装 latest。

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
