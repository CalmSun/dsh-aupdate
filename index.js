/**
 * dsh-aupdate
 *
 * 定时查询可更新的 DSH 插件 → 串行安装 → 借 hmr 服务就地换掉插件代码。全程不重启应用。
 *
 * 安全边界：
 *  - registry 依赖查 npm dist-tags；GitHub Release 源覆盖配置映射的包与 `.tgz` file: 依赖；
 *    link: / 目录 file: / workspace: 仍一律跳过。
 *  - 安装严格串行（同一 profile 并行 pnpm 会抢锁失败）。
 *  - 热生效只用公开契约 reconcileProfile + runExclusive；服务不在就降级为「已装好，等重启」。
 *  - 有子任务在跑时不换代码（换了会把它们全部中止）。
 *  - 每个定时回调和启动项都包在 try 里：开机项抛错会让整个桌面壳退出。
 */
import { appendFileSync, cpSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'

export const name = 'dsh-aupdate'

/**
 * 当前插件版本，直接读 package.json。
 *
 * 设置页的「关于 aupdate」要显示版本；写死在 client 里每次发版都得改两处，
 * 还容易忘。这里在模块加载时读一次，发版只改 package.json 就够了。
 */
let pluginVersion = '0.0.0'
try {
  const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  if (typeof manifest.version === 'string' && manifest.version !== '') pluginVersion = manifest.version
} catch {
  // 读不到就显示 0.0.0，绝不让设置页因为一个版本号加载失败。
}

const LOG_MAX_BYTES = 1_000_000
/** 一次查询里同时在飞的 registry 请求数。 */
const FETCH_CONCURRENCY = 6
/** 单个包安装的上限；实测最慢 1m51s。 */
const INSTALL_TIMEOUT_MS = 420_000
/** 超过这个时长就写一条明确提示：别让人把网络重试误当成卡死。 */
const INSTALL_SLOW_MS = 120_000
const RELOAD_TIMEOUT_MS = 180_000
/** 这些包的 dist-tags.latest 落后于 next。 */
const NEXT_TAG_SCOPES = ['@deepseek-ai/dsh-']
const NPM_NAME_RE = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/iu
/** 会话目录多久没写入才算「真的闲」。 */
const SESSION_IDLE_MINUTES = 2
/** 跨进程的安装锁：同一 profile 同时跑两个 pnpm 会抢锁失败。 */
const LOCK_STALE_MS = 30 * 60 * 1000

// 上一次运行结果从磁盘恢复。原来是纯内存的，DSH 一重启就没了：设置页明明刚装过
// 东西，却显示「还没跑过」——那是真的没记住，不是没跑。注意这是在模块加载期调用，
// 所以只能依赖函数声明（readLastRun/readJson 都提升），不能依赖下面的 const。
let lastRun = readLastRun()
let running = null
// 一键兼容修复的运行状态。和 running / switching 一样是进程内闸门；
// 真正的跨进程互斥仍由 profile 锁（.aupdate-install.lock）负责。
let repairing = null
let lastRepair = null
let repairStatusCache = { at: 0, profileDir: '', lang: '', value: null }
let repairSequence = 0
// 「被让开」这条日志的节流状态：同一个原因短时间内只写一次。
const GATE_LOG_INTERVAL_MS = 10 * 60 * 1000
let lastGateStamp = ''
let lastGateAt = 0

/**
 * 正在进行的这一轮的进度。
 *
 * 原来安装阶段只有开始/结束两条日志，中途 registry 超时重试好几分钟时界面上
 * 一片空白——用户以为卡死。这里把「装到第几个、哪个包」记成可查询状态，
 * /state 每次读都带上，设置页就能实时显示。
 */
let progress = null
// 正在跑的子进程（安装/取消时用来结束整棵进程树）与本轮是否已被用户取消。
const activeChildren = new Set()
const cancelWaiters = new Set()
let cancelRequested = false

function setProgress(value) {
  progress = value
}

function updateProgressLine(line) {
  if (progress === null) return
  const text = oneLine(line, 160)
  if (text === '' || progress.line === text) return
  progress = { ...progress, line: text, at: Date.now() }
}

function clearProgress() {
  progress = null
}

function cancelActiveRun() {
  if (running === null && activeChildren.size === 0) return false
  // 「正在生效」（热重载）阶段没有可中断的子进程，硬取消只会在界面上假装正在取消。
  // 只有检查扫描与安装阶段可以取消。
  const phase = progress?.phase ?? ''
  if (typeof running !== 'undefined' && running !== null && phase !== '' && phase !== 'checking' && phase !== 'installing' && activeChildren.size === 0) return false
  cancelRequested = true
  for (const waiter of [...cancelWaiters]) { try { waiter() } catch {} }
  for (const child of [...activeChildren]) {
    try {
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        killer.on('error', () => { try { child.kill() } catch {} })
      } else {
        child.kill('SIGTERM')
        try { child.kill('SIGKILL') } catch {}
      }
    } catch {
      try { child.kill() } catch {}
    }
  }
  return true
}

function oneLine(value, limit = 2000) {
  const text = String(value ?? '')
    .replace(/[\r\n\u2028\u2029]+/gu, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/gu, ' ')
  return text.length > limit ? text.slice(0, limit) + '\u2026' : text
}

function logPath() {
  const fromEnv = process.env.DSH_AUTO_UPDATE_LOG
  if (typeof fromEnv === 'string' && fromEnv !== '') return fromEnv
  return join(homedir(), '.dsh', 'aupdate.log')
}

/**
 * 日志改成异步批量写。
 *
 * 原来每写一行都要 statSync + 判定 + appendFileSync，三个同步系统调用落在主线程上；
 * 一轮检查会写好几行，热重载时还会跟着 apply 连写。现在只把行推进队列，
 * 由一次 setImmediate 合批写盘，体积检查最多每 30 秒做一次。
 * 任何一步失败都只丢日志，不影响更新逻辑本身。
 */
let logDirTried = false
let logQueue = []
let logFlushing = false
let logCheckedAt = 0

function flushLog() {
  if (logQueue.length === 0) {
    logFlushing = false
    return
  }
  const payload = logQueue.join('')
  logQueue = []
  logFlushing = false
  const file = logPath()
  try {
    if (!logDirTried) {
      logDirTried = true
      mkdirSync(dirname(file), { recursive: true })
    }
    // 体积检查本来每行都做，现在最多 30 秒一次：日志超限不是实时需求。
    if (Date.now() - logCheckedAt > 30000) {
      logCheckedAt = Date.now()
      try {
        if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, file + '.old')
      } catch {}
    }
    appendFileSync(file, payload, 'utf8')
  } catch {
    // 落盘失败就算了，绝不能把日志问题抛进更新流程。
  }
}

/**
 * 结构化日志。
 *
 * 0.6.1 及以前是把成品句子写进文件：中文环境下写中文，那一刻语言就钉死了，
 * 之后在设置页切成 English，历史行仍然全是中文。要让日志跟着语言走，落盘的内容
 * 就不能是句子——这里改成写 code + 参数（一行一个 JSON 数组），等到读取时
 * 才按请求的语言渲染。想加一种语言只是多一张模板表。
 *
 * 兼容：旧格式的行是成品句子，解析失败就原样显示，不丢历史。
 */

/** 状态词。运行结果是数据（done/skipped/…），显示成哪种语言由读取侧决定。 */
const LOG_STATUS = {
  zh: {
    done: '完成', blocked: '已让开', failed: '失败', skipped: '已跳过', none: '无', ok: '成功',
    partial: '部分完成', busy: '正在跑', unavailable: '不可用', applying: '生效中',
    restart: '需重启', cancelled: '已取消',
  },
  en: {
    done: 'done', blocked: 'held off', failed: 'failed', skipped: 'skipped', none: 'none', ok: 'ok',
    partial: 'partly done', busy: 'busy', unavailable: 'unavailable', applying: 'applying',
    restart: 'restart needed', cancelled: 'cancelled',
  },
}

/** 设置项在日志里的名字：enabled / autoApply 这种字面量不该出现在面板上。 */
const LOG_FIELD_LABELS = {
  zh: {
    lang: '显示语言', enabled: '定时检查', autoApply: '自动安装', hotReload: '就地生效',
    checkOnStart: '启动先查', idleOnly: '忙时不动手', notify: '更新提醒',
    intervalMinutes: '检查间隔', firstDelayMinutes: '首次延迟', exclude: '不更新的包',
    allowMajor: '跨大版本', allowPrerelease: '预发布', scheduleMode: '调度方式',
    dailyAt: '每天时刻', everyHours: '每几小时', everyDays: '每几天',
    suppressHours: '失败抑制', maxPerCycle: '单轮上限', sessionIdleMinutes: '会话静默',
    historyRetentionDays: '更新记录保留', logRetentionDays: '运行日志保留', backupRetentionDays: '按包备份保留',
    prereleaseNextTag: '预发布检查 next 标签', prereleaseAll: '预发布扫描全量版本',
    githubReleaseCheck: 'GitHub Release 更新源', githubSources: 'GitHub 仓库映射',
  },
  en: {
    lang: 'display language', enabled: 'scheduled check', autoApply: 'auto-install',
    hotReload: 'apply in place', checkOnStart: 'check on start', idleOnly: 'hold while busy',
    notify: 'update notices', intervalMinutes: 'check interval', firstDelayMinutes: 'first delay',
    exclude: 'never-update list', allowMajor: 'major upgrades', allowPrerelease: 'prereleases',
    scheduleMode: 'schedule', dailyAt: 'time of day', everyHours: 'every N hours',
    everyDays: 'every N days', suppressHours: 'failure suppression', maxPerCycle: 'per-cycle cap',
    sessionIdleMinutes: 'session idle',
    historyRetentionDays: 'history retention', logRetentionDays: 'log retention', backupRetentionDays: 'backup retention',
    prereleaseNextTag: 'prerelease next tag', prereleaseAll: 'prerelease full scan',
    githubReleaseCheck: 'GitHub Release source', githubSources: 'GitHub repo mapping',
  },
}

function makeLogTemplates(lang) {
  const S = LOG_STATUS[lang] ?? LOG_STATUS.zh
  const labels = LOG_FIELD_LABELS[lang] ?? LOG_FIELD_LABELS.zh
  const zh = lang !== 'en'
  const sep = zh ? '、' : ', '
  const status = (value) => S[String(value ?? '')] ?? String(value ?? '')
  const list = (value) => (Array.isArray(value) ? value.join(sep) : String(value ?? ''))
  const onOff = (value) => (zh ? (value === true ? '开' : '关') : (value === true ? 'on' : 'off'))
  return {
    raw: (text) => String(text ?? ''),
    checked: (n, u) => (zh ? `检查 ${n} 个插件，${u} 个可更新` : `Checked ${n} plugin(s), ${u} update(s) available`),
    capped: (max, left) => (zh ? `本轮限量装 ${max} 个，剩下 ${left} 个下一轮再装` : `Capped at ${max} install(s) this cycle; ${left} left for the next round`),
    skipInstall: (why) => (zh ? `跳过安装：${list(why)}` : `Skipped installing: ${list(why)}`),
    snapshotTaken: (dir, files) => (zh ? `已留快照 ${dir}（${list(files)}）` : `Snapshot saved to ${dir} (${list(files)})`),
    snapshotFailed: (msg) => (zh ? `留快照失败：${msg}` : `Snapshot failed: ${msg}`),
    tookOverLock: (minutes) => (zh ? `接管了一个已挂 ${minutes} 分钟的安装锁` : `Took over an install lock left for ${minutes} min`),
    tookOverDeadLock: (pid, minutes) => (zh ? `接管了一个死进程（${pid}）留下的安装锁${typeof minutes === 'number' ? '，挂了 ' + minutes + ' 分钟' : ''}` : `Took over an install lock left by dead process ${pid}`),
    conflictIgnored: (key, action) => (zh ? `${action === 'undo' ? '恢复' : '忽略'}了冲突提示 ${key}` : `${action === 'undo' ? 'Restored' : 'Ignored'} conflict hint ${key}`),
    install: (name, target, ok, detail) => (zh
      ? `安装 ${name}@${target} → ${ok ? '成功' : '失败：' + (detail || '')}`
      : `Installed ${name}@${target} → ${ok ? 'ok' : 'failed: ' + (detail || '')}`),
    // 策略拒绝单独一类：它不是失败，是「还没到时候」。
    installTooNew: (name, target, readyAt) => (zh
      ? `安装 ${name}@${target} → 暂缓：这一版发布还不到 pnpm 的最小发布年龄${readyAt ? '，' + readyAt.slice(0, 16).replace('T', ' ') + ' UTC 之后可以装' : ''}`
      : `Installed ${name}@${target} → deferred: newer than pnpm's minimum release age${readyAt ? '; installable after ' + readyAt.slice(0, 16).replace('T', ' ') + ' UTC' : ''}`),
    installPrecheckFailed: (name, why) => (zh
      ? `安装 ${name} 预检未通过，未改动环境：${renderReason(why, lang)}`
      : `Pre-install check failed for ${name}, nothing changed: ${renderReason(why, lang)}`),
    githubTarballReady: (name, version, cached) => (zh
      ? `${name} ${version} 的 GitHub 安装包已就绪（${cached ? '命中本地缓存' : '新下载并通过 SHA256 校验'}）`
      : `${name} ${version} GitHub tarball ready (${cached ? 'cached' : 'downloaded and SHA256-verified'})`),
    githubVersionsFailed: (name, msg) => (zh
      ? `读取 ${name} 的 GitHub Release 列表失败：${msg}（仅影响版本列表补全）`
      : `Could not list GitHub Releases for ${name}: ${msg} (version list merge skipped)`),
    hotApply: (state, reason) => (zh
      ? `就地生效 → ${status(state)}${reason ? '：' + reason : ''}`
      : `Hot apply → ${status(state)}${reason ? ': ' + reason : ''}`),
    runCancelled: (n) => (zh ? `本轮已取消${n > 0 ? '，已记录已装好的 ' + n + ' 个' : ''}` : `Cycle cancelled${n > 0 ? '; ' + n + ' installed already recorded' : ''}`),
    runCancelRequested: () => (zh ? '收到取消请求，正在结束安装子进程' : 'Cancel requested; stopping the install process'),
    runCancelledInstall: (name, ok) => (zh ? `取消时 ${name} 已${ok ? '装好' : '停在中途'}` : `On cancel ${name} ${ok ? 'was installed' : 'stopped midway'}`),
    hotApplyRetry: (count, names) => (zh
      ? `就地生效首次没有完成（${count} 个条目未激活${names ? '：' + names : ''}），再试一次`
      : `Hot apply did not finish at first (${count} inactive entr${Number(count) === 1 ? 'y' : 'ies'}${names ? ': ' + names : ''}); retrying once`),
    hotApplyInactive: (count, names, detail) => (zh
      ? `宿主报告 ${count} 个条目未激活${names ? '（' + names + '）' : ''}${detail ? '：' + detail : ''}`
      : `Host reported ${count} inactive entr${Number(count) === 1 ? 'y' : 'ies'}${names ? ' (' + names + ')' : ''}${detail ? ': ' + detail : ''}`),
    cycle: (mode, state, reason) => (zh
      ? `本轮${mode === 'check' ? '检查' : '更新'} → ${status(state)}：${reason}`
      : `Cycle ${mode === 'check' ? 'check' : 'update'} → ${status(state)}: ${reason}`),
    cycleFailed: (reason) => (zh ? `本轮失败：${reason}` : `Cycle failed: ${reason}`),
    cycleThrew: (msg) => (zh ? `本轮抛错：${msg}` : `Cycle threw: ${msg}`),
    rollback: (name, from, to, ok, detail) => (zh
      ? `回滚 ${name} ${to} → ${from} → ${ok ? '成功' : '失败：' + (detail || '')}`
      : `Rolled back ${name} ${to} → ${from} → ${ok ? 'ok' : 'failed: ' + (detail || '')}`),
    rollbackRequest: (name, ok, reason) => (zh
      ? `收到回滚请求 ${name} → ${ok ? '成功' : '失败：' + (reason || '')}`
      : `Rollback requested for ${name} → ${ok ? 'ok' : 'failed: ' + (reason || '')}`),
    settingsChanged: (keys) => (zh
      ? `设置页改了：${list((Array.isArray(keys) ? keys : []).map((key) => labels[key] ?? String(key)))}`
      : `Settings changed: ${list((Array.isArray(keys) ? keys : []).map((key) => labels[key] ?? String(key)))}`),
    rescheduleFailed: (msg) => (zh ? `重排定时失败：${msg}` : `Rescheduling failed: ${msg}`),
    toolFailed: (msg) => (zh ? `工具调用失败：${msg}` : `Tool call failed: ${msg}`),
    toolUnavailable: (msg) => (zh ? `无法提供工具：${msg}` : `Could not offer the tool: ${msg}`),
    toolRegistered: (ok) => (zh ? `工具注册：${ok ? '成功' : '失败'}` : `Tool registered: ${ok ? 'ok' : 'failed'}`),
    toolRegisterThrew: (msg) => (zh ? `注册工具时抛错：${msg}` : `Tool registration threw: ${msg}`),
    routeFailed: (msg) => (zh ? `接口处理出错：${msg}` : `Route failed: ${msg}`),
    runRejected: (msg) => (zh ? `这一轮没能跑完：${msg}` : `The cycle could not finish: ${msg}`),
    rollbackBlocked: (name, version, range, dsh) => (zh
      ? `回滚 ${name} 到 ${version} 被拦下：该版本要求 DSH ${range}，当前宿主是 ${dsh}`
      : `Rollback of ${name} to ${version} blocked: it needs DSH ${range}, this host is ${dsh}`),
    badVersionCleared: (name, version) => (zh
      ? `已清除 ${name}@${version} 的「加载失败」记录`
      : `Cleared the "failed to load" record for ${name}@${version}`),
    backupFailed: (name, version, detail) => (zh ? `备份 ${name}@${version} 失败：${detail}` : `Backing up ${name}@${version} failed: ${detail}`),
    restored: (name, version, status) => (zh ? `已从备份恢复 ${name}@${version}（${status}）` : `Restored ${name}@${version} from backup (${status})`),
    restoreRequest: (name, version, ok, code) => (zh ? `收到恢复 ${name}@${version} 请求 → ${ok ? '成功' : code}` : `Restored request for ${name}@${version} → ${ok ? 'ok' : code}`),
    restoreFailed2: (name, version, detail) => (zh ? `恢复 ${name}@${version} 失败：${detail}` : `Restoring ${name}@${version} failed: ${detail}`),
    restoreMismatch2: (name, version, onDisk) => (zh ? `恢复 ${name}@${version} 后磁盘上是 ${onDisk}` : `After restoring ${name}@${version} the disk has ${onDisk}`),
    uninstalled: (name) => (zh ? `已卸载 ${name}` : `Uninstalled ${name}`),
    uninstallRequest: (name, ok, code) => (zh ? `收到卸载 ${name} 请求 → ${ok ? '成功' : code}` : `Uninstall request for ${name} → ${ok ? 'ok' : code}`),
    routeReady: (prefix) => (zh ? `设置接口已就绪：${prefix}` : `Settings route ready: ${prefix}`),
    routeReadyNoScope: (prefix) => (zh ? `设置接口已就绪（没有 effect 作用域）：${prefix}` : `Settings route ready (no effect scope): ${prefix}`),
    routeRegisterFailed: (msg) => (zh ? `无法注册设置接口：${msg}` : `Could not register the settings route: ${msg}`),
    routeRegisterThrew: (msg) => (zh ? `注册设置接口时抛错：${msg}` : `Route registration threw: ${msg}`),
    routeAlreadyMounted: (prefix) => (zh
      ? `设置接口 ${prefix} 已由上一个实例挂上，直接复用（不是错误）`
      : `Settings route ${prefix} is already mounted by a previous instance; reusing it (not an error)`),
    // 这条只在「第一次没抢到」时写：webServer 往往比插件晚就绪，下一句
    // routeReady 才是结论。措辞必须说清它是等待，不是失败。
    webServerMissing: () => (zh
      ? 'webServer 还没就绪，等它起来再挂设置接口（不是错误）'
      : 'webServer is not ready yet; will register the settings route once it is (not an error)'),
    toolScopeEnded: (msg) => (zh ? `工具作用域已结束：${msg}` : `Tool scope ended: ${msg}`),
    disabledBySettings: () => (zh ? '设置里已关闭自动更新，定时器待命' : 'Auto-update is off in settings; scheduler parked'),
    disabledByConfig: () => (zh ? '配置里已关闭自动更新，定时器待命，设置页仍然可用' : 'Auto-update is off in config; scheduler parked, settings page stays live'),
    // 清理日志按对象报数，几个数字一处说完，免得刷三行。
    // 安装进度：N/M 个 + 包名，超时时也给出上一包的明确提示。
    installing: (n, total, name) => (zh
      ? `正在安装第 ${n}/${total} 个：${name}`
      : `Installing ${n}/${total}: ${name}`),
    installingBatch: (count, names) => (zh
      ? `合并安装 ${count} 个插件（一次解析）：${names}`
      : `Installing ${count} plugins in one pass: ${names}`),
    installTimeout: (name, minutes) => (zh
      ? `${name} 安装超过 ${minutes} 分钟仍没结束，等本包收尾后继续`
      : `${name} has been installing for over ${minutes} min; will continue when it finishes`),
    installTimeoutBatch: (count, minutes) => (zh
      ? `合并安装的 ${count} 个插件已超过 ${minutes} 分钟，仍在解析依赖`
      : `The batch of ${count} plugins has been installing for over ${minutes} min; still resolving`),
    cleaned: (kind, rows, days) => (zh
      ? `清理${kind}：删掉 ${rows} 条超过 ${days} 天的`
      : `Cleaned ${kind}: removed ${rows} entr${rows === 1 ? 'y' : 'ies'} older than ${days} day(s)`),
    cleanSkipped: (kind) => (zh ? `${kind}没有需要清理的` : `Nothing to clean in ${kind}`),
    compatBlocked: (name, version, range, dsh) => (zh
      ? `${name}@${version} 跳过：要求 DSH ${range}，当前 ${dsh}`
      : `${name}@${version} skipped: needs DSH ${range}, host is ${dsh}`),
    mirrorLag: (name, upstream, mirror) => (zh
      ? `${name} 镜像落后：镜像 ${mirror}，官方 ${upstream}`
      : `${name} mirror lag: mirror ${mirror}, upstream ${upstream}`),
    registryPicked: (source) => (zh ? `安装源：${source}` : `Registry: ${source}`),
    settingsDropped: (keys) => (zh
      ? `这些设置没存下来（没有对应的校验分支）：${keys.join(', ')}`
      : `These settings were not stored (no validation branch): ${keys.join(', ')}`),
    switching: (name, from, to) => (zh
      ? '切换版本：' + name + ' ' + from + ' → ' + to
      : 'Switching: ' + name + ' ' + from + ' → ' + to),
    switchApplyFailed: (name, version, back, detail) => (zh
      ? name + ' ' + version + ' 加载不起来（' + detail + '），退回 ' + back
      : name + ' ' + version + ' would not load (' + detail + '); reverting to ' + back),
    switchReverted: (name, version, back) => (zh
      ? name + ' 已退回 ' + back + '（' + version + ' 加载失败）'
      : name + ' reverted to ' + back + ' (' + version + ' failed to load)'),
    switchRevertFailed: (name, back, detail) => (zh
      ? name + ' 退回 ' + back + ' 也失败：' + detail
      : name + ' could not be reverted to ' + back + ': ' + detail),
    vanishedBlocked: (name, restored) => (zh
      ? name + ' 被卸掉了：' + (restored ? '已恢复到原版本' : '没能恢复，需要手动重装')
      : name + ' vanished: ' + (restored ? 'restored to the previous version' : 'could not restore it; reinstall manually')),
    skippedBusy: (name) => (zh
      ? name + ' 的目录被占用，这一轮跳过'
      : name + ' directory is busy; skipped this cycle'),
    installSkippedBusy: (name, detail) => (zh
      ? name + ' 的目录被别的进程占着，这一轮跳过：' + detail
      : name + ' directory is held by another process; skipping this cycle: ' + detail),
    packageVanished: (name, before, restored, detail) => (zh
      ? name + ' 被卸掉了（装前 ' + before + '），' + (restored ? '已恢复到 ' + before : '恢复失败：' + detail)
      : name + ' vanished (was ' + before + '), ' + (restored ? 'restored to ' + before : 'restore failed: ' + detail)),
    switched: (name, from, to) => (zh
      ? '已切换：' + name + ' ' + from + ' → ' + to
      : 'Switched: ' + name + ' ' + from + ' → ' + to),
    reloaded: (status, reason) => (zh
      ? '就地生效：' + status + (reason ? '（' + reason + '）' : '')
      : 'Apply in place: ' + status + (reason ? ' (' + reason + ')' : '')),
    ready: (minutes, autoApply, hotReload) => (zh
      ? `已就绪：每 ${minutes} 分钟检查一次，自动安装=${onOff(autoApply)}，就地生效=${onOff(hotReload)}`
      : `Ready: every ${minutes} min, autoApply=${onOff(autoApply)}, hotReload=${onOff(hotReload)}`),
    repairStart: (count) => (zh
      ? `兼容修复：检查到 ${count} 个版本不兼容的已选插件`
      : `Compatibility repair: ${count} selected plugin(s) rejected by the runtime`),
    repairItem: (name, action, outcome, detail) => (zh
      ? `修复 ${name}（${action}）→ ${outcome}${detail ? '：' + detail : ''}`
      : `Repair ${name} (${action}) → ${outcome}${detail ? ': ' + detail : ''}`),
    repairFailed: (detail) => (zh ? `兼容修复失败：${detail}` : `Compatibility repair failed: ${detail}`),
  }
}

const LOG_TEMPLATES = { zh: makeLogTemplates('zh'), en: makeLogTemplates('en') }

/**
 * 原因事件。
 *
 * 运行结果里的「为什么没装 / 为什么不动手」以前直接拼成中文句子：写进 lastRun、
 * 拼进 report.reason、再喂给日志。语言一换，这些句子就是不动的中文，跟日志正文
 * 对不上。所以原因也照日志的做法拆成 { code, args }，渲染时才决定语言。
 *
 * 自由文本（pnpm 的报错、锁持有者、宿主给的 restart 原因）仍然是字符串：
 * 那些不是我们写的话，翻译不了，原样透出比乱翻更诚实。
 */
function makeReasonTemplates(lang) {
  const zh = lang !== 'en'
  const sep = zh ? '；' : '; '
  const ageText = (age) => {
    if (typeof age !== 'number' || !Number.isFinite(age)) return zh ? '刚才' : 'just now'
    return age < 1 ? (zh ? '不到 1' : 'under 1') : String(Math.round(age))
  }
  return {
    raw: (msg) => String(msg ?? ''),
    uncomparable: () => (zh ? '版本号无法比较' : 'Versions are not comparable'),
    latest: () => (zh ? '已经是最新' : 'Already up to date'),
    prerelease: () => (zh ? '是预发布版本，未允许' : 'Prerelease, not allowed'),
    major: (from, to) => (zh ? `跨大版本（${from} -> ${to}），未允许` : `Major version change (${from} -> ${to}), not allowed`),
    noTag: (tag) => (zh ? `没有 ${tag} 标签` : `No ${tag} tag`),
    noInstalled: () => (zh ? '读不到已装版本' : 'Installed version unreadable'),
    suppressed: (stamp) => (zh ? `上次安装失败，${stamp} UTC 前不再重试` : `Install failed before; not retried until ${stamp} UTC`),
    tooNew: (stamp) => (zh
      ? `这一版发布得还太新（pnpm 的最小发布年龄策略），${stamp} UTC 之后可以装`
      : `Published too recently for pnpm's minimum release age; installable after ${stamp} UTC`),
    lookupFailed: (msg) => (zh ? `查不到：${msg}` : `Lookup failed: ${msg}`),
    compatBlocked: (version, range, dsh) => (zh
      ? `${version} 要求 DSH ${range}，当前宿主是 ${dsh}，没装`
      : `${version} needs DSH ${range}; this host is ${dsh}, not installed`),
    incompatible: (range, dsh) => (zh
      ? `已装的版本要求 DSH ${range}，当前宿主是 ${dsh}`
      : `The installed version needs DSH ${range}; this host is ${dsh}`),
    mirrorLag: (upstream, mirror) => (zh
      ? `镜像还停在 ${mirror}，官方源已经是 ${upstream}`
      : `The mirror still has ${mirror}; upstream is at ${upstream}`),
    agentsBusy: (n) => (zh ? `${n} 个子任务在跑` : `${n} subagent(s) running`),
    sessionActive: (age) => (zh ? `会话在 ${ageText(age)} 分钟前还在写入` : `Session was written ${ageText(age)} min ago`),
    noDeps: () => (zh ? '这个 profile 里没有可检查的依赖' : 'No dependencies to check in this profile'),
    noUpdates: () => (zh ? '没有可更新的插件' : 'No updatable plugins'),
    versionIgnored: (version) => (zh ? `已忽略 ${version} 这个版本` : `Version ${version} is ignored`),
    runCancelled: (n) => (n > 0
      ? (zh ? `本轮已取消，已装好 ${n} 个（未做热生效，重启后生效）` : `Cancelled; ${n} installed (not hot-applied, applies after restart)`)
      : (zh ? '本轮已取消，没有安装任何插件' : 'Cancelled; nothing was installed')),
    runCancelledScan: () => (zh ? '本轮检查已取消，没有安装任何插件' : 'Check cancelled; nothing was installed'),
    checkOnly: () => (zh ? '只查不装' : 'Check only'),
    gated: (reasons) => (zh
      ? `${listOf(reasons, sep)}，这一轮不安装`
      : `${listOf(reasons, sep)} — not installing this cycle`),
    noCli: () => (zh ? '找不到 dsh 命令行入口，无法安装' : 'dsh CLI entry not found; cannot install'),
    noneInstalled: () => (zh ? '一个包都没装成' : 'No package installed successfully'),
    knownBadVersion: (version, detail) => (zh
      ? version + ' 之前在这台 DSH 上加载失败过（' + detail + '），已阻止再次切换；要重试请先在列表里清除这条记录'
      : version + ' failed to load on this host before (' + detail + '); switching is blocked — clear the record to retry'),
    switchApplyFailed: (detail) => (zh
      ? '这一版加载不起来，已退回原版本：' + detail
      : 'This version would not load; reverted to the previous one: ' + detail),
    switchReverted: (version, back) => (zh
      ? version + ' 加载失败，已退回 ' + back
      : version + ' failed to load; reverted to ' + back),
    switchRevertFailed: (version, detail) => (zh
      ? version + ' 加载失败，退回也失败：' + detail
      : version + ' failed to load and could not be reverted: ' + detail),
    vanishedRestored: (name) => (zh ? name + ' 装失败但已恢复到原版本' : name + ' failed to install but was restored'),
    vanishedBroken: (name) => (zh ? name + ' 已被卸掉且没能恢复，需要手动重装' : name + ' vanished and could not be restored; reinstall it manually'),
    skippedBusy: (n) => (zh ? n + ' 个包的目录被占用，本轮跳过' : n + ' package directory held by another process; skipped'),
    installedRestart: (n) => (zh ? `已安装 ${n} 个，待重启` : `Installed ${n}; restart pending`),
    installedNoHot: (n) => (zh ? `已安装 ${n} 个，未热生效` : `Installed ${n}; not applied in place`),
    installedWith: (n, reason) => (zh ? `已安装 ${n} 个；${reason}` : `Installed ${n}; ${reason}`),
    reloadUnavailable: () => (zh ? '这里没有能换插件的服务，已装好但要重启才生效' : 'No hot-reload service here; installed, applies after restart'),
    reloadApplying: () => (zh ? '换代码还没结束，稍后再看一次' : 'Hot apply still running; check again shortly'),
    reloadQueued: () => (zh ? '换代码还在排队，稍后再看一次' : 'Hot apply still queued; check again shortly'),
    reloadDone: () => (zh ? '插件已换好，界面没重开' : 'Plugins swapped; page not reloaded'),
    reloadOff: () => (zh ? '装好了，热生效是关的，重启后生效' : 'Installed; in-place apply is off, applies after restart'),
    reloadCancelled: () => (zh ? '安装期间有子任务开跑，这一次不换代码' : 'A subagent started during install; not swapping code'),
    reloadPending: (reason) => (zh
      ? `有改动需要重启 DSH 后才生效（${reason}）`
      : `Some changes will apply only after restarting DSH (${reason})`),
    reloadInactive: (count, names, detail) => (zh
      ? `热生效未完成：${count} 个插件条目没有恢复运行${names ? '（' + names + '）' : ''}${detail ? '：' + detail : ''}；已安装的新版本已经写入磁盘，请重启 DSH 并确认这些条目是否恢复`
      : `Hot apply incomplete: ${count} plugin entr${Number(count) === 1 ? 'y' : 'ies'} did not come back${names ? ' (' + names + ')' : ''}${detail ? ': ' + detail : ''}; installed versions are on disk — restart DSH and check whether those entries recover`),
    rollbackRestart: () => (zh ? '回滚完成，重启后生效' : 'Rollback done; applies after restart'),
    lockHeld: (holder, age) => (zh
      ? `另一个进程正在装（${holder || '看不见持有者'}${typeof age === 'number' ? `，${age} 分钟前` : ''}）`
      : `Another process is installing (${holder || 'holder unknown'}${typeof age === 'number' ? `, ${age} min ago` : ''})`),
    lockFailed: (msg) => (zh ? `抢锁失败：${msg}` : `Could not take the install lock: ${msg}`),
    rollbackNoRecord: (name) => (zh ? `没有可回滚的记录：${name}` : `Nothing to roll back: ${name}`),
    backupMissing: (name, version) => (zh ? `没有 ${name}@${version} 的备份` : `No backup for ${name}@${version}`),
    restoreFailed: (name, version, detail) => (zh ? `恢复 ${name}@${version} 失败：${detail}` : `Restoring ${name}@${version} failed: ${detail}`),
    restoreMismatch: (name, version, onDisk) => (zh ? `恢复 ${name}@${version} 后磁盘上是 ${onDisk}` : `After restoring ${name}@${version} the disk has ${onDisk}`),
    selfUninstall: () => (zh ? `本插件不卸载自己，请从插件页操作` : `This plugin does not uninstall itself; use the plugins page`),
    uninstallFailed: (detail) => (zh ? `卸载失败：${detail}` : `Uninstall failed: ${detail}`),
    uninstallIncomplete: (name, version) => (zh ? `${name} 卸载后盘上还有 ${version}` : `${name} still has ${version} on disk after uninstall`),
    runBusy: () => (zh ? '上一轮还没跑完' : 'The previous cycle is still running'),
    neverRun: () => (zh ? '还没跑过' : 'Never run'),
    lastSummary: (at, reason) => (zh ? `上一次：${at}；${reason}` : `Last run: ${at}; ${reason}`),
    stateBroken: () => (zh ? '没能完成，插件状态需要核对' : 'Did not finish; plugin state needs a check'),
    alreadyRunning: () => (zh ? '已经有一轮在跑' : 'A cycle is already running'),
    githubNoAsset: (version) => (zh
      ? `GitHub Release 的 ${version} 里没有可识别的 .tgz 安装包附件`
      : `GitHub Release ${version} has no recognizable .tgz asset`),
    githubNoSha: (assetName) => (zh
      ? `附件 ${assetName} 在 Release 里没有 SHA256SUMS 摘要，也没有 digest 字段，拒绝无校验下载`
      : `Asset ${assetName} has neither a SHA256SUMS entry nor a digest field; refusing unverified download`),
    githubShaMismatch: (assetName, expected, actual) => (zh
      ? `${assetName} 的 SHA256 校验不一致（期望 ${expected}…，实际 ${actual}…），已删除临时文件`
      : `SHA256 mismatch for ${assetName} (expected ${expected}…, got ${actual}…); partial file removed`),
    githubDownloadFailed: (assetName, detail) => (zh
      ? `${assetName} 下载失败：${detail}`
      : `Download failed for ${assetName}: ${detail}`),
    githubNameMismatch: (got, want) => (zh
      ? `tgz 内的包名是 ${got}，与目标 ${want} 不一致，拒绝安装`
      : `Tarball package name is ${got}, expected ${want}; refusing to install`),
    githubVersionMismatch: (got, want) => (zh
      ? `tgz 内的版本是 ${got}，与目标 ${want} 不一致，拒绝安装`
      : `Tarball version is ${got}, expected ${want}; refusing to install`),
    githubManifestInvalid: (pkg) => (zh
      ? `无法从 ${pkg} 的 tgz 里读出 package/package.json，拒绝安装`
      : `Could not read package/package.json from ${pkg} tarball; refusing to install`),
    githubSourceMismatch: (name) => (zh
      ? `${name} 的 GitHub 来源无效或 tgz 已不存在`
      : `GitHub source for ${name} is invalid or its tarball no longer exists`),
    localTgzMissing: (name, spec) => (zh
      ? `${name} 原版本的本地安装包已不存在（${spec}），拒绝用 npm 同名包替代恢复或回滚`
      : `Original local tarball for ${name} no longer exists (${spec}); refusing to substitute an npm package`),
    allPrecheckSkipped: (n, why) => (zh
      ? `全部 ${n} 个待装项预检未通过，未改动环境（首个原因：${why}）`
      : `All ${n} pending install(s) failed pre-checks; nothing changed (first: ${why})`),
  }
}

const REASON_TEMPLATES = { zh: makeReasonTemplates('zh'), en: makeReasonTemplates('en') }

function listOf(value, sep) {
  if (Array.isArray(value)) return value.filter((item) => item !== '').join(sep)
  return value === undefined || value === null ? '' : String(value)
}

/** 把参数里的原因对象就地翻成文字；数组要深挖，原因里可能嵌着原因。 */
function localizeArg(value, lang) {
  if (Array.isArray(value)) return value.map((item) => localizeArg(item, lang))
  if (value !== null && typeof value === 'object') {
    if (typeof value.code === 'string') return renderReason(value, lang)
    return value
  }
  return value
}

/**
 * 渲染一条原因。字符串原样返回——那是我们翻译不了的自由文本。
 */
function renderReason(value, lang) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value
  if (typeof value !== 'object') return String(value)
  const code = typeof value.code === 'string' ? value.code : ''
  const table = REASON_TEMPLATES[logLangOf(lang)]
  const render = table[code]
  const args = Array.isArray(value.args) ? value.args.map((item) => localizeArg(item, lang)) : []
  if (typeof render !== 'function') return '[' + code + '] ' + args.join(' ')
  try {
    return render(...args)
  } catch {
    return '[' + code + '] ' + args.join(' ')
  }
}

/** 只认 zh / en；其余（含 undefined）按中文渲染。 */
function logLangOf(choice) {
  return choice === 'en' ? 'en' : 'zh'
}

/** 渲染一条日志。认不出的 code 退化成一串参数，至少不丢信息。 */
function renderLogEntry(code, args, lang) {
  const table = LOG_TEMPLATES[logLangOf(lang)]
  // 参数里可能塞着原因对象（例如 skipInstall 的 why），先翻成文字再套模板。
  const values = (Array.isArray(args) ? args : []).map((item) => localizeArg(item, lang))
  const render = table[String(code)]
  if (typeof render !== 'function') return '[' + String(code) + '] ' + values.join(' ')
  try {
    return render(...values)
  } catch {
    return '[' + String(code) + '] ' + values.join(' ')
  }
}

/**
 * 写一条日志。
 *
 * @param code 模板名（见 makeLogTemplates），不是成品句子。
 * @param args 模板参数；自由文本走 raw。
 */
function writeLog(code, args = []) {
  const values = Array.isArray(args) ? args : []
  try {
    // 控制台固定中文：那是给开发者看的，跟界面语言无关。
    console.log('[dsh-aupdate] ' + oneLine(renderLogEntry(code, values, 'zh'), 400))
  } catch {}
  try {
    logQueue.push('[' + new Date().toISOString() + '] ' + oneLine(JSON.stringify([String(code), ...values])) + '\n')
    // 队列异常长说明写盘一直失败，直接丢掉最老的，避免吃内存。
    if (logQueue.length > 500) logQueue = logQueue.slice(-500)
    if (!logFlushing) {
      logFlushing = true
      setImmediate(flushLog).unref?.()
    }
  } catch {}
}

/** 进程要退出时把队列里剩下的写完，否则最后几行会丢。 */
function flushLogNow() {
  try {
    flushLog()
  } catch {}
}

/** 设置页最多回看多少行。再多就不该在这个面板里看了，直接开文件。 */
const LOG_TAIL_MAX_LINES = 1000

/**
 * 读日志尾部给设置页看。
 *
 * 日志文件满 1MB 就轮转成 .old，整份读进来再切尾巴比拼 offset 简单得多，
 * 代价也就是一次 1MB 的同步读。读之前先把待写队列刷下去，否则「刚点了检查、
 * 面板里却没有这一行」——差的就是 setImmediate 那一拍。
 * 读不到不算错误：可能从没跑过检查，也可能用户把文件删了。
 */
function readLogTail(limit, lang) {
  try {
    flushLogNow()
  } catch {}
  const file = logPath()
  const want = Math.min(Math.max(Math.floor(Number(limit)) || 200, 1), LOG_TAIL_MAX_LINES)
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return { path: file, exists: false, size: 0, total: 0, rows: [], rotated: existsSync(file + '.old') }
  }
  const all = raw.split('\n')
  // 每个进程都会补换行，split 后末尾必然多一个空串。
  if (all.length > 0 && all[all.length - 1] === '') all.pop()
  const rows = []
  const wanted = logLangOf(lang)
  for (const line of all.slice(-want)) {
    const match = /^\[([^\]]+)\] ([\s\S]*)$/u.exec(line)
    if (match === null) {
      rows.push({ at: '', text: line })
      continue
    }
    const body = match[2]
    // 新格式是 JSON 数组；0.6.1 及更早写的是成品句子，解析不出就原样显示。
    let parsed = null
    if (body.startsWith('[')) {
      try { parsed = JSON.parse(body) } catch {}
    }
    if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
      rows.push({ at: match[1], text: renderLogEntry(parsed[0], parsed.slice(1), wanted) })
    } else {
      rows.push({ at: match[1], text: body })
    }
  }
  let size = 0
  try {
    size = statSync(file).size
  } catch {}
  return { path: file, exists: true, size, total: all.length, rows, rotated: existsSync(file + '.old') }
}

/** 防御性读属性：Cordis 对未声明的读会抛。 */
function propOf(target, key) {
  try {
    return target?.[key]
  } catch {
    return undefined
  }
}

function serviceOf(ctx, key) {
  // 有 reflect 就先走 reflect.get：cordis 4 的 ctx 是 Proxy，裸读（以及 ctx.get）
  // 碰未在 inject 里声明的服务会抛 "cannot get property without inject"，而不是
  // 返回 undefined。connection 正是那种没声明的服务，用 ctx.get 会被我们自己的
  // catch 吞成 null，于是每个请求都判成 503。
  try {
    const reflect = propOf(ctx, 'reflect')
    if (reflect !== undefined && reflect !== null && typeof reflect.get === 'function') {
      return reflect.get(key) ?? null
    }
  } catch {}
  try {
    return (typeof ctx?.get === 'function' ? ctx.get(key) : undefined) ?? null
  } catch {
    return null
  }
}

function numberSetting(config, key, fallback, min, max) {
  const raw = config?.[key]
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
  if (!Number.isFinite(value)) return fallback
  return Math.min(Math.max(value, min), max)
}

function booleanSetting(config, key, fallback) {
  const value = config?.[key]
  if (value === undefined || value === null) return fallback
  return typeof value === 'boolean' ? value : false
}

function stringList(value) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const rows = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    // 设置页是手输的，前后空格一定有；重复项也去掉，免得白名单看起来比实际多。
    const text = item.trim()
    if (text === '' || seen.has(text)) continue
    seen.add(text)
    rows.push(text)
  }
  return rows
}

/**
 * 设置覆盖层。
 *
 * 设置页是客户端代码，它没法直接改宿主的 config 对象，所以把用户改过的项写进
 * 这个 JSON；settingsOf 读的时候叠在 config 之上。只有设置页写过的键才在文件里，
 * 其余仍然走 config / 默认值，两边不会互相打架。
 *
 * 读文件带 mtime 缓存：settingsOf 每轮都会调用，不做缓存等于每轮读一次盘。
 */
function settingsPath() {
  const fromEnv = process.env.DSH_AUPDATE_SETTINGS
  if (typeof fromEnv === 'string' && fromEnv !== '') return fromEnv
  return join(homedir(), '.dsh', 'aupdate-settings.json')
}

const OVERRIDEABLE = [
  'enabled', 'autoApply', 'hotReload', 'checkOnStart', 'idleOnly', 'notify',
  'intervalMinutes', 'firstDelayMinutes', 'exclude',
  'allowMajor', 'allowPrerelease',
  // 安装源与兼容性预检（0.8.0 借自 dsh-plugin-upgrader）。
  'registryMode', 'registryUrl', 'compatCheck',
  // 调度：四种节奏 + 失败抑制时长。这些键不写进 Config schema，
  // 只活在覆盖层里——Config 的字段类型是宿主校验的，加错一个类型
  // 会在加载期直接抛错，而覆盖层是我们自己的文件，改坏了只影响这一项。
  'scheduleMode', 'dailyAt', 'everyHours', 'everyDays', 'suppressHours',
  // 界面显示语言。存这里而不是浏览器里：换台机器、换个浏览器打开，选择还在。
  'lang',
  // 效率闸门：一轮最多装几个、会话多静才算闲。
  'maxPerCycle', 'sessionIdleMinutes',
  // 更新记录 / 运行日志 / 快照的保留期限（天）。0 = 永不清理。
  'historyRetentionDays', 'logRetentionDays', 'backupRetentionDays',
  // 被用户忽略的冲突提示：按「类型 + 涉及包名」存，忽略的是这条结论，
  // 而不是那个包——同一个包在别的检查里出问题仍然要报。
  'conflictIgnore',
  // 备份根目录。空 = ~/.dsh（默认）。四类落盘（manifest 快照、按包备份、
  // 版本快照、日志）都从它派生，换盘符或换目录时改这一处即可。
  'backupRoot',
  // 导出目录。空 = <备份目录>/aupdate-exports。想直接存到某个文件夹就填它。
  'exportsDir',
  // 用户可选：给 pnpm 子进程收紧网络重试/超时（仅本插件子进程 env）。
  'fastFetch',
  // 版本级忽略：存 "pkg@version" 字符串，自动更新跳过这些版本，手动仍可切。
  'ignoredVersions',
  // 预发布细化（都在 allowPrerelease 为 true 时才对普通包生效）：
  // prereleaseNextTag 允许非官方包看 next 标签；prereleaseAll 扫描全量 versions 里的预发布。
  'prereleaseNextTag', 'prereleaseAll',
  // GitHub Release 更新源：为 file: tgz 包（按仓库声明推断或显式映射）查 GitHub Release 的 .tgz 附件。
  'githubReleaseCheck', 'githubSources',
]

/** 四种调度模式。minutes 是原来的「间隔 N 分钟」，其余照抄竞品。 */
const SCHEDULE_MODES = ['minutes', 'hours', 'days', 'daily']

/**
 * 保留期限。默认 3 天——记录主要是「刚才装坏了什么」的现场，放太久只会占空间、
 * 还会让更新记录栏翻很久。0 表示永不自动清理。
 *
 * 这是天数不是毫秒：设置页传 3 就是 3 天，写入时钳到 [0, 3650]。
 */
const RETENTION_CHOICES = [1, 3, 7, 30, 90, 0]

function retentionOf(config, key, fallback) {
  const value = Number(config?.[key])
  if (!Number.isFinite(value)) return fallback
  return Math.min(Math.max(Math.round(value), 0), 3650)
}

/**
 * 界面语言。auto = 跟随系统（中文环境给中文，其余给英文）。
 *
 * 之所以要存到设置层而不是只留在 localStorage：这个值决定整页文案，
 * 换个浏览器或换台机器打开设置页时，用户不该再选一次。
 */
const LANG_CHOICES = ['auto', 'zh', 'en']

function langOf(config) {
  const text = typeof config?.lang === 'string' ? config.lang.trim().toLowerCase() : ''
  return LANG_CHOICES.includes(text) ? text : 'auto'
}

/** 数值型覆盖项的边界：写坏了钳进范围，而不是让设置页把插件配废。 */
const NUMBER_BOUNDS = {
  intervalMinutes: [10, 10080],
  firstDelayMinutes: [0, 1440],
  everyHours: [1, 168],
  everyDays: [1, 30],
  suppressHours: [0, 720],
  maxPerCycle: [0, 50],
  sessionIdleMinutes: [0, 120],
  historyRetentionDays: [0, 3650],
  logRetentionDays: [0, 3650],
}

let overrideCache = { stamp: null, value: {} }

function readOverrides() {
  const file = settingsPath()
  let stamp = 'missing'
  try {
    const info = statSync(file)
    stamp = info.mtimeMs + ':' + info.size
  } catch {
    // 文件不存在是正常状态：用户还没改过任何设置。
    overrideCache = { stamp: 'missing', value: {} }
    return overrideCache.value
  }
  if (overrideCache.stamp === stamp) return overrideCache.value
  const raw = readJson(file)
  const value = {}
  if (raw !== null && typeof raw === 'object') {
    for (const key of OVERRIDEABLE) {
      if (raw[key] !== undefined) value[key] = raw[key]
    }
  }
  overrideCache = { stamp, value }
  return value
}

/**
 * 只落盘校验过的字段：设置页传什么都可能，写坏了下次读出来会把插件配废。
 */
function writeOverrides(patch) {
  const current = { ...readOverrides() }
  const next = { ...current }
  // 有些键的合法结果就是「不存在」（例如清空 backupRoot 表示回到默认目录）。
  // 单看 next[key] 会把这种正确结果误报成「没存下来」，所以单独记一笔。
  const handled = new Set()
  for (const key of OVERRIDEABLE) {
    if (patch === null || typeof patch !== 'object' || patch[key] === undefined) continue
    const raw = patch[key]
    if (key === 'exclude') {
      next[key] = stringList(raw)
      continue
    }
    // 同样是一个字符串数组，必须有专门分支：落到下面的兜底会被丢掉，
    // 界面上点了「忽略」却什么都没发生。
    if (key === 'conflictIgnore') {
      next[key] = stringList(raw)
      continue
    }
    if (key === 'ignoredVersions') {
      next[key] = stringList(raw).filter((item) => /^.+@[^@]+$/u.test(item)).slice(0, 500)
      continue
    }
    // 保留期限三个键都是数字，走 RETENTION_CHOICES 的取值集合；
    // 不加这一支会落到「只认布尔」的兜底上被静默丢掉。
    if (key === 'historyRetentionDays' || key === 'logRetentionDays' || key === 'backupRetentionDays') {
      const value = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(value)) continue
      const days = Math.round(value)
      if (RETENTION_CHOICES.includes(days)) next[key] = days
      continue
    }
    if (key === 'backupRoot') {
      const cleaned = cleanBackupRoot(raw)
      if (cleaned === null) continue
      handled.add(key)
      if (cleaned === '') delete next[key]
      else next[key] = cleaned
      continue
    }
    if (key === 'exportsDir') {
      const cleaned = cleanBackupRoot(raw)
      if (cleaned === null) continue
      handled.add(key)
      if (cleaned === '') delete next[key]
      else next[key] = cleaned
      continue
    }
    if (key === 'dailyAt') {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (!/^([01]?\d|2[0-3]):([0-5]\d)$/u.test(text)) continue
      const [hour, minute] = text.split(':')
      next[key] = String(hour).padStart(2, '0') + ':' + minute
      continue
    }
    if (key === 'scheduleMode') {
      const text = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      if (SCHEDULE_MODES.includes(text)) next[key] = text
      continue
    }
    if (key === 'lang') {
      const text = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      if (LANG_CHOICES.includes(text)) next[key] = text
      continue
    }
    // 安装源。这两个键是字符串，而下面的兜底只认布尔——0.7.5 到 0.8.3 它们就是
    // 这样「保存成功、文件里没有」的：POST 返回 200、日志记了 settingsChanged，
    // 界面上却又弹回默认值。凡是新增字符串键，都必须在这里有一支，没有就被丢掉。
    if (key === 'registryMode') {
      const text = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      if (REGISTRY_MODES.includes(text)) next[key] = text
      continue
    }
    if (key === 'registryUrl') {
      const text = typeof raw === 'string' ? raw.trim().replace(/\/+$/u, '') : ''
      // 空串是合法值（清空自定义地址并退回跟随 pnpm）；非空必须是 http(s)。
      if (text === '' || /^https?:\/\/[^\s]+$/iu.test(text)) next[key] = text
      continue
    }
    // 仓库映射是对象，落到下面「只认布尔」的兜底会被静默丢掉。
    if (key === 'githubSources') {
      const cleaned = normalizeGithubSources(raw)
      if (cleaned === null) continue
      next[key] = cleaned
      handled.add(key)
      continue
    }
    const bounds = NUMBER_BOUNDS[key]
    if (bounds !== undefined) {
      const value = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(value)) continue
      next[key] = Math.min(Math.max(Math.round(value), bounds[0]), bounds[1])
      continue
    }
    if (typeof raw === 'boolean') next[key] = raw
    else if (raw === 'true' || raw === 'false') next[key] = raw === 'true'
  }
  // 传了、也是可覆盖的键，但一个都没落下来：记一条，别再静默成功。
  // 上面那类「字符串键没有分支」的 bug 只有日志能提前暴露。
  const asked = Object.keys(patch ?? {})
  const landed = asked.filter((key) => OVERRIDEABLE.includes(key) && (next[key] !== undefined || handled.has(key)))
  if (asked.length > 0 && landed.length === 0) {
    writeLog('settingsDropped', [asked])
  }
  const file = settingsPath()
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n', 'utf8')
  } catch (error) {
    return { ok: false, error: oneLine(error?.message ?? error, 200) }
  }
  // 缓存立刻跟上，否则这一轮读到的还是旧值。
  overrideCache = { stamp: null, value: {} }
  return { ok: true, value: next }
}

/** 只接受四种已知模式，写错了退回 minutes，绝不让调度器拿到一个不认识的字符串。 */
function scheduleModeOf(config) {
  const raw = config?.scheduleMode
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return SCHEDULE_MODES.includes(value) ? value : 'minutes'
}

/**
 * HH:MM 时钟。故意不接受秒、不接受 12 小时制、不接受 25:00：
 * 一个写错的时刻会让「每天几点」永远不触发，而用户不会去看日志。
 */
function clockOf(config, key, fallback) {
  const raw = config?.[key]
  const text = typeof raw === 'string' ? raw.trim() : ''
  const matched = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(text)
  if (matched === null) return fallback
  return String(matched[1]).padStart(2, '0') + ':' + matched[2]
}

/**
 * 这一轮跑完之后，隔多少分钟再跑。
 *
 * 竞品 niubi 的四种调度模式确实有用：有人想「每天凌晨三点跑一次」，
 * 有人想「每 6 小时」。但定时器本身仍然是「跑完再排下一次」——
 * 不是 setInterval 对齐到墙钟，因为一轮检查可能跑几分钟，
 * 对齐反而会让两次执行重叠。所以这里返回的是「从现在起多久」。
 */
function nextDelayMinutes(live, now) {
  switch (live.scheduleMode) {
    case 'hours':
      return live.everyHours * 60
    case 'days':
      return live.everyDays * 24 * 60
    case 'daily': {
      // 算出下一个 HH:MM 还有多久；刚好过点就顺延到明天，不留 0 分钟的空转。
      const [hour, minute] = live.dailyAt.split(':').map(Number)
      const target = new Date(now.getTime())
      target.setHours(hour, minute, 0, 0)
      let wait = target.getTime() - now.getTime()
      if (wait <= 0) wait += 24 * 60 * 60 * 1000
      return Math.round(wait / 60000)
    }
    default:
      return live.intervalMinutes
  }
}

function settingsOf(config) {
  const overrides = readOverrides()
  const merged = { ...(config !== null && typeof config === 'object' ? config : {}), ...overrides }
  config = merged
  return {
    enabled: booleanSetting(config, 'enabled', true),
    autoApply: booleanSetting(config, 'autoApply', true),
    hotReload: booleanSetting(config, 'hotReload', true),
    checkOnStart: booleanSetting(config, 'checkOnStart', true),
    idleOnly: booleanSetting(config, 'idleOnly', true),
    // 发现可更新版本时是否弹出提醒。默认开着：定时更新最容易出的事，是它一直在
    // 后台装，用户根本不知道装了什么、装到哪一版。
    notify: booleanSetting(config, 'notify', true),
    // 安装源：默认跟随 pnpm，选别的才动（生效值见 registryOf）。
    registryMode: registryModeOf(config),
    registryUrl: typeof config?.registryUrl === 'string' ? config.registryUrl : '',
    registry: registryOf(config),
    // 兼容性预检：装之前先看目标版本声明的 DSH 范围。默认开——宿主闸门是在
    // bundle 已经卸下之后才拒绝的，等它拒绝就已经晚了。
    compatCheck: booleanSetting(config, 'compatCheck', true),
    intervalMinutes: numberSetting(config, 'intervalMinutes', 1440, 10, 10080),
    firstDelayMinutes: numberSetting(config, 'firstDelayMinutes', 5, 0, 1440),
    exclude: stringList(config?.exclude),
    // 备份根目录（空 = 默认 ~/.dsh）。四类落盘目录都从它派生。
    backupRoot: typeof config?.backupRoot === 'string' ? config.backupRoot : '',
    exportsDir: typeof config?.exportsDir === 'string' ? config.exportsDir : '',
    // 默认允许跨大版本：这些都是 0.x 插件，按 semver 卡大版本等于几乎不更新。
    allowMajor: booleanSetting(config, 'allowMajor', true),
    // 默认不装预发布。注意：走 next 标签的包（@deepseek-ai/dsh-*）是显式选择，
    // 不受这一条限制，否则 DSH 本体永远停在旧版本上。
    allowPrerelease: booleanSetting(config, 'allowPrerelease', false),
    // 下面两项细化开关只在 allowPrerelease 为 true 时起作用：
    // prereleaseNextTag 默认开——普通包挂出的 next 标签通常就是上游想让人试的预发布；
    // prereleaseAll 默认关——全量扫 versions 能看到没挂 next 的预发布，但候选更多，按需打开。
    prereleaseNextTag: booleanSetting(config, 'prereleaseNextTag', true),
    prereleaseAll: booleanSetting(config, 'prereleaseAll', false),
    // GitHub Release 更新源：githubReleaseCheck 控制「file: tgz 包按 repository 自动推断」，
    // githubSources 是显式的「包名 → owner/repo」映射（配了映射的包总是启用，优先级最高）。
    githubReleaseCheck: booleanSetting(config, 'githubReleaseCheck', true),
    githubSources: normalizeGithubSources(config?.githubSources) ?? {},
    // 调度模式：intervalMinutes 只在 minutes 模式下生效，
    // 其余三种各有自己的参数，切模式不丢原来的值。
    lang: langOf(config),
    scheduleMode: scheduleModeOf(config),
    dailyAt: clockOf(config, 'dailyAt', '03:00'),
    everyHours: numberSetting(config, 'everyHours', 6, 1, 168),
    everyDays: numberSetting(config, 'everyDays', 1, 1, 30),
    // 装失败的 pkg@版本 在这么多小时内不再重试。0 = 不抑制，每轮都试。
    suppressHours: numberSetting(config, 'suppressHours', 6, 0, 720),
    // 一轮最多装几个。0 = 不限（保持原有行为）。
    // 装包会一直占着 pnpm 锁，20 个包连着装能把 profile 占住几十分钟；
    // 限一个数就把单次占用封顶，剩下的下一轮再来。
    maxPerCycle: numberSetting(config, 'maxPerCycle', 0, 0, 50),
    // 会话目录多少分钟内没有写入才算「闲」。0 = 不看会话写入，只看子任务。
    sessionIdleMinutes: numberSetting(config, 'sessionIdleMinutes', SESSION_IDLE_MINUTES, 0, 120),
    // 更新记录 / 运行日志的保留天数。0 = 永不清理，默认 3 天。
    historyRetentionDays: retentionOf(config, 'historyRetentionDays', 3),
    logRetentionDays: retentionOf(config, 'logRetentionDays', 3),
    // 按包备份的保留天数。默认 7 天：备份是「装坏了能立刻搬回去」的保险，
    // 比日志更值得留久一点，但也不该无限堆。
    backupRetentionDays: retentionOf(config, 'backupRetentionDays', 7),
    // 用户手动忽略掉的冲突结论。存成稳定的字符串键，界面上有「恢复」入口。
    conflictIgnore: stringList(config?.conflictIgnore),
    // 版本级忽略清单（pkg@version）：自动更新跳过它，手动切换仍可用。
    ignoredVersions: stringList(config?.ignoredVersions).filter((item) => /^.+@[^@]+$/u.test(item)).slice(0, 500),
    // 可选：给 pnpm 子进程收紧网络重试/超时（仅 env，不改 profile 文件）。默认关。
    fastFetch: booleanSetting(config, 'fastFetch', false),
    // 说明：这两个键不进 Config schema（见 OVERRIDEABLE 上的注释），
    // 所以只能通过设置页/覆盖层改，改坏了不会影响插件加载。
  }
}

const FIELDS = {
  enabled: { type: 'boolean', meta: { default: true, description: '启用定时检查' } },
  autoApply: { type: 'boolean', meta: { default: true, description: '发现新版本就安装' } },
  hotReload: { type: 'boolean', meta: { default: true, description: '安装后就地生效不重启' } },
  checkOnStart: { type: 'boolean', meta: { default: true, description: '启动后先查一次' } },
  idleOnly: { type: 'boolean', meta: { default: true, description: '有子任务在跑时不换代码' } },
  intervalMinutes: { type: 'number', meta: { default: 1440, description: '检查间隔（分钟）' } },
  firstDelayMinutes: { type: 'number', meta: { default: 5, description: '启动后多久开始第一次' } },
  exclude: { type: 'array', meta: { default: [], description: '不要自动更新的包' } },
  allowMajor: { type: 'boolean', meta: { default: true, description: '允许跨大版本更新' } },
  allowPrerelease: { type: 'boolean', meta: { default: false, description: '允许安装预发布版本' } },
}

const DICT = {
  enabled: 1, autoApply: 2, hotReload: 3, checkOnStart: 4, idleOnly: 5,
  intervalMinutes: 6, firstDelayMinutes: 7, exclude: 8,
  allowMajor: 12, allowPrerelease: 13,
}

export const Config = {
  uid: 9,
  refs: {
    1: FIELDS.enabled,
    2: FIELDS.autoApply,
    3: FIELDS.hotReload,
    4: FIELDS.checkOnStart,
    5: FIELDS.idleOnly,
    6: FIELDS.intervalMinutes,
    7: FIELDS.firstDelayMinutes,
    8: FIELDS.exclude,
    12: FIELDS.allowMajor,
    13: FIELDS.allowPrerelease,
    10: { type: 'object', meta: { default: {} }, dict: DICT },
  },
  type: 'object',
  dict: FIELDS,
  meta: { default: {} },
  toJSON() {
    return { uid: 9, refs: Config.refs }
  },
  '~standard': {
    version: 1,
    vendor: 'dsh-aupdate',
    validate(value) {
      const source = value !== null && typeof value === 'object' ? value : {}
      return { value: { ...source, ...settingsOf(source) } }
    },
  },
}

/**
 * 更新历史。
 *
 * 竞品里 publieople 的「动手前快照、随时回滚」和 chendaleiQ 的「更新记录：谁、从哪个版本、
 * 到哪个版本、什么时候、成没成」都是同一件事的两面：出问题时人得知道刚才动了什么。
 * 这里把两者并起来——每成功装上一个包就留一条，带上旧版本，回滚就靠它。
 */
const HISTORY_MAX = 200

function historyPath() {
  return join(dirname(settingsPath()), 'aupdate-history.json')
}

/**
 * 上一次运行结果落盘。
 *
 * 「上一次」这张卡是设置页最有用的东西——它告诉你最近一轮什么时候跑、查了多少个、
 * 装成了几个。但它是纯内存状态，DSH 一重启就归零，页面显示「还没跑过」，而磁盘上
 * 明明有刚装好的包。所以照历史表的做法落一份在 ~/.dsh 下。
 *
 * 读的时候按字段逐个校验：这个文件可能是别的版本写的，缺字段就当默认值，
 * 绝不因为一个坏文件让插件加载失败。
 */
function lastRunPath() {
  return join(dirname(settingsPath()), 'aupdate-lastrun.json')
}

function readLastRun() {
  let raw = null
  try {
    raw = readJson(lastRunPath())
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object') return null
  if (typeof raw.at !== 'string' || raw.at === '') return null
  const textList = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
  /**
   * 待更新清单。
   *
   * 0.6.7 及更早把这一项存成「名字 1.0 -> 1.1」的句子，界面只能整行照搬；
   * 现在存 { name, from, to }，提醒和设置页才能把包名和版本分开排版。
   * 旧数据在这里解析回来，不需要用户清文件。
   */
  const updateList = (value) => {
    if (!Array.isArray(value)) return []
    const out = []
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        if (typeof item.name !== 'string' || item.name === '') continue
        out.push({
          name: item.name,
          from: typeof item.from === 'string' ? item.from : '',
          to: typeof item.to === 'string' ? item.to : '',
        })
        continue
      }
      if (typeof item !== 'string' || item === '') continue
      const match = /^(.*) (\S+) -> (\S+)$/u.exec(item)
      if (match === null) out.push({ name: item, from: '', to: '' })
      else out.push({ name: match[1], from: match[2], to: match[3] })
    }
    return out
  }
  return {
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    at: raw.at,
    checked: Number.isFinite(raw.checked) ? raw.checked : 0,
    updates: updateList(raw.updates),
    installed: textList(raw.installed),
    reload: typeof raw.reload === 'string' ? raw.reload : 'none',
    reloadInactive: raw.reloadInactive !== null && typeof raw.reloadInactive === 'object' ? {
      count: Number.isFinite(Number(raw.reloadInactive.count)) ? Number(raw.reloadInactive.count) : 0,
      names: typeof raw.reloadInactive.names === 'string' ? raw.reloadInactive.names : '',
      entries: Array.isArray(raw.reloadInactive.entries) ? raw.reloadInactive.entries.filter((item) => typeof item === 'string') : [],
    } : null,
    // 0.6.2 及更早存的是句子；0.6.3 起是 { code, args }，两种都要能读。
    reason: typeof raw.reason === 'string'
      ? raw.reason
      : (raw.reason !== null && typeof raw.reason === 'object' ? raw.reason : ''),
    snapshot: typeof raw.snapshot === 'string' ? raw.snapshot : '',
    // 0.7.x 及更早没有这两项；缺了就是空数组，不当成坏数据。
    lagged: Array.isArray(raw.lagged)
      ? raw.lagged.filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string')
      : [],
    blocked: Array.isArray(raw.blocked)
      ? raw.blocked.filter((row) => row !== null && typeof row === 'object' && typeof row.name === 'string')
      : [],
  }
}

function saveLastRun(value) {
  try {
    const file = lastRunPath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
  } catch {
    // 记不住也不要紧，最坏的结果就是下次重启又显示「还没跑过」，不该影响更新本身。
  }
}

// 和失败表一样按 mtime+size 判新旧：这个文件也在 ~/.dsh 下跨 profile 共用，
// 读到一次就永久缓存会让另一个进程刚写的记录在这边看不见。
let historyCache = { stamp: null, value: [] }

function readHistory() {
  const file = historyPath()
  let stamp = 'missing'
  try {
    const info = statSync(file)
    stamp = info.mtimeMs + ':' + info.size
  } catch {
    historyCache = { stamp: 'missing', value: [] }
    return historyCache.value
  }
  if (historyCache.stamp === stamp) return historyCache.value
  const raw = readJson(file)
  const rows = Array.isArray(raw?.entries) ? raw.entries : []
  historyCache = {
    stamp,
    value: rows.filter((row) => row !== null && typeof row === 'object'),
  }
  return historyCache.value
}

function saveHistory(rows) {
  const value = rows.slice(0, HISTORY_MAX)
  try {
    const file = historyPath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ entries: value }, null, 2) + '\n', 'utf8')
    const info = statSync(file)
    historyCache = { stamp: info.mtimeMs + ':' + info.size, value }
    return true
  } catch {
    // 记不上历史不影响更新本身，绝不能让它把这一轮搞挂。
    historyCache = { stamp: null, value: [] }
    return false
  }
}

/**
 * 写一条历史。
 *
 * 去重抄的是 chendaleiQ：同一个包、同样的 from→to，只留最新那条。
 * 否则「装了但磁盘上没变」这类失败每一轮都写一条，几十轮之后记录里
 * 全是同一行，回滚时反而找不到真正要回的那个点。
 * 注意只合并 from/to 完全相同的：1.0→1.1 和 1.0→1.2 是两件事，不能并。
 */
function appendHistory(row) {
  const rows = readHistory().slice()
  const duplicate = rows.findIndex((item) =>
    item.name === row.name &&
    item.from === row.from &&
    item.to === row.to &&
    item.profile === row.profile &&
    item.rolledBack !== true &&
    row.rolledBack !== true,
  )
  if (duplicate >= 0) rows.splice(duplicate, 1)
  rows.unshift(row)
  saveHistory(rows)
}

/**
 * 失败抑制。
 *
 * 抄的是 publieople 的做法：装失败的 pkg@版本 记下来，短时间内不再重试。
 * 没有这一条时，一个坏版本会让每一轮检查都去装一次、失败一次——
 * 日志被刷满，pnpm 被占着，而结果是注定的。注意键是「包名@版本」
 * 而不是包名：升级到新版本之后仍要重新试一次，那是新的事实。
 */
const FAILURE_MAX = 100

function failurePath() {
  return join(dirname(settingsPath()), 'aupdate-failures.json')
}

// 这个文件在 ~/.dsh 下，是所有 profile 共用的；两个进程都会写它，
// 所以和设置覆盖层一样按 mtime 判新旧，不能读到一次就永久缓存。
let failureCache = { stamp: null, value: [] }

function readFailures() {
  const file = failurePath()
  let stamp = 'missing'
  try {
    const info = statSync(file)
    stamp = info.mtimeMs + ':' + info.size
  } catch {
    failureCache = { stamp: 'missing', value: [] }
    return failureCache.value
  }
  if (failureCache.stamp === stamp) return failureCache.value
  const raw = readJson(file)
  const rows = Array.isArray(raw?.entries) ? raw.entries : []
  failureCache = {
    stamp,
    value: rows.filter((row) => row !== null && typeof row === 'object' && typeof row.key === 'string'),
  }
  return failureCache.value
}

function saveFailures(rows) {
  const value = rows.slice(0, FAILURE_MAX)
  try {
    const file = failurePath()
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ entries: value }, null, 2) + '\n', 'utf8')
    // 写成功后把缓存指向刚写的内容，下次读不必再解析一遍。
    const info = statSync(file)
    failureCache = { stamp: info.mtimeMs + ':' + info.size, value }
    return true
  } catch {
    failureCache = { stamp: null, value: [] }
    return false
  }
}

/**
 * 「这一版在这台宿主上加载不起来」。
 *
 * 和 noteFailure（装不上）分开记：那个会被 suppressHours 过期清掉，而这里记的是
 * 「换代码时炸了」——它不会因为时间过去就变好，除非宿主或插件本身变了。
 * 存在同一个 failures 文件里，用 'load!' 前缀区分，省一个文件。
 */
function noteBadVersion(pkgName, version, detail) {
  const key = 'load!' + pkgName + '@' + version
  const rows = readFailures().filter((row) => row.key !== key)
  // 记下「在哪个宿主版本上炸的」：这条结论只对那个宿主成立。换了 DSH 之后
  // 加载失败的原因（bundle 里声明的包名、宿主闸门）可能已经不同了，不能沿用。
  rows.unshift({ key, at: new Date().toISOString(), detail: oneLine(detail, 300), dsh: dshVersion() ?? '' })
  saveFailures(rows.slice(0, FAILURE_MAX))
}

function badVersionOf(pkgName, version) {
  const key = 'load!' + pkgName + '@' + version
  const row = readFailures().find((item) => item.key === key)
  if (row === undefined) return null
  // 宿主换过版本就不再生效：那是另一台宿主的结论。读不到当前版本时仍然拦，
  // 宁可保守——真出问题用户还能手动清除这条记录。
  const here = dshVersion()
  if (here !== null && typeof row.dsh === 'string' && row.dsh !== '' && row.dsh !== here) return null
  return row
}

function clearBadVersion(pkgName, version) {
  const key = 'load!' + pkgName + '@' + version
  const rows = readFailures()
  if (!rows.some((row) => row.key === key)) return
  saveFailures(rows.filter((row) => row.key !== key))
}

/**
 * pnpm 的供应链策略拒绝：这个版本发布得还不够久。
 *
 * 这是可预期的时间问题，不是安装失败——pnpm 的 minimumReleaseAge 会拒绝任何
 * 「发布不满 N 小时」的版本，而它在几小时后自然就满足了。以前把它当普通失败
 * 记进抑制表，等于用一个错误的理由把这个版本按住 4 小时，而且日志里只说
 * 「失败」，看的人不知道等一等就会好。
 *
 * pnpm 的原文形如：
 *   pkg@1.2.3 was published at 2026-12-08T06:13:56.000Z,
 *   within the minimumReleaseAge cutoff (2026-12-07T06:24:35.776Z)
 * 从这两行里能直接读出「发布时刻」和「门槛时刻」——门槛就是可以装的最早时间。
 */
function policyRejectionOf(output) {
  const text = String(output ?? '')
  if (!/minimumReleaseAge/iu.test(text)) return null
  const published = /was published at ([0-9T:.\-]+Z)/iu.exec(text)
  const cutoff = /minimumReleaseAge cutoff \(([0-9T:.\-]+Z)\)/iu.exec(text)
  const publishedAt = published === null ? null : Date.parse(published[1])
  const readyAt = cutoff === null ? null : Date.parse(cutoff[1])
  return {
    // 门槛时刻就是这个版本「够老」的那一刻，之后重试就能装上。
    readyAt: Number.isFinite(readyAt) ? new Date(readyAt).toISOString() : null,
    publishedAt: Number.isFinite(publishedAt) ? new Date(publishedAt).toISOString() : null,
  }
}

/**
 * pnpm 的「构建脚本待批准」错误识别：pnpm 11 默认不运行依赖的 install/postinstall 脚本，
 * 遇到 allowBuilds 占位或未批准时会报 'Ignored build scripts' / 'approve-builds' 等文本，
 * 包其实可能装了一半。插件只把它翻译成可操作提示（列出包名），不改用户配置。
 */
function buildApprovalOf(output) {
  const text = String(output ?? '')
  if (!/allowBuilds|onlyBuiltDependencies|Ignored build scripts|approve-builds|ignoredBuilds/iu.test(text)) return null
  const names = [...new Set([...text.matchAll(/(?:^|[\s:,(])((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@(\d[\w.+-]*)/giu)].map((m) => m[1] + '@' + m[2].replace(/[.,;:]+$/u, '')))].slice(0, 6)
  return { packages: names }
}

/**
 * 记一次「这个版本现在装不上」。
 *
 * until 是明确的到期时刻（ISO）：策略拒绝这种「还没到时候」的情况用它，
 * 到期时间由 pnpm 的门槛时刻决定，而不是 simple 地加一个抑制时长。
 */
function noteFailure(pkgName, version, until = '') {
  const key = pkgName + '@' + version
  const rows = readFailures().filter((row) => row.key !== key)
  const row = { key, at: new Date().toISOString() }
  if (typeof until === 'string' && until !== '') row.until = until
  rows.unshift(row)
  saveFailures(rows)
}

function clearFailure(pkgName, version) {
  const key = pkgName + '@' + version
  const rows = readFailures()
  if (!rows.some((row) => row.key === key)) return
  saveFailures(rows.filter((row) => row.key !== key))
}

/** 这个 pkg@版本 是否还在抑制窗口内。suppressHours 为 0 时永不抑制。 */
function suppressedUntil(pkgName, version, settings, now) {
  if (settings.suppressHours <= 0) return null
  const key = pkgName + '@' + version
  const row = readFailures().find((item) => item.key === key)
  if (row === undefined) return null
  // 有明确的到期时刻就用它：策略拒绝的到期时间由 pnpm 的门槛决定，
  // 拿「失败时刻 + 抑制时长」去估会算错。
  const fixed = Date.parse(String(row.until ?? ''))
  if (Number.isFinite(fixed)) return fixed > now.getTime() ? new Date(fixed) : null
  const at = Date.parse(String(row.at ?? ''))
  if (!Number.isFinite(at)) return null
  const until = at + settings.suppressHours * 3600_000
  return until > now.getTime() ? new Date(until) : null
}

/**
 * 该不该从这个版本升到那个版本。
 *
 * 三条规则，对应竞品的三种默认值：
 *  - 预发布：默认不装（chendaleiQ 同款），但 next 标签是显式选择，不受限；
 *  - 跨大版本：默认允许。这些插件基本都是 0.x，按 semver 把 0.1 -> 0.2 当大版本卡住，
 *    等于永远不更新（publieople 就把这类行标成「范围外」）；
 *  - 降级：不装。
 */
function upgradeVerdict(target, current, tag, settings) {
  const a = parseVersion(target)
  const b = parseVersion(current)
  if (a === null || b === null) return { ok: false, code: 'uncomparable', why: { code: 'uncomparable' } }
  if (compareVersions(target, current) <= 0) return { ok: false, code: 'latest', why: { code: 'latest' } }
  // parseVersion 对正式版返回的是空数组而不是 null，判空得看长度。
  if (a.pre.length > 0 && tag !== 'next' && !settings.allowPrerelease) {
    return { ok: false, code: 'prerelease', why: { code: 'prerelease' } }
  }
  // 版本段存在 core 里：core[0] 是主版本。
  if (!settings.allowMajor && a.core[0] !== b.core[0]) {
    return { ok: false, code: 'major', why: { code: 'major', args: [b.core[0], a.core[0]] } }
  }
  return { ok: true }
}

function parseVersion(text) {
  const raw = String(text ?? '').trim().replace(/^v/iu, '')
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(raw)
  if (match === null) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === undefined ? [] : match[4].split('.'),
  }
}

function comparePre(a, b) {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i]
    const y = b[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/u.test(x)
    const ny = /^\d+$/u.test(y)
    if (nx && ny) {
      const diff = Number(x) - Number(y)
      if (diff !== 0) return diff > 0 ? 1 : -1
      continue
    }
    if (nx !== ny) return nx ? -1 : 1
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/** 1 = a 更新，0 = 相同，-1 = a 更旧；解析不了返回 null。 */
function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return null
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] > right.core[i] ? 1 : -1
  }
  return comparePre(left.pre, right.pre)
}

function distTagFor(pkgName) {
  return NEXT_TAG_SCOPES.some((prefix) => pkgName.startsWith(prefix)) ? 'next' : 'latest'
}

/* ── 安装源 / 兼容性预检 / 镜像落后 ─────────────────────────────────────
 *
 * 这三样是从 dsh-plugin-upgrader 学来的（差距清单见 docs/BORROWED-FROM-UPGRADER.md），
 * 但按 aupdate 自己的量级实现：
 *
 * - 安装源：没选就不干预——dist-tags 走官方源、pnpm 用自己配置的源，和改造前
 *   一个字节都不差；选了才把 dist-tags 和 npm_config_registry 一起换过去。
 * - 兼容性预检：只在「已经决定要装这个版本」时读一次该版本的 manifest（几 KB），
 *   不像竞品那样为了版本列表去拉整份 packument（24 个包 2.88 MB）。
 * - 镜像落后：只有用了镜像才多查一次官方源的 dist-tags，默认零额外请求。
 */
const OFFICIAL_REGISTRY = 'https://registry.npmjs.org'
const REGISTRY_MIRROR = 'https://registry.npmmirror.com'
const REGISTRY_MODES = ['pnpm', 'npmjs', 'mirror', 'custom']

function registryModeOf(config) {
  const mode = typeof config?.registryMode === 'string' ? config.registryMode : ''
  return REGISTRY_MODES.includes(mode) ? mode : 'pnpm'
}

/**
 * 生效的源；'' 表示不干预。
 *
 * 自定义源只认 http(s) 并去掉尾部斜杠：后头是直接拼 URL 的，不校验的话一个
 * file: 或者带空格的串会变成更难查的「查不到版本」。
 */
function registryOf(config) {
  const mode = registryModeOf(config)
  if (mode === 'pnpm') return ''
  if (mode === 'npmjs') return OFFICIAL_REGISTRY
  if (mode === 'mirror') return REGISTRY_MIRROR
  const raw = typeof config?.registryUrl === 'string' ? config.registryUrl.trim().replace(/\/+$/u, '') : ''
  return /^https?:\/\/[^\s]+$/iu.test(raw) ? raw : ''
}

/** 查 dist-tags 用的基地址：没选源也走官方源（和改造前一致）。 */
function tagsBaseOf(registry) {
  return registry === '' ? OFFICIAL_REGISTRY : registry
}

/**
 * 当前宿主真正在跑的 DSH 版本。
 *
 * 兼容性闸门比的是 @deepseek-ai/dsh-app-boot 的版本——入口加载的是哪一份，闸门
 * 就用哪一份。桌面版入口在 app.asar 里，命令行启动看到的是 profile 里那份，两者
 * 可能不是同一个构建；从入口往上找是两种布局都对读法，读一个写死的路径会在两者
 * 不一致时骗人。读不到就返回 null：宁可漏拦，也不要按猜的版本误拦。
 */
let dshVersionMemo = null
const RUNTIME_PACKAGE = '@deepseek-ai/dsh-app-boot'

function dshVersion() {
  if (dshVersionMemo !== null) return dshVersionMemo
  const versionAt = (file) => {
    const raw = readJson(file)
    return raw !== null && typeof raw.version === 'string' && raw.version.trim() !== '' ? raw.version.trim() : null
  }
  const beside = (entry) => {
    let dir = dirname(entry)
    for (let depth = 0; depth < 10; depth += 1) {
      const found = versionAt(join(dir, 'node_modules', RUNTIME_PACKAGE, 'package.json'))
      if (found !== null) return found
      const up = dirname(dir)
      if (up === dir) return null
      dir = up
    }
    return null
  }
  try {
    for (const entry of process.argv.slice(1, 7)) {
      if (typeof entry !== 'string' || !/[.]c?js$/iu.test(entry)) continue
      const found = beside(entry)
      if (found !== null) {
        dshVersionMemo = found
        return found
      }
    }
  } catch {}
  return null
}

const SEMVER_RANGE_TOKEN = /^(>=|<=|>|<|=|~>|~|\^)?[vV]?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u
const SEMVER_PARTIAL = /^[vV]?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u
const SEMVER_BUILD = /\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*/gu
const semverRangeCache = new Map()

function semverIsX(value) {
  return value === undefined || value === null || value === '' || value === '*' || value === 'x' || value === 'X'
}

/**
 * 把 npm range 的一个比较项展开成若干原始比较符。
 *
 * 这里必须在 includePrerelease 模式下工作：0.3 的兼容性闸门调用
 * semver.satisfies(runtime, range, { includePrerelease: true })。旧实现遇到 `||`
 * 直接放行，`^0.3` 的预发布边界又和 npm 不同，会把宿主拒绝的版本当成可用。
 * 通配、波浪、脱字符和连字符的展开逐条对照 node-semver 7.8 的 replaceTildes /
 * replaceCarets / replaceXRanges / hyphenReplace，保持同一套边界。
 */
function semverExpandToken(token) {
  const match = SEMVER_RANGE_TOKEN.exec(token)
  if (match === null) return null
  const op = match[1] === undefined ? '' : match[1]
  const majorText = match[2]
  const minorText = match[3]
  const patchText = match[4]
  const pre = match[5]
  const major = Number(majorText)
  const minor = Number(minorText)
  const patch = Number(patchText)
  const xMajor = semverIsX(majorText)
  const xMinor = xMajor || semverIsX(minorText)
  const xPatch = xMinor || semverIsX(patchText)
  if (op === '^') {
    if (xMajor) return ''
    if (semverIsX(minorText)) return '>=' + majorText + '.0.0-0 <' + (major + 1) + '.0.0-0'
    if (semverIsX(patchText)) {
      if (majorText === '0') return '>=0.' + minorText + '.0-0 <0.' + (minor + 1) + '.0-0'
      return '>=' + majorText + '.' + minorText + '.0-0 <' + (major + 1) + '.0.0-0'
    }
    const low = pre !== undefined
      ? majorText + '.' + minorText + '.' + patchText + '-' + pre
      : majorText + '.' + minorText + '.' + patchText + (major === 0 ? '-0' : '')
    let high
    if (major !== 0) high = (major + 1) + '.0.0-0'
    else if (minor !== 0) high = '0.' + (minor + 1) + '.0-0'
    else high = '0.0.' + (patch + 1) + '-0'
    return '>=' + low + ' <' + high
  }
  if (op === '~' || op === '~>') {
    if (xMajor) return ''
    if (semverIsX(minorText)) return '>=' + majorText + '.0.0 <' + (major + 1) + '.0.0-0'
    if (semverIsX(patchText)) return '>=' + majorText + '.' + minorText + '.0 <' + majorText + '.' + (minor + 1) + '.0-0'
    const low = pre !== undefined
      ? majorText + '.' + minorText + '.' + patchText + '-' + pre
      : majorText + '.' + minorText + '.' + patchText
    return '>=' + low + ' <' + majorText + '.' + (minor + 1) + '.0-0'
  }
  let gtlt = op
  if (gtlt === '=' && xPatch) gtlt = ''
  if (xMajor) {
    if (gtlt === '>' || gtlt === '<') return '<0.0.0-0'
    return ''
  }
  if (gtlt !== '' && xPatch) {
    let nextMajor = major
    let nextMinor = semverIsX(minorText) ? 0 : minor
    if (gtlt === '>') {
      gtlt = '>='
      if (semverIsX(minorText)) { nextMajor += 1; nextMinor = 0 } else { nextMinor += 1 }
    } else if (gtlt === '<=') {
      gtlt = '<'
      if (semverIsX(minorText)) nextMajor += 1
      else nextMinor += 1
    }
    return gtlt + nextMajor + '.' + nextMinor + '.0-0'
  }
  if (semverIsX(minorText)) return '>=' + majorText + '.0.0-0 <' + (major + 1) + '.0.0-0'
  if (semverIsX(patchText)) return '>=' + majorText + '.' + minorText + '.0-0 <' + majorText + '.' + (minor + 1) + '.0-0'
  const full = pre !== undefined
    ? majorText + '.' + minorText + '.' + patchText + '-' + pre
    : majorText + '.' + minorText + '.' + patchText
  return gtlt === '' ? full : gtlt + full
}

/** 连字符区间 `1.2 - 2.3`：展开成上下界；只处理独立的连字符区间。 */
function semverExpandHyphen(clause) {
  const at = clause.indexOf(' - ')
  if (at < 0) return clause
  const left = SEMVER_PARTIAL.exec(clause.slice(0, at).trim())
  const right = SEMVER_PARTIAL.exec(clause.slice(at + 3).trim())
  if (left === null || right === null) return null
  const fMajor = left[1]
  const fMinor = left[2]
  const fPatch = left[3]
  const fPre = left[4]
  const tMajor = right[1]
  const tMinor = right[2]
  const tPatch = right[3]
  const tPre = right[4]
  let low = ''
  if (!semverIsX(fMajor)) {
    if (semverIsX(fMinor)) low = '>=' + fMajor + '.0.0-0'
    else if (semverIsX(fPatch)) low = '>=' + fMajor + '.' + fMinor + '.0-0'
    else if (fPre !== undefined) low = '>=' + fMajor + '.' + fMinor + '.' + fPatch + '-' + fPre
    else low = '>=' + fMajor + '.' + fMinor + '.' + fPatch + '-0'
  }
  let high = ''
  if (!semverIsX(tMajor)) {
    if (semverIsX(tMinor)) high = '<' + (Number(tMajor) + 1) + '.0.0-0'
    else if (semverIsX(tPatch)) high = '<' + tMajor + '.' + (Number(tMinor) + 1) + '.0-0'
    else if (tPre !== undefined) high = '<=' + tMajor + '.' + tMinor + '.' + tPatch + '-' + tPre
    else high = '<' + tMajor + '.' + tMinor + '.' + (Number(tPatch) + 1) + '-0'
  }
  return (low + ' ' + high).trim()
}

function semverParseRange(range) {
  const text = String(range ?? '').trim()
  const hit = semverRangeCache.get(text)
  if (hit !== undefined) return hit
  const sets = []
  let ok = true
  for (const rawClause of text.split('||')) {
    let clause = rawClause.trim()
    if (clause === '') { sets.push([]); continue }
    clause = clause.replace(SEMVER_BUILD, '')
    const hyphen = semverExpandHyphen(clause)
    if (hyphen === null) { ok = false; break }
    clause = hyphen.replace(/(>=|<=|>|<|=|~>|~|\^)\s+/gu, '$1')
    const set = []
    for (const token of clause.split(/\s+/u).filter(Boolean)) {
      const expanded = semverExpandToken(token)
      if (expanded === null) { ok = false; break }
      for (const piece of expanded.split(/\s+/u).filter(Boolean)) set.push(piece)
    }
    if (!ok) break
    sets.push(set)
  }
  const value = ok ? sets : null
  if (semverRangeCache.size > 300) semverRangeCache.clear()
  semverRangeCache.set(text, value)
  return value
}

function semverComparatorMatches(comparator, version) {
  const match = /^(>=|<=|>|<|=)?(.+)$/u.exec(comparator)
  if (match === null) return false
  const op = match[1] === undefined ? '=' : match[1]
  const wanted = match[2]
  if (parseVersion(wanted) === null) return false
  const cmp = compareVersions(version, wanted)
  if (cmp === null) return false
  if (op === '>=') return cmp >= 0
  if (op === '>') return cmp > 0
  if (op === '<=') return cmp <= 0
  if (op === '<') return cmp < 0
  return cmp === 0
}

function satisfiesRange(range, version) {
  const text = String(range ?? '').trim()
  if (text === '') return true
  // 读不到合法宿主版本时由调用方返回 null（未知），这里维持旧约定不误拦。
  if (parseVersion(version) === null) return true
  const sets = semverParseRange(text)
  // npm semver 对无效 range 返回 false；宿主也是这个结果，不能当成放行。
  if (sets === null) return false
  for (const set of sets) {
    let ok = true
    for (const comparator of set) {
      if (!semverComparatorMatches(comparator, version)) { ok = false; break }
    }
    if (ok) return true
  }
  return false
}

function satisfiesOne(part, version) {
  return satisfiesRange(part, version)
}

/**
 * 一个已发布版本声明的 DSH 要求。
 *
 * 顺序照宿主闸门：有 engines.dsh 就只认它，没有才看 @deepseek-ai/dsh(-*) 的 peer。
 * 反过来读会把宿主随后会拒绝的版本标成可用，正是这条路径要防的事。
 */
const DSH_PEER = '@deepseek-ai/dsh'
const DSH_PEER_PREFIX = '@deepseek-ai/dsh-'

function dshRequirementOf(manifest) {
  if (manifest === null || typeof manifest !== 'object') return null
  const engines = manifest.engines
  // 宿主规则：engines.dsh 存在就只看它（哪怕空串或类型不对）；没有才看 peer。
  if (engines !== null && typeof engines === 'object' && Object.prototype.hasOwnProperty.call(engines, 'dsh')) {
    const value = engines.dsh
    const req = typeof value === 'string'
      ? { range: value.trim(), from: 'engines.dsh' }
      : { range: '', from: 'engines.dsh', invalid: true }
    return { range: req.range, from: req.from, requirements: [req] }
  }
  const peers = manifest.peerDependencies
  if (peers === null || typeof peers !== 'object') return null
  const rank = (key) => (key === DSH_PEER ? 0 : key.startsWith(DSH_PEER_PREFIX) ? 1 : 2)
  const entries = Object.entries(peers)
    .filter(([key]) => rank(key) < 2)
    .sort((a, b) => rank(a[0]) - rank(b[0]))
  if (entries.length === 0) return null
  const requirements = []
  for (const [key, value] of entries) {
    if (typeof value !== 'string') {
      requirements.push({ range: '', from: 'peer ' + key, invalid: true })
    } else if (value === 'workspace:^' || value === 'workspace:~' || value === 'workspace:*') {
      // 宿主只对 peer 认这三个写法：等价于当前运行时版本，必满足。
      requirements.push({ range: value, from: 'peer ' + key, workspace: true })
    } else {
      requirements.push({ range: value.trim(), from: 'peer ' + key })
    }
  }
  // workspace: 三种 peer 写法宿主直接当成当前运行时，必满足；展示时只列真正
  // 有约束的项，免得一行「要求 DSH workspace:*」把真正的范围藏在后面。
  const active = requirements.filter((item) => item.workspace !== true)
  const shown = active.length > 0 ? active : requirements
  return {
    range: shown.map((item) => item.range).join(' && '),
    from: shown[0].from,
    requirements,
  }
}

/**
 * 按宿主 evaluatePluginCompatibility 的规则算一个依赖是否满足：
 * engines.dsh 存在时独占决定；否则所有 @deepseek-ai/dsh(-*) peer 都要满足。
 * 空 range、非法 range 与 node-semver 一样都算不满足；workspace 三个 peer 写法除外。
 * host 读不到时返回 null（未知，不拦）。
 */
function dshRequirementOk(need, host) {
  if (need === null || need === undefined) return true
  if (typeof host !== 'string' || parseVersion(host) === null) return null
  const list = Array.isArray(need.requirements) ? need.requirements : [{ range: need.range }]
  for (const req of list) {
    if (req.workspace === true) continue
    if (req.invalid === true) return false
    const text = typeof req.range === 'string' ? req.range.trim() : ''
    if (text === '' || !satisfiesRange(text, host)) return false
  }
  return true
}

const manifestCache = new Map()

/** 单个已发布版本的 manifest（几 KB），带缓存。 */
async function versionManifestOf(pkgName, version, registry) {
  const key = tagsBaseOf(registry) + '|' + pkgName + '|' + version
  const hit = manifestCache.get(key)
  if (hit !== undefined && Date.now() - hit.at < TAG_TTL_MS) return hit.value
  const url = tagsBaseOf(registry) + '/' + pkgName.replace('/', '%2f') + '/' + encodeURIComponent(version)
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error('registry ' + response.status)
  const value = await response.json()
  manifestCache.set(key, { at: Date.now(), value })
  if (manifestCache.size > 200) {
    const oldest = manifestCache.keys().next()
    if (!oldest.done) manifestCache.delete(oldest.value)
  }
  return value
}

/**
 * 这个版本能不能装在这台宿主上。
 *
 * 返回 null 表示「说不了」：DSH 版本读不到、manifest 查不到、这个包根本没声明
 * 要求——三种情况都不拦，照常装。只有明确不满足时才返回 ok:false。
 */
async function compatOf(pkgName, version, registry) {
  const dsh = dshVersion()
  if (dsh === null) return null
  let manifest
  try {
    manifest = await versionManifestOf(pkgName, version, registry)
  } catch {
    return null
  }
  const need = dshRequirementOf(manifest)
  if (need === null) return null
  return { ok: dshRequirementOk(need, dsh), range: need.range, from: need.from, dsh }
}

/**
 * 镜像落后：官方源已经有更新的版本，你在用的镜像还没同步。
 *
 * 只比 dist-tags 上那一个标签。镜像模式下每个包多一次很小的请求；不选镜像时
 * 直接返回 null，一个请求都不发。
 */
async function mirrorLagOf(pkgName, registry, mirrorTags) {
  if (registry === '' || tagsBaseOf(registry) === OFFICIAL_REGISTRY) return null
  try {
    const upstream = await registryTags(pkgName, OFFICIAL_REGISTRY)
    const tag = distTagFor(pkgName)
    const up = typeof upstream[tag] === 'string' ? upstream[tag] : null
    const mirror = typeof mirrorTags?.[tag] === 'string' ? mirrorTags[tag] : null
    if (up === null || mirror === null) return null
    const cmp = compareVersions(up, mirror)
    return cmp !== null && cmp > 0 ? { tag, upstream: up, mirror } : null
  } catch {
    return null
  }
}

/* ── 版本管理 ───────────────────────────────────────────────────────────
 *
 * 「插件」页多一个标签页，列每个已装插件的全部已发布版本，可以点到某一版。
 *
 * 只读缩略 packument（Accept: application/vnd.npm.install-v1+json）：它保留
 * versions 里每个版本的 engines/deprecated，正好是这里要判断的东西，而把
 * readme、tarball 元数据和 maintainer 全砍掉了。整份 packument 最大单包 26 MB，
 * 缩略版 10 MB，常见插件只有几 KB —— 这个差别决定了能不能一页列一排包的版本。
 */
const MAX_VERSIONS = 80
const versionsCache = new Map()
const VERSIONS_TTL_MS = 5 * 60 * 1000
const ABBREVIATED_ACCEPT = 'application/vnd.npm.install-v1+json'

async function publishedVersions(pkgName, registry, fresh = false) {
  const base = tagsBaseOf(registry)
  const key = base + '|' + pkgName
  const hit = versionsCache.get(key)
  if (fresh !== true && hit !== undefined && Date.now() - hit.at < VERSIONS_TTL_MS) return hit.value
  const url = base + '/' + pkgName.replace('/', '%2f')
  const response = await fetch(url, {
    headers: { accept: ABBREVIATED_ACCEPT },
    // 慢的包（几千个版本那种）在镜像上要几秒；超时就回报失败，不拖住整页。
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('registry ' + response.status)
  const doc = await response.json()
  const packs = doc?.versions !== null && typeof doc?.versions === 'object' ? doc.versions : {}
  const tags = doc?.['dist-tags'] !== null && typeof doc?.['dist-tags'] === 'object' ? doc['dist-tags'] : {}
  const dsh = dshVersion()
  const rows = []
  for (const [version, manifest] of Object.entries(packs)) {
    if (parseVersion(version) === null) continue
    const need = dshRequirementOf(manifest)
    rows.push({
      version,
      // 宿主闸门读的是同一个字段，这里算出来的结论和它一致。
      need: need === null ? '' : need.range,
      ok: need === null || dsh === null ? null : dshRequirementOk(need, dsh),
      deprecated: typeof manifest?.deprecated === 'string' && manifest.deprecated !== '',
    })
  }
  rows.sort((a, b) => (compareVersions(b.version, a.version) ?? 0))
  const tag = distTagFor(pkgName)
  const value = {
    name: pkgName,
    latest: typeof tags.latest === 'string' ? tags.latest : '',
    tag,
    tagVersion: typeof tags[tag] === 'string' ? tags[tag] : '',
    total: rows.length,
    versions: rows.slice(0, MAX_VERSIONS),
  }
  versionsCache.set(key, { at: Date.now(), value })
  if (versionsCache.size > 60) {
    const oldest = versionsCache.keys().next()
    if (!oldest.done) versionsCache.delete(oldest.value)
  }
  return value
}

/* ── GitHub Release 更新源 / 预发布版本扩展 ──────────────────────────────
 *
 * 两类来源共用同一条「筛选 → 跳过原因 → 兼容性预检 → 失败抑制」流水线：
 * - npm registry（默认）：行为与原来完全一致（只看 distTagFor 指向的 tag）。
 *   allowPrerelease=true 且 prereleaseNextTag=true 时，额外检查 `next` tag；
 *   prereleaseAll=true 时再扫描 registry 版本列表里的全部预发布版。
 * - GitHub Release：仅对「显式 githubSources 映射」或「file:*.tgz 本地包」
 *   （githubReleaseCheck=true 且包内 package.json 声明了 GitHub repository）开启。
 *   候选按 tag_name 解析 semver、release 的 prerelease 标记过滤预发布，并按附件名挑出 .tgz。
 *   下载必须拿到 SHA256（asset.digest 或 SHA256SUMS），核对 sha256 后再读包内
 *   package.json 核对 name / version / engines.dsh，最后交给宿主 `dsh plugin add <tgz路径>`
 *   安装。任何一步不过都不动 profile。
 */
const GITHUB_RELEASES_TTL_MS = 5 * 60 * 1000
const GITHUB_API_TIMEOUT_MS = 20000
const GITHUB_DOWNLOAD_TIMEOUT_MS = 300000
const GITHUB_MAX_TARBALL_BYTES = 512 * 1024 * 1024
const GITHUB_MAX_SUMS_BYTES = 2 * 1024 * 1024
const githubReleasesCache = new Map()
const githubManifestCache = new Map()

function normalizeGithubRepo(raw) {
  if (typeof raw !== 'string') return null
  let text = raw.trim()
  if (text === '') return null
  text = text.replace(/^git\+/iu, '').replace(/^github:/iu, '')
  const ssh = /^git@github\.com:([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/iu.exec(text)
  if (ssh) return ssh[1] + '/' + ssh[2]
  text = text.replace(/^(?:https?:\/\/|git:\/\/|ssh:\/\/)github\.com\//iu, '')
  // 允许粘贴仓库子页链接（/tree/...、/releases/...），只取前两段 owner/repo
  const parts = text.split(/[/#?]/u).filter((part) => part !== '')
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/iu, '')
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?$/u.test(owner)) return null
  if (!/^[A-Za-z0-9._-]{1,100}$/u.test(repo) || repo === '.' || repo === '..' || repo.startsWith('.')) return null
  return owner + '/' + repo
}

function normalizeGithubSources(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null
  const cleaned = {}
  let count = 0
  for (const [pkgName, repoRaw] of Object.entries(raw)) {
    if (!NPM_NAME_RE.test(pkgName)) continue
    const repo = normalizeGithubRepo(repoRaw)
    if (repo === null) continue
    cleaned[pkgName] = repo
    count += 1
    if (count >= 200) break
  }
  return cleaned
}

function githubToken() {
  for (const key of ['DSH_AUPDATE_GITHUB_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']) {
    const value = process.env[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function githubHeaders(extra = {}) {
  const token = githubToken()
  return {
    'user-agent': 'dsh-aupdate',
    ...(token !== '' ? { authorization: 'Bearer ' + token } : {}),
    ...extra,
  }
}

async function githubFetchJson(url, accept = 'application/vnd.github+json', timeoutMs = GITHUB_API_TIMEOUT_MS) {
  const response = await fetch(url, {
    headers: githubHeaders({ accept }),
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).replace(/\s+/gu, ' ').slice(0, 120)
    const error = new Error('GitHub HTTP ' + response.status + (detail !== '' ? ': ' + detail : ''))
    error.status = response.status
    throw error
  }
  return response.json()
}

async function githubReleases(repo, fresh = false) {
  const key = repo.toLowerCase()
  const cached = githubReleasesCache.get(key)
  if (!fresh && cached !== undefined && Date.now() - cached.at < GITHUB_RELEASES_TTL_MS) return cached.value
  try {
    const raw = await githubFetchJson('https://api.github.com/repos/' + repo + '/releases?per_page=50')
    const list = Array.isArray(raw) ? raw.filter((item) => item !== null && typeof item === 'object' && item.draft !== true) : []
    githubReleasesCache.set(key, { at: Date.now(), value: list })
    if (githubReleasesCache.size > 80) {
      const oldest = githubReleasesCache.keys().next()
      if (!oldest.done) githubReleasesCache.delete(oldest.value)
    }
    return list
  } catch (error) {
    if (error?.status === 404) {
      // 仓库不存在或从没发过 Release：按「没有 Release」处理，不刷错误日志。
      githubReleasesCache.set(key, { at: Date.now(), value: [] })
      return []
    }
    throw error
  }
}

function githubAssetApiUrl(repo, assetId) {
  return 'https://api.github.com/repos/' + repo + '/releases/assets/' + encodeURIComponent(String(assetId))
}

async function fetchGithubAssetBuffer(repo, asset, maxBytes) {
  if (typeof asset?.size === 'number' && asset.size > maxBytes) throw new Error('asset too large (' + asset.size + ' bytes)')
  const urls = []
  if (asset?.id !== undefined && asset?.id !== null) urls.push({ url: githubAssetApiUrl(repo, asset.id), api: true })
  if (typeof asset?.browser_download_url === 'string' && asset.browser_download_url !== '') urls.push({ url: asset.browser_download_url, api: false })
  let lastError = null
  for (const item of urls) {
    try {
      const response = await fetch(item.url, {
        headers: githubHeaders({ accept: item.api ? 'application/octet-stream' : 'application/octet-stream, */*' }),
        redirect: 'follow',
        signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
      })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const buf = Buffer.from(await response.arrayBuffer())
      if (buf.length > maxBytes) throw new Error('downloaded bytes exceed cap ' + maxBytes)
      return buf
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('asset has no download URL')
}

async function githubAssetExpectedSha256(repo, release, asset) {
  if (typeof asset?.digest === 'string') {
    const match = /^sha256:([0-9a-f]{64})$/iu.exec(asset.digest.trim())
    if (match !== null) return match[1].toLowerCase()
  }
  const assets = Array.isArray(release?.assets) ? release.assets : []
  const wantName = String(asset?.name ?? '').toLowerCase()
  const sumsAssets = assets.filter((item) => {
    if (typeof item?.name !== 'string') return false
    const lower = item.name.toLowerCase()
    return lower === wantName + '.sha256' || lower === wantName + '.sha256.txt' ||
      /^(?:sha256sums(?:\.txt)?|checksums(?:-sha256)?(?:\.txt)?)$/iu.test(lower) ||
      (/sha256/iu.test(lower) && !/\.(?:tgz|tar\.gz|zip)$/iu.test(lower))
  })
  for (const sumsAsset of sumsAssets) {
    try {
      const buf = await fetchGithubAssetBuffer(repo, sumsAsset, GITHUB_MAX_SUMS_BYTES)
      const text = buf.toString('utf8').replace(/^\uFEFF/u, '')
      for (const rawLine of text.split(/\r?\n/u)) {
        const line = rawLine.trim()
        if (line === '') continue
        const match = /^([0-9a-fA-F]{64})[ \t]+\*?(.+)$/u.exec(line)
        if (match === null) continue
        const fileName = match[2].trim().replace(/^\.\//u, '').replace(/^[*]/u, '')
        if (fileName.toLowerCase() === wantName) return match[1].toLowerCase()
      }
    } catch {}
  }
  return null
}

async function streamGithubAssetToFile(repo, asset, partPath, maxBytes) {
  if (typeof asset?.size === 'number' && asset.size > maxBytes) throw new Error('asset too large (' + asset.size + ' bytes)')
  const urls = []
  if (asset?.id !== undefined && asset?.id !== null) urls.push({ url: githubAssetApiUrl(repo, asset.id), api: true })
  if (typeof asset?.browser_download_url === 'string' && asset.browser_download_url !== '') urls.push({ url: asset.browser_download_url, api: false })
  mkdirSync(dirname(partPath), { recursive: true })
  let lastError = null
  for (const item of urls) {
    rmSync(partPath, { force: true })
    try {
      const response = await fetch(item.url, {
        headers: githubHeaders({ accept: item.api ? 'application/octet-stream' : 'application/octet-stream, */*' }),
        redirect: 'follow',
        signal: AbortSignal.timeout(GITHUB_DOWNLOAD_TIMEOUT_MS),
      })
      if (!response.ok || response.body === null) throw new Error('HTTP ' + response.status)
      let total = 0
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          total += chunk.length
          if (total > maxBytes) {
            cb(new Error('downloaded bytes exceed cap ' + maxBytes))
            return
          }
          cb(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(partPath, { flags: 'wx' }))
      return total
    } catch (error) {
      lastError = error
      rmSync(partPath, { force: true })
    }
  }
  throw lastError ?? new Error('asset has no download URL')
}

function fileDepSpecFor(absolutePath) {
  return 'file:' + String(absolutePath).replace(/\\/gu, '/')
}

function githubTarballsRoot() {
  return join(dataHome(), 'aupdate-github-tarballs')
}

/** 清理不再被 profile 依赖引用的旧缓存 tgz；只清缓存目录，绝不碰 _vendor 或 profile 内的文件。 */
function cleanGithubTarballCache(profileDir) {
  try {
    const dir = githubTarballsRoot()
    if (!existsSync(dir)) return
    const referenced = new Set()
    const manifest = readJson(join(profileDir, 'package.json'))
    const deps = manifest?.dependencies ?? {}
    for (const spec of Object.values(deps)) {
      if (typeof spec !== 'string' || !/^file:/iu.test(spec)) continue
      const p = filePathFromSpec(profileDir, spec)
      if (p !== null) referenced.add(resolve(p))
    }
    const now = Date.now()
    for (const entry of readdirSync(dir)) {
      if (!/\.tgz$/iu.test(entry) && !/\.partial$/iu.test(entry)) continue
      const full = join(dir, entry)
      if (referenced.has(resolve(full))) continue
      try {
        const stat = statSync(full)
        const age = now - stat.mtimeMs
        if (/\.partial$/iu.test(entry) && age > 60 * 60 * 1000) rmSync(full, { force: true })
        else if (/\.tgz$/iu.test(entry) && age > 7 * 24 * 60 * 60 * 1000) {
          rmSync(full, { force: true })
          rmSync(full + '.manifest.json', { force: true })
        }
      } catch {}
    }
    // 顺手清掉源 tgz 已不在的孤儿 manifest 缓存文件。
    for (const entry of readdirSync(dir)) {
      if (!/\.tgz\.manifest\.json$/iu.test(entry)) continue
      const full = join(dir, entry)
      if (!existsSync(full.replace(/\.manifest\.json$/iu, ''))) {
        try { rmSync(full, { force: true }) } catch {}
      }
    }
  } catch {}
}

const TAR_MANIFEST_MAX_BYTES = 8 * 1024 * 1024

/**
 * 从 npm 打包的 .tgz 里流式读出 package/package.json。
 * - 非目标文件的数据块直接丢弃（不 concat），否则排在 package.json 前面的大二进制
 *   会让 Buffer.concat 反复拷贝整段缓冲，把一个 40MB 的包拖到七八秒。
 * - 同一份已落盘文件按 (size, mtimeMs) 落一份 .manifest.json 旁车缓存，
 *   校验过的缓存命中时不用再解压一遍整个 tgz。
 */
async function readTarPackageManifest(tgzPath) {
  try {
    const stat = statSync(tgzPath)
    const sidecar = readJson(tgzPath + '.manifest.json')
    if (isPlainObject(sidecar) && sidecar.size === stat.size && sidecar.mtimeMs === stat.mtimeMs && isPlainObject(sidecar.manifest)) {
      return sidecar.manifest
    }
  } catch {}
  const fileStream = createReadStream(tgzPath)
  const gunzip = createGunzip()
  const chunks = []
  let available = 0
  let longName = null
  let paxPath = null
  const it = gunzip[Symbol.asyncIterator]()
  const pump = async () => {
    const { value, done } = await it.next()
    if (done || value === undefined || value === null || value.length === 0) return done === false
    chunks.push(value)
    available += value.length
    return true
  }
  const takeSmall = async (n) => {
    while (available < n) {
      if (!(await pump())) return null
    }
    const out = Buffer.alloc(n)
    let copied = 0
    while (copied < n) {
      const head = chunks[0]
      const need = n - copied
      if (head.length <= need) {
        head.copy(out, copied)
        copied += head.length
        chunks.shift()
      } else {
        head.copy(out, copied, 0, need)
        chunks[0] = head.subarray(need)
        copied += need
      }
    }
    available -= n
    return out
  }
  const skipBytes = async (n) => {
    let left = n
    while (left > 0) {
      while (available === 0) {
        if (!(await pump())) return false
      }
      const head = chunks[0]
      if (head.length <= left) {
        left -= head.length
        chunks.shift()
        available -= head.length
      } else {
        chunks[0] = head.subarray(left)
        available -= left
        left = 0
      }
    }
    return true
  }
  try {
    fileStream.pipe(gunzip)
    for (let entries = 0; entries < 500000; entries += 1) {
      const header = await takeSmall(512)
      if (header === null) return null
      let allZero = true
      for (let i = 0; i < 512; i += 1) {
        if (header[i] !== 0) { allZero = false; break }
      }
      if (allZero) return null
      const size = Number.parseInt(header.subarray(124, 136).toString('ascii').replace(/\0/gu, '').trim() || '0', 8)
      if (!Number.isSafeInteger(size) || size < 0) return null
      const padded = Math.ceil(size / 512) * 512
      const type = header[156]
      let entryName = header.subarray(0, 100).toString('utf8').replace(/\0[\s\S]*$/u, '')
      const prefix = header.subarray(345, 500).toString('utf8').replace(/\0[\s\S]*$/u, '')
      if (prefix !== '') entryName = prefix + '/' + entryName

      if (type === 76 || type === 120 || type === 103) {
        if (size > TAR_MANIFEST_MAX_BYTES) {
          if (!(await skipBytes(padded))) return null
          continue
        }
        const data = await takeSmall(size)
        if (data === null || !(await skipBytes(padded - size))) return null
        if (type === 76) { // 'L': GNU 长文件名
          longName = data.toString('utf8').replace(/\0[\s\S]*$/u, '')
          continue
        }
        if (type === 120) { // 'x': PAX 扩展头
          const text = data.toString('utf8')
          let pos = 0
          while (pos < text.length) {
            const sp = text.indexOf(' ', pos)
            if (sp < 0) break
            const len = Number.parseInt(text.slice(pos, sp), 10)
            if (!Number.isFinite(len) || len <= 0 || pos + len > text.length) break
            const record = text.slice(sp + 1, pos + len)
            if (record.startsWith('path=')) paxPath = record.slice(5).replace(/\n$/u, '')
            pos += len
          }
        }
        continue
      }

      const effective = (paxPath ?? longName ?? entryName).replace(/^(?:\.\/)+/u, '')
      longName = null
      paxPath = null
      if ((type === 0 || type === 48) && effective === 'package/package.json') {
        if (size > TAR_MANIFEST_MAX_BYTES) return null
        const data = await takeSmall(size)
        if (data === null) return null
        let parsed = null
        try { parsed = JSON.parse(data.toString('utf8')) } catch { return null }
        if (!isPlainObject(parsed)) return null
        try {
          const stat = statSync(tgzPath)
          writeFileSync(tgzPath + '.manifest.json', JSON.stringify({ size: stat.size, mtimeMs: stat.mtimeMs, manifest: parsed }), 'utf8')
        } catch {}
        return parsed
      }
      if (!(await skipBytes(padded))) return null
    }
    return null
  } catch {
    return null
  } finally {
    gunzip.destroy()
    fileStream.destroy()
  }
}

async function verifyTarballManifest(tgzPath, pkgName, version, settings) {
  const manifest = await readTarPackageManifest(tgzPath)
  if (!isPlainObject(manifest)) return { ok: false, reason: { code: 'githubManifestInvalid', args: [pkgName] } }
  if (manifest.name !== pkgName) return { ok: false, reason: { code: 'githubNameMismatch', args: [String(manifest.name), pkgName] } }
  if (manifest.version !== version) return { ok: false, reason: { code: 'githubVersionMismatch', args: [String(manifest.version), version] } }
  if (settings?.compatCheck !== false) {
    const need = dshRequirementOf(manifest)
    const dsh = dshVersion()
    if (need !== null && dsh !== null && !dshRequirementOk(need, dsh)) {
      return { ok: false, reason: { code: 'compatBlocked', args: [version, need.range, dsh] } }
    }
  }
  return { ok: true, manifest }
}

function githubAssetFromInfo(gh) {
  return {
    id: gh.assetId,
    name: gh.assetName,
    size: gh.size,
    browser_download_url: gh.browserUrl,
    digest: gh.digest,
  }
}

/** 下载 → SHA256 校验 → tgz 内 package.json 校验 → 返回可用于 `dsh plugin add` 的 file: spec。 */
async function prepareGithubTarball(update, settings, profileDir) {
  const gh = update?.github
  const pkgName = update?.name
  const version = update?.target
  const repo = normalizeGithubRepo(gh?.repo)
  if (repo === null || !NPM_NAME_RE.test(pkgName) || typeof gh?.assetName !== 'string' || gh.assetName === '') {
    return { ok: false, reason: { code: 'githubSourceMismatch', args: [pkgName] } }
  }
  let expectedSha = ''
  const digestMatch = typeof gh.digest === 'string' ? /^sha256:([0-9a-f]{64})$/iu.exec(gh.digest.trim()) : null
  if (digestMatch !== null) expectedSha = digestMatch[1].toLowerCase()
  else {
    let release = null
    try {
      const releases = await githubReleases(repo, false)
      release = releases.find((item) => item?.tag_name === gh.releaseTag) ?? null
    } catch {}
    expectedSha = release !== null ? (await githubAssetExpectedSha256(repo, release, githubAssetFromInfo(gh))) ?? '' : ''
  }
  if (expectedSha === '') return { ok: false, reason: { code: 'githubNoSha', args: [gh.assetName] } }

  const safePkg = pkgName.replace(/^@/u, '').replace(/[\\/]/gu, '-')
  const targetPath = join(githubTarballsRoot(), `${safePkg}-${version}.tgz`)
  const partPath = targetPath + '.partial'
  const asset = githubAssetFromInfo(gh)
  const maxBytes = GITHUB_MAX_TARBALL_BYTES

  const useCached = async () => {
    if (!existsSync(targetPath)) return null
    try {
      const actual = sha256File(targetPath)
      if (actual !== expectedSha) return null
    } catch { return null }
    const check = await verifyTarballManifest(targetPath, pkgName, version, settings)
    if (!check.ok) return { invalidManifest: true, check }
    return { ok: true, path: targetPath, depSpec: fileDepSpecFor(targetPath), cached: true }
  }

  const cached = await useCached()
  if (cached !== null && cached.ok === true) {
    cleanGithubTarballCache(profileDir)
    return cached
  }
  // 缓存里的文件校验不过（例如上游换过同名附件）：删掉重下一份新的。
  if (cached !== null && cached.invalidManifest === true) {
    const precheck = cached.check.reason
    // engines.dsh 不兼容不是缓存损坏，直接报预检拒绝，不重下。
    if (precheck?.code === 'compatBlocked') return { ok: false, reason: precheck }
    rmSync(targetPath, { force: true })
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      rmSync(partPath, { force: true })
      await streamGithubAssetToFile(repo, asset, partPath, maxBytes)
      if (typeof gh.size === 'number' && gh.size > 0 && statSync(partPath).size !== gh.size) {
        throw new Error(`downloaded size mismatch (${statSync(partPath).size} != ${gh.size})`)
      }
      const actual = sha256File(partPath)
      if (actual !== expectedSha) {
        rmSync(partPath, { force: true })
        return { ok: false, reason: { code: 'githubShaMismatch', args: [gh.assetName, expectedSha.slice(0, 12), actual.slice(0, 12)] } }
      }
      rmSync(targetPath, { force: true })
      renameSync(partPath, targetPath)
      const check = await verifyTarballManifest(targetPath, pkgName, version, settings)
      if (!check.ok) return { ok: false, reason: check.reason }
      cleanGithubTarballCache(profileDir)
      return { ok: true, path: targetPath, depSpec: fileDepSpecFor(targetPath), cached: false }
    } catch (error) {
      rmSync(partPath, { force: true })
      if (attempt === 1) {
        return { ok: false, reason: { code: 'githubDownloadFailed', args: [gh.assetName, oneLine(error?.message ?? error, 160)] } }
      }
    }
  }
  return { ok: false, reason: { code: 'githubDownloadFailed', args: [gh.assetName, 'unknown'] } }
}

/** 挑出与目标包名/版本最匹配的 .tgz 附件；多个候选无法明确区分时不瞎猜，返回 null。 */
function pickGithubAsset(release, pkgName, version) {
  const assets = Array.isArray(release?.assets) ? release.assets : []
  const candidates = assets.filter((item) =>
    typeof item?.name === 'string' &&
    /\.(?:tgz|tar\.gz)$/iu.test(item.name) &&
    !/(?:sha256|checksums?)/iu.test(item.name),
  )
  if (candidates.length === 0) return null
  const pkgBase = (pkgName.includes('/') ? pkgName.split('/')[1] : pkgName).toLowerCase()
  const shortBase = pkgBase.replace(/^dsh-/iu, '')
  const versionLower = String(version).toLowerCase()
  const scored = candidates.map((item) => {
    const lower = item.name.toLowerCase()
    const stem = lower.replace(/\.(?:tgz|tar\.gz)$/iu, '')
    let score = 0
    if (stem === pkgBase || stem === pkgBase + '-' + versionLower || stem === pkgBase + '-v' + versionLower) score += 1000
    if (stem.includes(pkgBase)) score += 400
    else if (shortBase.length >= 4 && (stem === shortBase || stem.includes('-' + shortBase))) score += 200
    if (versionLower !== '' && lower.includes(versionLower)) score += 100
    return { item, score }
  })
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
  if (scored[0].score <= 0 && candidates.length > 1) return null
  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].score < 1000) return null
  return scored[0].item
}

/** 本地 file: tgz 包或显式 githubSources 映射的包 → 对应的 GitHub 仓库来源。 */
function githubSourceForPackage(profileDir, pkgName, settings, spec = null) {
  const explicit = normalizeGithubRepo(settings?.githubSources?.[pkgName])
  if (explicit !== null) return { repo: explicit, explicit: true }
  if (settings?.githubReleaseCheck !== true) return null
  const depSpec = typeof spec === 'string' ? spec : profileDependencySpec(profileDir, pkgName)
  if (!isTgzSpec(depSpec)) return null
  try {
    const manifest = readJson(join(profileDir, 'node_modules', ...pkgName.split('/'), 'package.json'))
    if (!isPlainObject(manifest)) return null
    const candidates = [
      typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url,
      typeof manifest.homepage === 'string' ? manifest.homepage : '',
      typeof manifest.bugs?.url === 'string' ? manifest.bugs.url : '',
    ]
    for (const raw of candidates) {
      if (typeof raw !== 'string' || !/github\.com[:/]/iu.test(raw) && !/^git@github\.com:/iu.test(raw)) continue
      const repo = normalizeGithubRepo(raw)
      if (repo !== null) return { repo, explicit: false }
    }
  } catch {}
  return null
}

async function githubManifestAtTag(repo, tag, pkgName) {
  const key = repo.toLowerCase() + '|' + tag + '|' + pkgName
  const hit = githubManifestCache.get(key)
  if (hit !== undefined && Date.now() - hit.at < GITHUB_RELEASES_TTL_MS) return hit.value
  let manifest = null
  try {
    const data = await githubFetchJson(
      'https://api.github.com/repos/' + repo + '/contents/package.json?ref=' + encodeURIComponent(tag),
      'application/vnd.github.raw+json',
    )
    const parsed = typeof data === 'string' ? JSON.parse(data) : data
    if (isPlainObject(parsed)) manifest = parsed
  } catch {}
  githubManifestCache.set(key, { at: Date.now(), value: manifest })
  if (githubManifestCache.size > 200) {
    const oldest = githubManifestCache.keys().next()
    if (!oldest.done) githubManifestCache.delete(oldest.value)
  }
  return manifest
}

async function githubCompatOf(repo, releaseTag, pkgName) {
  const manifest = await githubManifestAtTag(repo, releaseTag, pkgName)
  if (manifest === null || manifest.name !== pkgName) return null
  const need = dshRequirementOf(manifest)
  const dsh = dshVersion()
  if (need === null || dsh === null) return null
  return { ok: dshRequirementOk(need, dsh), range: need.range, from: need.from, dsh }
}

/** 单候选统一过筛：忽略版本 → semver 升级判定 → 兼容性预检 → 失败抑制。 */
async function screenVersionCandidate(pkgName, current, cand, tagForVerdict, settings, compatFn) {
  if (settings.ignoredVersions.includes(pkgName + '@' + cand.version)) {
    return { status: 'skip', target: cand.version, why: { code: 'versionIgnored', args: [cand.version] } }
  }
  const verdict = upgradeVerdict(cand.version, current, tagForVerdict, settings)
  if (!verdict.ok) {
    if (verdict.code === 'latest') return { status: 'latest', target: cand.version }
    return { status: 'skip', target: cand.version, why: verdict.why }
  }
  if (settings.compatCheck) {
    const compat = await compatFn(cand)
    if (compat !== null && !compat.ok) {
      return {
        status: 'skip',
        target: cand.version,
        compat,
        why: { code: 'compatBlocked', args: [cand.version, compat.range, compat.dsh] },
      }
    }
  }
  const until = suppressedUntil(pkgName, cand.version, settings, new Date())
  if (until !== null) {
    return {
      status: 'skip',
      target: cand.version,
      why: { code: 'suppressed', args: [until.toISOString().slice(0, 16).replace('T', ' ')] },
    }
  }
  return { status: 'ok', target: cand.version }
}

async function npmDependencyCandidate(dep, current, settings, fresh, collectors) {
  const tags = await registryTags(dep.name, tagsBaseOf(settings.registry))
  const lag = await mirrorLagOf(dep.name, settings.registry, tags)
  if (lag !== null) {
    collectors.lagged.push({ name: dep.name, installed: current, ...lag })
    writeLog('mirrorLag', [dep.name, lag.upstream, lag.mirror])
  }
  const tag = distTagFor(dep.name)
  const primary = typeof tags[tag] === 'string' ? tags[tag] : null
  if (current === null && primary !== null) return { name: dep.name, current, why: { code: 'noInstalled' } }

  const rawCands = []
  if (primary !== null) rawCands.push({ version: primary, tag, isPre: false })
  if (settings.allowPrerelease && settings.prereleaseNextTag && tag !== 'next' && typeof tags.next === 'string' && tags.next !== '') {
    const nextVer = tags.next
    const pre = parseVersion(nextVer)?.pre.length > 0
    if (nextVer !== primary && (pre || (primary !== null && compareVersions(nextVer, primary) > 0))) {
      rawCands.push({ version: nextVer, tag: 'next', isPre: pre })
    }
  }
  if (settings.allowPrerelease && settings.prereleaseAll) {
    try {
      const listed = await publishedVersions(dep.name, settings.registry, fresh)
      for (const row of listed.versions ?? []) {
        if (typeof row?.version !== 'string') continue
        if (parseVersion(row.version)?.pre.length > 0) rawCands.push({ version: row.version, tag: 'prerelease', isPre: true })
      }
    } catch {
      // 全量列表拉不到（比如部分镜像 packument 太慢）：退回已拿到的 tag 候选，不让整轮失败。
    }
  }
  if (rawCands.length === 0) return { name: dep.name, current, why: { code: 'noTag', args: [tag] } }

  const dedup = new Map()
  for (const cand of rawCands) {
    if (!dedup.has(cand.version)) dedup.set(cand.version, cand)
  }
  const ordered = [...dedup.values()].sort((a, b) => compareVersions(b.version, a.version))
  let firstSkip = null
  let blockedPushed = false
  for (const cand of ordered) {
    const screen = await screenVersionCandidate(dep.name, current, cand, cand.tag, settings, (c) => compatOf(dep.name, c.version, settings.registry))
    if (screen.status === 'ok') {
      return { name: dep.name, current, target: cand.version, tag: cand.tag, fromSpec: dep.spec ?? '' }
    }
    if (screen.status === 'skip') {
      if (screen.compat !== undefined && !blockedPushed) {
        blockedPushed = true
        collectors.blocked.push({ name: dep.name, target: screen.target, need: screen.compat.range, dsh: screen.compat.dsh, from: screen.compat.from })
        writeLog('compatBlocked', [dep.name, screen.target, screen.compat.range, screen.compat.dsh])
      }
      if (firstSkip === null) firstSkip = { target: screen.target, why: screen.why }
    }
  }
  if (firstSkip !== null) return { name: dep.name, current, target: firstSkip.target, why: firstSkip.why }
  return null
}

async function githubDependencyCandidate(dep, current, source, settings, fresh, collectors) {
  const releases = await githubReleases(source.repo, fresh)
  const candidates = []
  let missingAssetVersion = null
  let prereleaseNewer = false
  for (const release of releases) {
    const version = normalizeVersionLabel(release?.tag_name)
    if (version === null) continue
    const parsed = parseVersion(version)
    const isPre = release.prerelease === true || (parsed !== null && parsed.pre.length > 0)
    if (current !== null && compareVersions(version, current) <= 0) continue
    if (isPre && !settings.allowPrerelease) {
      prereleaseNewer = true
      continue
    }
    const asset = pickGithubAsset(release, dep.name, version)
    if (asset === null) {
      if (missingAssetVersion === null || compareVersions(version, missingAssetVersion) > 0) missingAssetVersion = version
      continue
    }
    candidates.push({
      version,
      releaseTag: String(release.tag_name ?? ''),
      release,
      asset,
      tag: isPre ? 'github-pre' : 'github',
      isPre,
    })
  }
  candidates.sort((a, b) => compareVersions(b.version, a.version))
  if (candidates.length === 0) {
    if (current === null) return { name: dep.name, current, why: { code: 'noInstalled' } }
    if (prereleaseNewer) return { name: dep.name, current, why: { code: 'prerelease' } }
    if (missingAssetVersion !== null) {
      return { name: dep.name, current, target: missingAssetVersion, why: { code: 'githubNoAsset', args: [missingAssetVersion] } }
    }
    return null
  }
  let firstSkip = null
  let blockedPushed = false
  for (const cand of candidates) {
    const screen = await screenVersionCandidate(dep.name, current, cand, cand.tag, settings, (c) => githubCompatOf(source.repo, c.releaseTag, dep.name))
    if (screen.status === 'ok') {
      return {
        name: dep.name,
        current,
        target: cand.version,
        tag: 'github',
        source: 'github',
        fromSpec: dep.spec ?? '',
        github: {
          repo: source.repo,
          releaseTag: cand.releaseTag,
          assetId: cand.asset.id,
          assetName: cand.asset.name,
          size: typeof cand.asset.size === 'number' ? cand.asset.size : 0,
          browserUrl: typeof cand.asset.browser_download_url === 'string' ? cand.asset.browser_download_url : '',
          digest: typeof cand.asset.digest === 'string' ? cand.asset.digest : '',
        },
      }
    }
    if (screen.status === 'skip') {
      if (screen.compat !== undefined && !blockedPushed) {
        blockedPushed = true
        collectors.blocked.push({ name: dep.name, target: screen.target, need: screen.compat.range, dsh: screen.compat.dsh, from: screen.compat.from })
        writeLog('compatBlocked', [dep.name, screen.target, screen.compat.range, screen.compat.dsh])
      }
      if (firstSkip === null) firstSkip = { target: screen.target, why: screen.why }
    }
  }
  if (firstSkip !== null) return { name: dep.name, current, target: firstSkip.target, why: firstSkip.why }
  return null
}

async function scanDependencyCandidate(profileDir, dep, settings, fresh, collectors) {
  const current = installedVersion(profileDir, dep.name, dep.spec)
  const ghSource = githubSourceForPackage(profileDir, dep.name, settings, dep.spec)
  try {
    if (dep.kind === 'file') {
      if (ghSource === null) return null
      return await githubDependencyCandidate(dep, current, ghSource, settings, fresh, collectors)
    }
    if (ghSource !== null && ghSource.explicit === true) {
      const [npmRes, ghRes] = await Promise.all([
        npmDependencyCandidate(dep, current, settings, fresh, collectors),
        githubDependencyCandidate(dep, current, ghSource, settings, fresh, collectors).catch((error) => ({
          name: dep.name, current, why: { code: 'lookupFailed', args: [oneLine(error?.message ?? error, 120)] },
        })),
      ])
      const npmIsUpdate = npmRes !== null && npmRes.why === undefined
      const ghIsUpdate = ghRes !== null && ghRes.why === undefined
      if (npmIsUpdate && ghIsUpdate) return compareVersions(npmRes.target, ghRes.target) >= 0 ? npmRes : ghRes
      if (ghIsUpdate) return ghRes
      if (npmIsUpdate) return npmRes
      return npmRes ?? ghRes
    }
    return await npmDependencyCandidate(dep, current, settings, fresh, collectors)
  } catch (error) {
    return { name: dep.name, current, why: { code: 'lookupFailed', args: [oneLine(error?.message ?? error, 120)] } }
  }
}

/** 手动切版本 / 版本列表：找出该包在 GitHub 上对应指定版本的 Release 附件（仅 file: tgz 或显式映射时启用）。 */
async function resolveGithubTargetByVersion(profileDir, pkgName, version, settings, manual = false) {
  const depSpec = profileDependencySpec(profileDir, pkgName)
  if (!isTgzSpec(depSpec) && normalizeGithubRepo(settings?.githubSources?.[pkgName]) === null) return null
  // 手动在版本列表里点「切换」时，用户已经明确指定了这个 GitHub 版本，不受自动检查总开关限制。
  const source = githubSourceForPackage(profileDir, pkgName, manual ? { ...settings, githubReleaseCheck: true } : settings, depSpec)
  if (source === null) return null
  const releases = await githubReleases(source.repo, false)
  for (const release of releases) {
    if (normalizeVersionLabel(release?.tag_name) !== version) continue
    const asset = pickGithubAsset(release, pkgName, version)
    if (asset === null) continue
    return {
      repo: source.repo,
      releaseTag: String(release.tag_name ?? ''),
      assetId: asset.id,
      assetName: asset.name,
      size: typeof asset.size === 'number' ? asset.size : 0,
      browserUrl: typeof asset.browser_download_url === 'string' ? asset.browser_download_url : '',
      digest: typeof asset.digest === 'string' ? asset.digest : '',
    }
  }
  return null
}

/** 本地 tgz 依赖对应的 plugin add 参数（pkg@file:...tgz）；不可用则返回 ''。 */
function localTgzInstallArg(profileDir, spec, pkgName) {
  if (typeof spec !== 'string' || !isTgzSpec(spec)) return ''
  return localSpecUsable(profileDir, spec) ? pkgName + '@' + spec : ''
}

function normalizeVersionLabel(raw) {
  if (typeof raw !== 'string') return null
  const text = raw.trim().replace(/^v/iu, '')
  return parseVersion(text) !== null ? text : null
}

/** 正在切版本时挡住定时轮次，反过来也一样：pnpm 是按 profile 上一把锁的。 */
let switching = null

/**
 * 把某个插件切到指定版本。
 *
 * 和整轮更新走同一条安装路径（installOne → 回读磁盘版本 → 记历史），只是不带
 * 调度、抑制和单轮上限。兼容性预检在这里同样生效：宿主的闸门要等 bundle 卸下
 * 之后才拒绝，切到装不上的版本会留下一个半装的样子。
 */
async function switchVersion(ctxRef, pkgName, version, options = {}) {
  if (switching !== null || running !== null || repairing !== null) return { ok: false, reason: { code: 'runBusy' } }
  const settings = settingsOf(ctxRef.config)
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = basename(profileDir)
  const current = installedVersion(profileDir, pkgName, null)
  if (current === version) return { ok: true, unchanged: true, from: current, to: version, detail: '' }
  const fromSpec = profileDependencySpec(profileDir, pkgName)
  // 之前在这台宿主上试过、换代码失败过的版本：直接拒绝，别让用户再点一次同样的坑。
  const known = badVersionOf(pkgName, version)
  if (known !== null) {
    return {
      ok: false,
      from: current,
      to: version,
      reason: { code: 'knownBadVersion', args: [version, oneLine(known.detail ?? '', 160)] },
    }
  }
  // GitHub Release 源（本地 file: tgz 或显式 githubSources 映射）：下载校验通过后再安装。
  let installSpecOverride = ''
  let ghPrepared = null
  const manualSwitch = options?.manual === true
  if (settings.githubReleaseCheck === true || manualSwitch || normalizeGithubRepo(settings?.githubSources?.[pkgName]) !== null) {
    let ghTarget = null
    try {
      ghTarget = await resolveGithubTargetByVersion(profileDir, pkgName, version, settings, manualSwitch)
    } catch (error) {
      return { ok: false, from: current, to: version, reason: { code: 'githubDownloadFailed', args: [version, oneLine(error?.message ?? error, 160)] } }
    }
    if (ghTarget !== null) {
      ghPrepared = await prepareGithubTarball({ name: pkgName, target: version, github: ghTarget }, settings, profileDir)
      if (!ghPrepared.ok) return { ok: false, from: current, to: version, reason: ghPrepared.reason }
      installSpecOverride = pkgName + '@' + ghPrepared.depSpec
    }
  }
  if (ghPrepared === null) {
    const compat = await compatOf(pkgName, version, settings.registry)
    if (compat !== null && !compat.ok) {
      return { ok: false, from: current, to: version, reason: { code: 'compatBlocked', args: [version, compat.range, compat.dsh] } }
    }
  }
  const runner = cliRunner()
  if (runner === null) return { ok: false, from: current, to: version, reason: { code: 'noCli' } }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, from: current, to: version, reason: lock.reason }
  switching = { name: pkgName, version }
  try {
    writeLog('switching', [pkgName, current ?? '?', version])
    const outcome = await installOne(runner, profileName, profileDir, pkgName, version, settings.registry, settings, installSpecOverride)
    if (!outcome.ok) return { ok: false, from: current, to: version, detail: outcome.detail ?? '' }
    clearFailure(pkgName, version)
    appendHistory({
      at: new Date().toISOString(),
      name: pkgName,
      from: current ?? '',
      to: version,
      tag: installSpecOverride !== '' ? 'github' : '',
      profile: profileName,
      fromSpec: fromSpec || undefined,
      rolledBack: false,
    })
    // 切完就地换代码：和回滚同一条路径（requiredBefore 传空），不重启就能用上。
    let reload = null
    if (settings.hotReload) {
      reload = await hotApply(ctxRef.ctx, [])
      writeLog('reloaded', [reload?.status ?? 'none', reload?.reason ?? ''])
    }
    // 换代码失败 = 这一版在这台宿主上加载不起来（常见于该版本声明的包名和现在的不一致）。
    // 这时候不能报「已切换」：盘上是新版本、内存里是坏的，用户看到的是一个不工作的插件。
    // 自动退回原来的版本，让现场至少和切换前一样。
    // 三种都算「换代码没成功」：
    //  failed  —— 抛错
    //  blocked —— 宿主有 warning（例如某个 entry 没激活），插件处于半加载
    //  restart —— 宿主明说这次改动要重启才生效
    // 只看 failed 会漏掉 blocked：盘上是新版本、内存里是坏的，而界面还报「已切换」。
    // 例外：reloadInactive（其他条目在 pnpm 重排依赖后没恢复）不代表这一个版本加载不起来——
    // 包已装入并落盘，只是要重启宿主让那些条目恢复，不能因此把它退回旧版并拉黑。
    const applyFailed = reload !== null && (reload.status === 'failed' || (reload.status === 'blocked' && reload.reason?.code !== 'reloadInactive'))
    const reloadInactive = reload !== null && reload.status === 'restart' && reload.reason?.code === 'reloadInactive'
    if (reloadInactive) {
      writeLog('hotApplyInactive', [reload.reason.args?.[0] ?? '?', reload.reason.args?.[1] ?? '', oneLine(reload.warnings?.[0] ?? '', 2000)])
    }
    if (applyFailed) {
      writeLog('switchApplyFailed', [pkgName, version, current ?? '?', reload.reason ?? ''])
      if (current !== null && current !== version) {
        const backSpec = localTgzInstallArg(profileDir, fromSpec, pkgName)
        const back = isTgzSpec(fromSpec) && backSpec === ''
          ? { ok: false, detail: renderReason({ code: 'localTgzMissing', args: [pkgName, fromSpec] }, settings.lang) }
          : await restorePackage(runner, profileName, profileDir, pkgName, current, settings.registry, backSpec !== '' ? backSpec : undefined)
        if (back.ok) {
          // 历史里记一条回退，别让「更新记录」显示成成功切换。
          appendHistory({
            at: new Date().toISOString(),
            name: pkgName,
            from: version,
            to: current,
            tag: '',
            profile: profileName,
            rolledBack: true,
          })
          // 退回之后同样要换一次代码——不记结果的话，日志里看不到「现在好了没有」。
          const backReload = await hotApply(ctxRef.ctx, [])
          writeLog('switchReverted', [pkgName, version, current, backReload?.status ?? 'none'])
          // 记住「这一版在这台宿主上加载不起来」，下次在列表里直接标出来、不让点。
          noteBadVersion(pkgName, version, reload.reason ?? '')
        } else {
          writeLog('switchRevertFailed', [pkgName, current, back.detail ?? ''])
        }
        return {
          ok: false,
          reverted: back.ok === true,
          from: current,
          to: version,
          detail: outcome.detail ?? '',
          reason: back.ok === true
            ? { code: 'switchReverted', args: [version, current] }
            : { code: 'switchRevertFailed', args: [version, back.detail ?? ''] },
        }
      }
      return { ok: false, from: current, to: version, detail: outcome.detail ?? '', reason: { code: 'switchApplyFailed', args: [reload.reason ?? ''] } }
    }
    writeLog('switched', [pkgName, current ?? '?', version])
    return { ok: true, from: current, to: version, detail: outcome.detail ?? '', reload: reload?.status ?? 'off' }
  } finally {
    switching = null
    releaseProfileLock(lock)
  }
}
function profileDirOf(ctx) {
  const base = propOf(serviceOf(ctx, 'hmr'), 'baseDir')
  if (typeof base === 'string' && base !== '') return base
  return process.cwd()
}

function readJson(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    return value !== null && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function isTgzSpec(spec) {
  if (typeof spec !== 'string' || !/^file:/iu.test(spec)) return false
  return /\.(?:tgz|tar\.gz)$/iu.test(spec.replace(/^file:/iu, '').trim())
}

/** 把 file:xxx.tgz 解析成绝对路径（兼容 file:C:/...、file:./a.tgz、file:///C:/...）。 */
function filePathFromSpec(profileDir, spec) {
  if (typeof spec !== 'string') return ''
  let text = spec.replace(/^file:/iu, '').trim()
  if (text === '') return ''
  if (/^\/\/+[A-Za-z]:\//u.test(text)) text = text.replace(/^\/+/u, '')
  try { text = decodeURIComponent(text) } catch {}
  return isAbsolute(text) ? text : resolve(profileDir, text)
}

/** profile package.json 里该包当前写的依赖 spec（回滚/救回时按原 spec 装，避免把 file: 覆盖成 npm 版本号）。 */
function profileDependencySpec(profileDir, pkgName) {
  const manifest = readJson(join(profileDir, 'package.json'))
  const spec = manifest?.dependencies?.[pkgName]
  return typeof spec === 'string' ? spec : ''
}

function localSpecUsable(profileDir, spec) {
  if (typeof spec !== 'string' || spec === '') return false
  if (!/^(?:file|link):/iu.test(spec)) return false
  if (isTgzSpec(spec)) return existsSync(filePathFromSpec(profileDir, spec))
  return true
}

/** 要被检查的依赖：registry 依赖 + .tgz 形式的 file: 依赖（GitHub Release 源只处理这类 file:）。 */
function dependencyList(profileDir, exclude) {
  const manifest = readJson(join(profileDir, 'package.json'))
  const deps = manifest?.dependencies
  if (deps === null || typeof deps !== 'object') return []
  const skip = new Set(exclude)
  const rows = []
  for (const [pkgName, spec] of Object.entries(deps)) {
    if (typeof spec !== 'string') continue
    if (/^(link|workspace|portal):/iu.test(spec)) continue
    if (/^file:/iu.test(spec) && !isTgzSpec(spec)) continue
    if (!NPM_NAME_RE.test(pkgName) || skip.has(pkgName)) continue
    rows.push({ name: pkgName, spec, kind: isTgzSpec(spec) ? 'file' : 'registry' })
  }
  return rows
}

/**
 * 一趟扫出所有依赖的本地事实。
 *
 * packageChoices（设置页勾选清单）与 healthOf（体检表）此前各自遍历一遍 deps、
 * 各自读一遍每个包的 manifest，而 /state 把两者放进同一个响应里——同一批文件
 * 读两遍。这里合成一趟：每包只读一次 manifest、算一次兼容性，调用方按需取字段。
 *
 * 顺带修正一处旧判断：healthOf 原先靠 installedVersion 返回空串来识别「目录缺失」，
 * 但那个函数读不到 manifest 时会退回 spec 里的版本号，永远不返回空串——于是目录
 * 真的没了，体检表却显示「正常」。现在直接看 manifest 在不在盘上（present）。
 */
function dependencyFacts(profileDir) {
  const manifest = readJson(join(profileDir, 'package.json'))
  const deps = manifest?.dependencies
  if (deps === null || typeof deps !== 'object') return []
  const host = dshVersion()
  const rows = []
  for (const [name, spec] of Object.entries(deps)) {
    if (typeof spec !== 'string') continue
    if (/^(link|workspace|portal):/iu.test(spec)) continue
    if (/^file:/iu.test(spec) && !isTgzSpec(spec)) continue
    const manifestPath = join(profileDir, 'node_modules', name, 'package.json')
    // 已装版本自己声明的 DSH 要求：读的是本地 node_modules 里的 manifest，
    // 不发任何网络请求。宿主闸门只认它，所以「装不上」的判断要按它来。
    // 这类包很可能根本没被加载，而升级按钮救不了它，只能换版本或升 DSH。
    const local = readJson(manifestPath)
    const installed = installedVersion(profileDir, name, spec)
    const need = dshRequirementOf(local)
    rows.push({
      name,
      version: typeof installed === 'string' ? installed : '',
      need: need === null ? '' : need.range,
      ok: need === null || host === null ? null : dshRequirementOk(need, host),
      present: existsSync(manifestPath),
      bad: badVersionOf(name, installed ?? '') !== null,
      kind: isTgzSpec(spec) ? 'file' : 'registry',
    })
  }
  return rows
}

/**
 * 设置页的勾选清单。
 *
 * dependencyList 会按 exclude 过滤，而那正是勾选框要展示的东西——被排除的包
 * 也必须出现在列表里，否则一旦勾上就再也取消不掉。所以这里不过滤，只给每一项
 * 标注「当前是否被排除」，让页面自己决定勾没勾。
 *
 * facts 由 scanOf 传入（同一趟扫描的结果）；单独调用时自己扫一遍。
 */
function packageChoices(profileDir, settings, facts = null) {
  const skip = new Set(settings.exclude)
  const rows = []
  for (const row of facts ?? dependencyFacts(profileDir)) {
    if (!NPM_NAME_RE.test(row.name)) continue
    rows.push({
      name: row.name,
      version: row.version,
      excluded: skip.has(row.name),
      need: row.need,
      ok: row.ok,
      kind: row.kind === 'file' ? 'file' : 'registry',
    })
  }
  // 不能直接用 localeCompare：它的结果跟着系统区域变，同一个 profile 在不同机器上
  // 排出来的顺序会不一样，页面顺序跳来跳去会让人以为列表变了。
  rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return rows
}

/**
 * 已装版本带缓存。
 *
 * 每个依赖每轮都 readFileSync 一次 package.json，24 个包就是 24 次同步读盘，
 * 而且这些文件在两次检查之间几乎不会变。缓存以 package.json 的 mtime+size 为键：
 * 版本真被装上去了 mtime 必变，缓存自然失效，不会读到旧值。
 */
const versionCache = new Map()

function installedVersion(profileDir, pkgName, spec) {
  const manifestPath = join(profileDir, 'node_modules', pkgName, 'package.json')
  let stamp = null
  try {
    const info = statSync(manifestPath)
    stamp = info.mtimeMs + ':' + info.size
  } catch {}
  const cacheKey = manifestPath
  if (stamp !== null) {
    const hit = versionCache.get(cacheKey)
    if (hit !== undefined && hit.stamp === stamp) return hit.version
  }
  const manifest = readJson(manifestPath)
  const version = manifest?.version
  if (typeof version === 'string' && version !== '') {
    if (stamp !== null) {
      if (versionCache.size > 400) versionCache.clear()
      versionCache.set(cacheKey, { stamp, version })
    }
    return version
  }
  const cleaned = String(spec ?? '').replace(/^[~^<>=]*/u, '').replace(/\s.*$/u, '')
  return parseVersion(cleaned) === null ? null : cleaned
}

/**
 * 只取 dist-tags，不取整份 packument。
 *
 * 原来的地址返回的是完整 packument：24 个包合计 2.88 MB，单个最大的 439 KB，
 * 客户端只是要找 dist-tags 里那十几个字节。registry 有专门的轻量端点，
 * 24 个包合计约 655 B —— 相差三个数量级，这是这一轮最大的浪费。
 */
const tagCache = new Map()
const TAG_TTL_MS = 10 * 60 * 1000

/** 缓存键带上源：同一个包在两个源上的答案可以不一样，不能混用。 */
function tagCacheGet(key) {
  const hit = tagCache.get(key)
  if (hit === undefined) return null
  if (Date.now() - hit.at > TAG_TTL_MS) {
    tagCache.delete(key)
    return null
  }
  return hit.tags
}

function tagCacheSet(key, tags) {
  tagCache.set(key, { at: Date.now(), tags })
  // 缓存不设上限会随着 profile 换包一直长；几百个包就够用，超出就丢最旧的。
  if (tagCache.size > 400) {
    const oldest = tagCache.keys().next()
    if (!oldest.done) tagCache.delete(oldest.value)
  }
}

async function registryTags(pkgName, base = OFFICIAL_REGISTRY) {
  const key = base + '|' + pkgName
  const cached = tagCacheGet(key)
  if (cached !== null) return cached
  const url = base + '/-/package/' + pkgName.replace('/', '%2f') + '/dist-tags'
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    // 镜像慢起来很慢，但一个页面不该被它拖住：8 秒拿不到就回报失败。
    signal: AbortSignal.timeout(base === OFFICIAL_REGISTRY ? 10000 : 8000),
  })
  if (!response.ok) throw new Error('registry ' + response.status)
  const tags = await response.json()
  if (tags === null || typeof tags !== 'object') throw new Error('没有 dist-tags')
  tagCacheSet(key, tags)
  return tags
}
/**
 * dsh plugin 的入口：优先用宿主自己的 Electron 可执行文件加 cli.js，
 * 不必经 cmd.exe 转一层，也就没有引号与元字符的问题。
 */
function cliRunner(exe = process.execPath) {
  const inner = join('app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')
  const beside = dirname(exe)
  // app.asar 是文件而不是目录，进不去也 stat 不到里面；看得见它本身就说明布局对，
  // cli.js 由 Electron 自己进 asar 去读，这正是 dsh.cmd 的做法。
  const roots = [join(beside, 'resources'), join(beside, '..', 'Resources'), beside]
  for (const root of roots) {
    if (!existsSync(join(root, 'app.asar'))) continue
    return { command: exe, prefix: ['--expose-internals', join(root, inner)], env: { ELECTRON_RUN_AS_NODE: '1' } }
  }
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  const base = join(local, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin')
  for (const leaf of ['dsh.cmd', 'dsh']) {
    const file = join(base, leaf)
    if (!existsSync(file)) continue
    // .cmd 必须交给 shell；直接 spawn 时 Node 会替我们补一对引号，路径里有空格就废了。
    if (/[.]cmd$/iu.test(file)) return { command: file, prefix: [], env: {}, shell: true }
    return { command: file, prefix: [], env: {} }
  }
  return null
}

function runOnce(command, args, options) {
  return new Promise((resolvePromise) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      resolvePromise(value)
    }
    let child = null
    try {
      // shell 为真时不能把参数数组交给 shell（Node 只拼接不转义，DEP0190 就是这件事），
      // 自己按 Windows 规矩加引号拼成一条命令行再交给 shell。
      const quote = (value) => (/[\s"]/u.test(value) ? '"' + value.replace(/"/gu, '""') + '"' : value)
      // 整条命令行由我们拼：带空格的路径必须加引号，否则 cmd.exe 会在空格处截断。
      const line = [command, ...args].map(quote).join(' ')
      child = spawn(options.shell === true ? line : command, options.shell === true ? [] : args, {
        cwd: options.cwd,
        env: { ...process.env, ...options.env },
        windowsHide: true,
        shell: options.shell === true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      finish({ ok: false, output: String(error?.message ?? error) })
      return
    }
    const ignoreCancel = options.ignoreCancel === true
    if (!ignoreCancel) activeChildren.add(child)
    let output = ''
    let pendingLine = ''
    const pushLine = (line) => {
      const text = oneLine(line, 160)
      if (text !== '' && typeof options.onLine === 'function') {
        try { options.onLine(text) } catch {}
      }
    }
    const collect = (chunk) => {
      const piece = String(chunk)
      if (output.length < 20000) output += piece
      // 流式进度：只把最后一行（无换行也算）推给 onLine，不攒整段输出；
      // 进度条下方就能滚动看到当前阶段，而不是等命令结束才露面。
      pendingLine += piece
      const lines = pendingLine.split(/\r?\n/u)
      pendingLine = lines.pop() ?? ''
      for (const line of lines) { const t = line.trim(); if (t !== '') pushLine(t) }
      if (pendingLine.trim() !== '') pushLine(pendingLine.trim())
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)
    let cancelled = false
    let killTimer = null
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ ok: false, output: output + ' 超时', timedOut: true })
    }, options.timeoutMs)
    timer.unref?.()
    const onCancelEvent = () => {
      if (cancelled) return
      cancelled = true
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL') } catch {}
      }, 2500)
      killTimer.unref?.()
    }
    // 任务跑在后台时取消信号一到就立刻结束子进程树（Windows 下由 cancelActiveRun 发 taskkill）。
    if (!ignoreCancel) {
      cancelWaiters.add(onCancelEvent)
      if (cancelRequested) onCancelEvent()
    }
    const cleanup = () => {
      clearTimeout(timer)
      if (killTimer !== null) clearTimeout(killTimer)
      activeChildren.delete(child)
      cancelWaiters.delete(onCancelEvent)
    }
    child.on('error', (error) => {
      cleanup()
      finish({ ok: false, output: String(error?.message ?? error), cancelled })
    })
    child.on('close', (code) => {
      cleanup()
      finish({ ok: code === 0 && !cancelled, output, cancelled: cancelled || cancelRequested })
    })
  })
}

/**
 * 装之前先摸一下目标目录能不能读。
 *
 * Windows 上 EPERM 多半是别的进程（DSH 自己、杀软、索引器）还持有那个目录的句柄。
 * 这时候去装，pnpm 会先把旧目录删掉、再 import 失败——包就这么没了。
 * 读不了就别动它：跳过这一轮，下一轮再试，比把包装坏好得多。
 */
function canTouch(profileDir, pkgName) {
  const dir = join(profileDir, 'node_modules', ...pkgName.split('/'))
  try {
    if (!existsSync(dir)) return { ok: true }
    readdirSync(dir)
    return { ok: true }
  } catch (error) {
    return { ok: false, detail: oneLine(error?.message ?? error, 200) }
  }
}

/**
 * 可选：给本轮 pnpm 子进程收紧网络重试/超时（只通过子进程 env 传递，不改 profile 的
 * .npmrc 或 pnpm-workspace.yaml；pnpm 11 认 pnpm_config_* 环境变量）。默认关。
 * 验证过 pnpm.cmd config get fetch-retries/fetch-timeout/network-concurrency 能读到值。
 */
function fastFetchEnv(settings) {
  if (settings?.fastFetch !== true) return {}
  return {
    pnpm_config_fetch_retries: '1',
    pnpm_config_fetch_timeout: '20000',
    pnpm_config_network_concurrency: '4',
    pnpm_config_fetch_concurrency: '4',
  }
}

async function installOne(runner, profileName, profileDir, pkgName, version, registry = '', settings = null, installSpec = '') {
  const probe = canTouch(profileDir, pkgName)
  if (!probe.ok) {
    writeLog('installSkippedBusy', [pkgName, probe.detail])
    return { name: pkgName, version, ok: false, busy: true, detail: oneLine('目录被占用，跳过：' + probe.detail, 400) }
  }
  const addArg = installSpec !== '' ? installSpec : pkgName + '@' + version
  const args = [...runner.prefix, 'plugin', '--profile', profileName, 'add', addArg]
  // 选了安装源就让 pnpm 也走这个源：npm_config_registry 是 pnpm 也认的变量，
  // 只作用于这个子进程，不动 profile 的 .npmrc，也不动 pnpm 自己的配置。
  const env = { ...runner.env, CI: '1', ...(settings?.fastFetch === true ? { pnpm_config_fetch_retries: '1', pnpm_config_fetch_timeout: '20000', pnpm_config_network_concurrency: '4', pnpm_config_fetch_concurrency: '4' } : {}) }
  if (registry !== '') env.npm_config_registry = registry
  // 装前记下磁盘上是什么：pnpm 换版本时是「先删旧目录、再 import 新的」，
  // 一旦 import 被 EPERM 之类打断，旧版就没了、新版也没落盘——包整个消失。
  // 只看「命令成功与否」看不出这种半装状态，所以前后各读一次。
  //
  // 这一句必须排在 runOnce **之前**：装完再读，读到的已经是「旧目录删掉之后」的
  // 状态，before 永远是 null，下面两处 vanished 判定就都不会成立，救回逻辑是死代码。
  versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
  const before = installedVersion(profileDir, pkgName, null)
  // 装前 pin（如 file:...tgz）记下来：救回「被卸掉的旧包」时优先按原 spec 装回，
  // 否则 npm 上没有同名同版本（或本地 fork）时 restorePackage 用 npm 版本号会救不回来。
  const beforeSpec = profileDependencySpec(profileDir, pkgName)
  const restorePrevious = async () => {
    if (isTgzSpec(beforeSpec)) {
      const localArg = localTgzInstallArg(profileDir, beforeSpec, pkgName)
      if (localArg === '') return { ok: false, detail: renderReason({ code: 'localTgzMissing', args: [pkgName, beforeSpec] }, settings?.lang) }
      return restorePackage(runner, profileName, profileDir, pkgName, before, registry, localArg)
    }
    return restorePackage(runner, profileName, profileDir, pkgName, before, registry)
  }
  // 动手前把旧版本目录整份拷一份。旧目录一旦被 pnpm 删掉、新包又没落盘，
  // 手里就还有一份能直接覆盖回去的副本——比重新跑一次安装更快，也不依赖源。
  if (before !== null && before !== version) backupPackage(profileDir, pkgName, before)
  const result = await runOnce(runner.command, args, {
    cwd: profileDir,
    env,
    shell: runner.shell === true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    onLine: (line) => updateProgressLine(line),
  })
  const tail = String(result.output ?? '').trim().split('\n').slice(-4).join(' / ')
  if (result.cancelled === true) {
    // 取消也要看现场：半途被杀后可能已经换上新版、旧版被删。先回读并按需恢复，再报已取消。
    versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
    const afterCancel = installedVersion(profileDir, pkgName, null)
    if (afterCancel === version) return { name: pkgName, version, ok: true, cancelled: true, detail: oneLine('已安装（取消时已落盘）：' + tail, 600) }
    if (afterCancel === null && before !== null) {
      const restored = await restorePrevious()
      writeLog('packageVanished', [pkgName, before, restored.ok === true, restored.detail ?? ''])
      return { name: pkgName, version, ok: false, cancelled: true, vanished: true, restored: restored.ok === true, detail: oneLine('已取消；包被卸掉，' + (restored.ok === true ? '已恢复到 ' + before : '恢复也失败：' + (restored.detail ?? '')), 600) }
    }
    return { name: pkgName, version, ok: false, cancelled: true, detail: oneLine('已取消；磁盘上是 ' + (afterCancel ?? '读不到') + '；' + tail, 600) }
  }
  if (!result.ok) {
    versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
    const after = installedVersion(profileDir, pkgName, null)
    // 装前有、装后没了 = 包被卸掉了。这是比「装失败」严重得多的状态：
    // profile 的 package.json 还写着它，DSH 启动时会报 bundle 解析失败。
    if (before !== null && after === null) {
      const restored = await restorePrevious()
      writeLog('packageVanished', [pkgName, before, restored.ok === true, restored.detail ?? ''])
      return {
        name: pkgName,
        version,
        ok: false,
        vanished: true,
        restored: restored.ok === true,
        detail: oneLine(
          '包被卸掉了（装前 ' + before + '，装后读不到）；' +
          (restored.ok === true ? '已恢复到 ' + before : '恢复也失败：' + (restored.detail ?? '')) +
          '；' + tail,
          600,
        ),
      }
    }
    const buildNeed = (() => { const t = String(result.output ?? ''); if (!/allowBuilds|onlyBuiltDependencies|Ignored build scripts|approve-builds|ignoredBuilds/iu.test(t)) return null; const names = [...new Set([...t.matchAll(/(?:^|[\s:,(])((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@(\d[\w.+-]*)/giu)].map((m) => m[1] + '@' + m[2].replace(/[.,;:]+$/u, '')))].slice(0, 6); return { packages: names } })()
    return { name: pkgName, version, ok: false, policy: policyRejectionOf(result.output), buildApproval: buildNeed, detail: oneLine((buildNeed ? '需要批准构建脚本：' + (buildNeed.packages.join('、') || '见 pnpm 输出') + '；' : '') + tail, 600) }
  }
  // 命令返回 0 不等于装上了：pnpm 可能只是「已是最新」什么也没做。
  // 回读磁盘上的真实版本，才能说这一条到底成没成。
  versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
  const onDisk = installedVersion(profileDir, pkgName, null)
  if (onDisk === version) return { name: pkgName, version, ok: true, detail: oneLine(tail, 600) }
  // 命令说成功、磁盘上却什么都没有：同样算消失，按旧版本救回来。
  if (before !== null && onDisk === null) {
    const restored = await restorePrevious()
    writeLog('packageVanished', [pkgName, before, restored.ok === true, restored.detail ?? ''])
    return {
      name: pkgName,
      version,
      ok: false,
      vanished: true,
      restored: restored.ok === true,
      detail: oneLine(
        '装上去了但磁盘上读不到；' +
        (restored.ok === true ? '已恢复到 ' + before : '恢复也失败：' + (restored.detail ?? '')) +
        '；' + tail,
        600,
      ),
    }
  }
  return {
    name: pkgName,
    version,
    ok: false,
    detail: oneLine('装上去了但磁盘上是 ' + (onDisk ?? '读不到') + '；' + tail, 600),
  }
}

/**
 * 把某个包按指定版本装回来。
 *
 * 只做一件事：再跑一次 add pkg@version，然后回读磁盘确认。调用它的场合都是
 * 「包已经不在盘上了」，所以这里不判断 before 是否等于目标版本，也不写历史——
 * 它是一次修复，不是一次升级。
 */
async function restorePackage(runner, profileName, profileDir, pkgName, version, registry = '', installSpec = '') {
  const args = [...runner.prefix, 'plugin', '--profile', profileName, 'add', installSpec !== '' ? installSpec : pkgName + '@' + version]
  const env = { ...runner.env, CI: '1' }
  if (registry !== '') env.npm_config_registry = registry
  const result = await runOnce(runner.command, args, {
    cwd: profileDir,
    env,
    shell: runner.shell === true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    onLine: (line) => updateProgressLine(line),
    ignoreCancel: true,
  })
  const tail = String(result.output ?? '').trim().split('\n').slice(-4).join(' / ')
  versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
  const onDisk = installedVersion(profileDir, pkgName, null)
  invalidateScanCache()
  if (result.ok && onDisk === version) return { ok: true, detail: oneLine(tail, 400) }
  return { ok: false, detail: oneLine('磁盘上是 ' + (onDisk ?? '读不到') + '；' + tail, 400) }
}

/**
 * 一次 pnpm 调用装多个包。
 *
 * 逐包装时，一轮装 N 个包就是 N 次 pnpm 进程，每次都要把整个 profile 的依赖树
 * 重新解析一遍（实测本机 185 个依赖，单次解析加校验就要一两分钟）。合成一次调用后
 * 解析只做一次——实测一轮三个包从 3m25s 的串行降到一次解析的量级。
 *
 * 只在「每个包都摸得到、且都不是自身」时合并；任何一个条件不满足就退回逐包装。
 * pnpm 对多个包是一条命令、一次事务：要么都装上，要么都不动，不会停在中间态。
 *
 * 返回 null 表示这一批不该合并，调用方按原来的逐包路径走。
 */
async function installBatch(runner, profileName, profileDir, batch, registry = '', settings = null) {
  if (batch.length < 2) return null
  const blocked = batch.find((item) => item.name === name)
  if (blocked !== undefined) return null
  for (const item of batch) {
    if (!canTouch(profileDir, item.name).ok) return null
  }
  // 装前记下每个包磁盘上是什么，并按需备份。这一段必须排在 runOnce 之前：
  // 装完再读，读到的已经是「旧目录删掉之后」的状态，vanished 判定就不会成立。
  const before = new Map()
  for (const item of batch) {
    versionCache.delete(join(profileDir, 'node_modules', item.name, 'package.json'))
    const from = installedVersion(profileDir, item.name, null)
    before.set(item.name, from)
    if (from !== null && from !== item.version) backupPackage(profileDir, item.name, from)
  }
  const args = [...runner.prefix, 'plugin', '--profile', profileName, 'add', ...batch.map((item) => item.name + '@' + item.version)]
  const env = { ...runner.env, CI: '1', ...(settings?.fastFetch === true ? { pnpm_config_fetch_retries: '1', pnpm_config_fetch_timeout: '20000', pnpm_config_network_concurrency: '4', pnpm_config_fetch_concurrency: '4' } : {}) }
  if (registry !== '') env.npm_config_registry = registry
  const result = await runOnce(runner.command, args, {
    cwd: profileDir,
    env,
    shell: runner.shell === true,
    timeoutMs: INSTALL_TIMEOUT_MS,
    onLine: (line) => updateProgressLine(line),
  })
  const tail = String(result.output ?? '').trim().split('\n').slice(-4).join(' / ')
  // 命令失败不等于每个包都失败：回读磁盘，逐个判定。pnpm 失败时可能一个都没动，
  // 也可能已经装上了一部分——只有回读才知道真相。
  const outcomes = []
  for (const item of batch) {
    versionCache.delete(join(profileDir, 'node_modules', item.name, 'package.json'))
    const onDisk = installedVersion(profileDir, item.name, null)
    const from = before.get(item.name) ?? null
    if (onDisk === item.version) {
      outcomes.push({ name: item.name, version: item.version, ok: true, cancelled: result.cancelled === true, detail: oneLine(item.name + '：' + tail, 600) })
      continue
    }
    if (from !== null && onDisk === null) {
      // 包被卸掉了：比装失败严重得多，profile 还写着它，DSH 启动会解析失败。
      const restored = await restorePackage(runner, profileName, profileDir, item.name, from, registry)
      writeLog('packageVanished', [item.name, from, restored.ok === true, restored.detail ?? ''])
      outcomes.push({
        name: item.name,
        version: item.version,
        ok: false,
        vanished: true,
        restored: restored.ok === true,
        detail: oneLine(
          '包被卸掉了（装前 ' + from + '，装后读不到）；' +
          (restored.ok === true ? '已恢复到 ' + from : '恢复也失败：' + (restored.detail ?? '')) +
          '；' + tail,
          600,
        ),
      })
      continue
    }
    // 这一包为什么没装上：如果整批的输出里是「发布太新」，那是策略拒绝，
    // 不是安装故障——交给调用方按「暂缓」处理，别记进抑制表。
    const buildNeed = (() => { const t = String(result.output ?? ''); if (!/allowBuilds|onlyBuiltDependencies|Ignored build scripts|approve-builds|ignoredBuilds/iu.test(t)) return null; const names = [...new Set([...t.matchAll(/(?:^|[\s:,(])((?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*)@(\d[\w.+-]*)/giu)].map((m) => m[1] + '@' + m[2].replace(/[.,;:]+$/u, '')))].slice(0, 6); return { packages: names } })()
    outcomes.push({
      name: item.name,
      version: item.version,
      ok: false,
      cancelled: result.cancelled === true,
      buildApproval: buildNeed,
      policy: policyRejectionOf(result.output),
      // detail 标出是哪一个包：合并安装时整批共用一段 pnpm 输出，
      // 不标归属的话两条失败记录的正文会一模一样，看不出是哪个包的问题。
      detail: oneLine(item.name + '：合并安装后磁盘上是 ' + (onDisk ?? '读不到') + '；' + tail, 600),
    })
  }
  invalidateScanCache()
  return outcomes
}
/**
 * ── 按包备份：更新前把旧版本目录整份拷下来 ─────────────────────────────
 *
 * 现有「动手前留现场」只复制 package.json / pnpm-lock.yaml 等 manifest 文件，
 * 保存的是「配置现场」；这里保存的是「装好的内容现场」。两者不重叠：
 * manifest 快照回答「当时 profile 长什么样」，按包备份回答「当时这个包长什么样」。
 *
 * 本机 profile 的 pnpm-workspace.yaml 里 nodeLinker 是 hoisted，node_modules 下
 * 每个包都是真实目录而不是 .pnpm 下的软链，所以整目录复制就是有效的备份，
 * 恢复时整目录复制回去即可，不必解包 tarball 或重跑 pnpm。
 *
 * 目录只保留每个包最近几份，避免一次更新把磁盘撑满。
 */
const BACKUP_KEEP = 3

// 正常运行时就是 ~/.dsh/aupdate-backups。测试把 AUPDATE_BACKUP_ROOT 指到临时目录，
// 否则假 pnpm 造的 pkg-a/pkg-b/pkg-c 会落进真实备份目录，和真备份混在一起。
function backupRoot() {
  const override = process.env.AUPDATE_BACKUP_ROOT
  if (typeof override === 'string' && override !== '') return override
  return join(aupdateHome(), 'aupdate-backups')
}

/** scoped 包名带 '/'，不能直接当目录名；换成百分号转义，恢复时按同样规则还原。 */
function backupDirName(pkgName) {
  return String(pkgName).replace(/\//gu, '%2F')
}

function backupPathFor(pkgName, version) {
  return join(backupRoot(), backupDirName(pkgName), String(version))
}

/**
 * 更新之前把旧版本目录拷一份。
 *
 * 调用时机在 canTouch 之后、runOnce 之前：那时旧目录还在盘上，pnpm 一旦把旧目录
 * 删掉、新包又没能落盘，我们手里就还有一份能直接恢复的副本——比重新跑一次安装
 * 更快，也不依赖网络和源。备份失败不拦更新：它是保险，不是前置条件。
 */
function backupPackage(profileDir, pkgName, version) {
  if (typeof version !== 'string' || version === '') return null
  try {
    const from = join(profileDir, 'node_modules', pkgName)
    if (!existsSync(from)) return null
    const to = backupPathFor(pkgName, version)
    if (existsSync(to)) return { dir: to, bytes: 0, reused: true }
    mkdirSync(dirname(to), { recursive: true })
    cpSync(from, to, { recursive: true })
    pruneBackups(pkgName)
    return { dir: to, bytes: 0 }
  } catch (error) {
    // 备份失败不该拦住更新：它只是事后可恢复的副本，不是前置条件。
    writeLog('backupFailed', [pkgName, version, oneLine(error?.message ?? error, 160)])
    return null
  }
}

/** 每个包只留最近 BACKUP_KEEP 份；按目录名倒序删，时间序即名字序。 */
function pruneBackups(pkgName) {
  try {
    const root = backupRoot()
    const pkgDir = join(root, backupDirName(pkgName))
    const versions = readdirSync(pkgDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .reverse()
    for (const stale of versions.slice(BACKUP_KEEP)) {
      rmSync(join(pkgDir, stale), { recursive: true, force: true })
    }
  } catch {}
}

/** 列出所有包的所有备份，界面按包分组展示。 */
function listBackups() {
  const rows = []
  try {
    const root = backupRoot()
    for (const pkgDir of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const name = String(pkgDir.name).replace(/%2F/gu, '/')
      for (const verDir of readdirSync(join(root, pkgDir.name), { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
        const dir = join(root, pkgDir.name, verDir.name)
        rows.push({ name, version: verDir.name, dir, mtime: statSync(dir).mtimeMs })
      }
    }
  } catch {}
  rows.sort((a, b) => (b.mtime - a.mtime))
  return rows.slice(0, 60)
}

/**
 * 从备份里把某个版本的目录原样搬回 node_modules。
 *
 * 与 rollbackOne 的区别：那条走的是「再装一次」，会重新走 pnpm 与网络；
 * 这条直接覆盖目录，更快也不依赖源。两者都要求锁，都只针对本插件自己
 * 动过的包，避免把用户手动装的东西也当成可恢复项。
 */
async function restoreBackup(ctxRef, pkgName, version) {
  const from = backupPathFor(pkgName, version)
  if (!existsSync(from)) return { ok: false, reason: { code: 'backupMissing', args: [pkgName, version] } }
  const settings = settingsOf(ctxRef.config)
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = basename(profileDir)
  const runner = cliRunner()
  if (runner === null) return { ok: false, reason: { code: 'noCli' } }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, reason: lock.reason }
  let moved
  try {
    const target = join(profileDir, 'node_modules', pkgName)
    versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
    // 覆盖是原子的：先删目标目录，再整目录拷回去。中途失败就只剩「目标没了」，
    // 而不是半份坏目录——这时上面的备份目录还在，可以再来一次。
    rmSync(target, { recursive: true, force: true })
    cpSync(from, target, { recursive: true })
    moved = pkgName
  } catch (error) {
    writeLog('restoreFailed', [pkgName, version, oneLine(error?.message ?? error, 200)])
    return { ok: false, reason: { code: 'restoreFailed', args: [pkgName, version, oneLine(error?.message ?? error, 160)] } }
  } finally {
    releaseProfileLock(lock)
  }
  const onDisk = installedVersion(profileDir, pkgName, null)
  invalidateScanCache()
  if (onDisk !== version) {
    writeLog('restoreMismatch', [pkgName, version, onDisk ?? 'unreadable'])
    return { ok: false, reason: { code: 'restoreMismatch', args: [pkgName, version, String(onDisk ?? '读不到')] } }
  }
  clearFailure(pkgName, version)
  clearBadVersion(pkgName, version)
  appendHistory({
    at: new Date().toISOString(),
    name: pkgName,
    from: 'backup',
    to: version,
    tag: 'restore',
    profile: profileName,
    rolledBack: false,
  })
  let reload = { status: 'skipped', reason: { code: 'reloadOff' } }
  if (settings.hotReload) reload = await hotApply(ctxRef.ctx, [])
  writeLog('restored', [pkgName, version, reload?.status ?? 'none'])
  return { ok: true, name: moved, to: version, reload: reload?.status ?? 'off' }
}

/**
 * ── 整包版本快照：一键备份 / 一键恢复所有已装插件的版本 ─────────────────
 *
 * 和上面「按包备份」分工不同，两个都要有：
 *   - 按包备份存的是**目录内容**，用来救单个包（离线、不依赖源）；
 *   - 版本快照存的是**版本清单**，用来把整套版本组合搬回去。
 * 换机器、批量试新版本、或者被一次批量升级搞乱了，靠的是后者：
 * 它不复制几百 MB 的 node_modules，只记「哪个包装的哪一版」。
 *
 * 恢复走 pnpm 安装而不是拷目录：目标版本不一定在本机备份里，
 * 而 pnpm 能拿到任何还留在源上的版本。已经与目标一致的包完全不动。
 */
const VERSION_SNAPSHOT_KEEP = 10

// 正常运行时是 ~/.dsh/aupdate-version-snapshots。测试把 AUPDATE_VERSION_SNAPSHOT_ROOT
// 指到临时目录，避免把测试快照写进真实目录。
function versionSnapshotRoot() {
  const override = process.env.AUPDATE_VERSION_SNAPSHOT_ROOT
  if (typeof override === 'string' && override !== '') return override
  return join(aupdateHome(), 'aupdate-version-snapshots')
}

function versionSnapshotFile(id) {
  const text = String(id ?? '')
  // id 直接来自界面/URL，必须挡住路径穿越与脏值：只允许时间戳那种字符，
  // 且必须以数字开头（时间戳的年份）——这样 '..'、'.' 这类值一律进不来。
  if (!/^[0-9][0-9A-Za-z._-]{0,79}$/u.test(text)) return null
  return join(versionSnapshotRoot(), text + '.json')
}

/** 列出所有版本快照，新的在前。 */
let snapshotListCache = { stamp: '', value: [] }

function listVersionSnapshots() {
  const rows = []
  let stamp = ''
  try {
    const root = versionSnapshotRoot()
    // 每张快照都可能带几百 KB 的数据文件（base64），而 /state 每 15 秒被拉一次。
    // 目录里文件的名字、mtime、大小都没变就直接用上次的结果，别反复读整份 JSON。
    const entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    const parts = []
    for (const entry of entries) {
      try {
        const info = statSync(join(root, entry.name))
        parts.push(entry.name + ':' + info.mtimeMs + ':' + info.size)
      } catch {}
    }
    parts.sort()
    stamp = root + '|' + parts.join('|')
    if (stamp !== '' && snapshotListCache.stamp === stamp) return snapshotListCache.value
    for (const entry of entries) {
      const raw = readJson(join(root, entry.name))
      if (raw === null || !Array.isArray(raw.packages)) continue
      rows.push({
        id: entry.name.replace(/\.json$/u, ''),
        at: typeof raw.at === 'string' ? raw.at : '',
        count: raw.packages.length,
        // 配置条数与数据文件数是 0.9.21 起才有的字段；老快照读出来就是 0，
        // 界面据此显示「只有版本清单」，不会误导成「备份了配置」。
        configBytes: typeof raw.cordisPatch === 'string' ? Buffer.byteLength(raw.cordisPatch) : 0,
        bytes: (() => { try { return statSync(join(root, entry.name)).size } catch { return 0 } })(),
        data: Array.isArray(raw.data) ? raw.data.length : 0,
        dsh: typeof raw.dsh === 'string' ? raw.dsh : '',
        note: typeof raw.note === 'string' ? raw.note : '',
      })
    }
  } catch {}
  // 文件名就是时间戳，倒序即时间倒序；不靠 mtime，复制过来的文件也不会排错。
  rows.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
  if (stamp !== '') snapshotListCache = { stamp, value: rows }
  return rows
}

// 张数之外再压一道总量：配置整份存以后单张可能到几十 KB，数据文件多的能到几 MB。
// 10 张 × 几 MB 会悄悄吃掉几十 MB，所以超过 120MB 就从最旧的开始删。
const VERSION_SNAPSHOT_TOTAL_BYTES = 120 * 1024 * 1024

function pruneVersionSnapshots() {
  try {
    const root = versionSnapshotRoot()
    const rows = listVersionSnapshots()
    const drop = new Set(rows.slice(VERSION_SNAPSHOT_KEEP).map((row) => row.id))
    let total = 0
    for (const row of rows) {
      if (drop.has(row.id)) continue
      total += row.bytes ?? 0
      if (total > VERSION_SNAPSHOT_TOTAL_BYTES) drop.add(row.id)
    }
    for (const id of drop) rmSync(join(root, id + '.json'), { force: true })
  } catch {}
}

/**
 * 快照要记的包：profile 声明的所有已装依赖，包括 link:/file:/workspace:/portal: 这类本地插件。
 *
 * dependencyFacts 会把它们过滤掉——那是判断「能不能从 registry 更新」用的，对快照不适用：
 * 本地插件同样装着、同样有版本、同样有数据，漏掉它们会让整机快照缺一块。
 * 本地插件没有 registry 版本可装，所以条目里带上 spec，恢复时按它跳过并单独告诉用户。
 */
function snapshotPackageRows(profileDir) {
  const manifest = readJson(join(profileDir, 'package.json'))
  const deps = manifest?.dependencies
  if (deps === null || typeof deps !== 'object') return []
  const rows = []
  for (const [pkgName, spec] of Object.entries(deps)) {
    if (typeof spec !== 'string') continue
    if (!NPM_NAME_RE.test(pkgName)) continue
    const manifestPath = join(profileDir, 'node_modules', pkgName, 'package.json')
    if (!existsSync(manifestPath)) continue
    const local = readJson(manifestPath)
    const version = typeof local?.version === 'string' ? local.version.trim() : ''
    if (parseVersion(version) === null) continue
    const isLocal = /^(link|file|workspace|portal):/iu.test(spec)
    rows.push(isLocal ? { name: pkgName, version, spec } : { name: pkgName, version })
  }
  return rows
}

// 数据目录名和包名对不上的常见插件：只用于把文件归属到某个包（显示用）。
// 认不出归属的文件不收：它们可能是宿主凭据、未安装插件的旧数据或别的集成配置。
const DATA_ALIASES = {
  'dsh-mneme': ['memory'],
  'dsh-providers-hub': ['jet-hub'],
  'dsh-connect-workbuddy': ['workbuddy-vault'],
  'dsh-cost-meter': ['cost-meter', 'dsh-usage'],
  'dsh-bloom-theme': ['skins', 'skin-center'],
  'dshmarket': ['dsh-market'],
  'dsh-skill-market': ['skill-market'],
  'dsh-plugin-aitoearn': ['eac-plugin-suite'],
  'dsh-bridge-browser': ['dsh-browser'],
  'dsh-our-free-model': ['our-free-model'],
}

// 不扫的顶层目录：宿主运行时、会话、缓存、体积巨大的目录，与「插件数据」无关。
const DATA_SKIP_TOP = new Set([
  'profiles', 'plugins', 'bot', 'sessions', 'attachments', 'cache', 'logs',
  'browser-sessions', 'browser-extension', 'doubao-browser-profile', 'dsh-browser',
  'cloudflare-run', 'cloudflared', 'dsh-runtimes', 'extension-dev', 'web-login',
  'win-bash', 'zeronews-run', 'surfcore', 'tailcat', 'remote-web-ui-registry', 'skills',
])
// 任何层级都不进的目录：会话、依赖、临时目录；名字里带 cache 的（cache、
// cache-warmup、session_projcache、overview-cache.v3…）一律当缓存跳过。
const DATA_SKIP_ANY = new Set(['node_modules', '.git', 'tmp', 'logs', 'sessions'])
const isSkippedDir = (lower) => DATA_SKIP_ANY.has(lower) || lower.includes('cache')
// 凭据/密钥类文件名：整机快照可以被导出、拷贝，不能把令牌、密码、设备凭据打包进去。
const DATA_SECRET_NAME = /credential|secret|password|passwd|cookie|relay/iu
// 目录最多下钻几层：storages/@scope/pkg/data/file.json 是 4 层目录 + 文件。
const DATA_MAX_DEPTH = 5

/** 按路径里的目录段猜一个文件属于哪个包；认不出返回空串。 */
function dataOwnerOf(relPath, keysByPkg) {
  const segments = String(relPath).toLowerCase().split('/')
  for (const segment of segments) {
    for (const [pkg, keys] of keysByPkg) {
      if (keys.some((key) => segment === key || segment.startsWith(key + '.') || segment.startsWith(key + '-') || segment.startsWith(key + '_'))) return pkg
    }
  }
  return ''
}

/**
 * 收集 ~/.dsh 下所有插件数据文件。
 *
 * 以前只按「顶层条目名 == 包名归一后的短名」找，实测漏得多：
 *  - 目录名与包名对不上：dsh-mneme → memory/、dsh-providers-hub → jet-hub/、
 *    dsh-connect-workbuddy → workbuddy-vault/、dsh-email → data/dsh-email/；
 *  - 藏在别的目录下：dsh-cost-meter → storages/cost-meter/、
 *    @montersy123/dsh-skill-market → storages/@montersy123/dsh-skill-market/data/。
 * 所以改成：在 ~/.dsh 里做有界递归（跳过会话、缓存、运行时等大目录，以及
 * 点文件与凭据类文件），把能按名字或别名归属到已装插件的配置/状态类小文件
 * 收进来。认不出归属的不收：实测那里面是宿主自己的凭据（.credentials.yaml、
 * relay*.json）、未安装插件留下的旧数据（our-free-model/ 等）与别的集成配置
 * （integrations/），不是「已装插件的数据」，不该被打包进快照。
 */
function collectDataFiles(rootDir, packages) {
  const files = []
  const counts = new Map()
  const totals = new Map()
  let total = 0
  const keysByPkg = []
  for (const item of packages) {
    const short = String(item.name).split('/').pop().toLowerCase()
    const keys = new Set(dataNameKeys(item.name))
    for (const alias of DATA_ALIASES[short] ?? []) keys.add(alias)
    keysByPkg.push([item.name, [...keys]])
  }
  const walk = (dir, relDir, depth) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const name = String(entry.name)
      const lower = name.toLowerCase()
      if (SELF_ENTRIES.has(name) || lower.startsWith('dsh-aupdate-snapshot-')) continue
      // 点文件/点目录（.credentials.yaml、.codearts-*、.workbuddy-*、.git…）是宿主凭据与内部状态，不收。
      if (name.startsWith('.')) continue
      // 凭据/密钥类文件（relay*.json、*credential*、*secret*…）不收：快照可以被导出、拷贝。
      if (DATA_SECRET_NAME.test(name)) continue
      const rel = relDir === '' ? name : relDir + '/' + name
      if (entry.isDirectory()) {
        if (depth >= DATA_MAX_DEPTH) continue
        if (depth === 0 && DATA_SKIP_TOP.has(lower)) continue
        if (isSkippedDir(lower)) continue
        // cost-meter 的逐次调用明细目录：动辄上千个文件，不是配置。
        if (lower.startsWith('ledger.json.')) continue
        walk(join(dir, name), rel, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (lower.endsWith('.tmp') || lower.endsWith('.bak')) continue
      // 缓存文件（registry-cache.json 之类）也不是插件数据。
      if (lower.includes('cache')) continue
      const dot = name.lastIndexOf('.')
      if (dot < 0) continue
      if (!DATA_EXTS.has(lower.slice(dot))) continue
      // 只收能归属到已装插件的数据：~/.dsh 里还有宿主自己的凭据、未安装插件
      // 留下的旧数据、别的集成配置……它们不属于「已装插件的数据」。
      const pkg = dataOwnerOf(rel, keysByPkg)
      if (pkg === '') continue
      const full = join(dir, name)
      let info
      try {
        info = statSync(full)
      } catch {
        continue
      }
      if (info.size > DATA_MAX_FILE) continue
      const used = totals.get(pkg) ?? 0
      if (used + info.size > DATA_MAX_PLUGIN) continue
      if (total + info.size > DATA_MAX_SNAPSHOT) return
      let data = ''
      try {
        data = readFileSync(full).toString('base64')
      } catch {
        continue
      }
      files.push({ pkg, path: rel, bytes: info.size, data })
      total += info.size
      totals.set(pkg, used + info.size)
      counts.set(pkg, (counts.get(pkg) ?? 0) + 1)
    }
  }
  walk(rootDir, '', 0)
  return { files, counts }
}

/**
 * 拍一张版本快照。
 *
 * 记下 profile 里所有已装插件（含 link:/file: 本地插件），以及 ~/.dsh 下能收到的
 * 插件数据文件、profile 的整份 cordis.patch.yml。
 */
function createVersionSnapshot(ctxRef, note = '') {
  const profileDir = profileDirOf(ctxRef.ctx)
  // 数据文件在 ~/.dsh 里找，不能跟着 backupRoot 走（见 dataHome 的说明）。
  const rootDir = dataHome()
  // 配置整份存：见上面 cordisPatchPath 的说明（按条目匹配覆盖率太低）。
  let patchText = ''
  try {
    patchText = readFileSync(cordisPatchPath(profileDir), 'utf8')
  } catch {}
  const packages = snapshotPackageRows(profileDir)
  if (packages.length === 0) return { ok: false, reason: { code: 'snapshotEmpty' } }
  const collected = collectDataFiles(rootDir, packages)
  for (const item of packages) {
    const count = collected.counts.get(item.name) ?? 0
    if (count > 0) item.dataCount = count
  }
  const dataFiles = collected.files
  const id = new Date().toISOString().replace(/[:.]/gu, '-')
  const file = versionSnapshotFile(id)
  if (file === null) return { ok: false, reason: { code: 'snapshotFailed' } }
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({
      at: new Date().toISOString(),
      dsh: dshVersion() ?? '',
      note: String(note ?? '').slice(0, 120),
      packages,
      // 整份 patch 原文；没有这个文件就是空串（换机器时很常见）。
      cordisPatch: patchText,
      data: dataFiles,
    }, null, 2) + '\n', 'utf8')
  } catch (error) {
    writeLog('snapshotSaveFailed', [oneLine(error?.message ?? error, 160)])
    return { ok: false, reason: { code: 'snapshotFailed' } }
  }
  pruneVersionSnapshots()
  const configBytes = Buffer.byteLength(patchText)
  writeLog('versionSnapshot', [id, packages.length, configBytes, dataFiles.length])
  return { ok: true, id, count: packages.length, configBytes, data: dataFiles.length }
}

/**
 * ── 插件配置与数据：从 cordis.patch.yml 与 ~/.dsh 里取 ──────────────────
 *
 * 插件配置只有一处真源：profile 根目录的 cordis.patch.yml。
 *
 * 一开始想按条目 id 切分、只备份「这个插件自己的那一条」，实测行不通：
 * 24 个依赖里只有 5 个能按包名对上 patch 条目——很多插件的条目 id 与包名
 * 不同（dsh-windows-mcp 对应 windows-mcp-bridge），还有些插件根本没有 patch
 * 条目（配置存在 ~/.dsh/<plugin>.settings.json 里）。
 *
 * 整个文件才几十 KB，所以改成**整份原文存取**：完整、简单、没有匹配误差。
 * 恢复时整份写回——这也符合「恢复到这张快照那一刻」的语义。
 */
function cordisPatchPath(profileDir) {
  return join(profileDir, 'cordis.patch.yml')
}

// 数据文件：只收小体积的文本/配置类文件。二进制大文件（数据库、缓存）不收，
// 否则一张快照能到几百 MB，备份本身就变成负担。
const DATA_EXTS = new Set(['.json', '.jsonl', '.yaml', '.yml', '.ini', '.conf', '.cfg', '.txt', '.md'])
// 放宽到 4MB/文件、8MB/包、32MB/快照：真实数据里有 2.2MB 的 cost-meter 账本、
// 近 1MB 的 mneme 记忆 md；仍然挡掉 memory.db（150MB）这类大二进制。
const DATA_MAX_FILE = 4 * 1024 * 1024
const DATA_MAX_PLUGIN = 8 * 1024 * 1024
const DATA_MAX_SNAPSHOT = 32 * 1024 * 1024

/** 包名归一成几个可匹配的短名：dsh-open-market → open-market / openmarket / market。 */
function dataNameKeys(pkgName) {
  const short = String(pkgName).split('/').pop().toLowerCase()
  const keys = new Set([short])
  const stripped = short.replace(/^dsh[-_]?/u, '')
  if (stripped !== '') keys.add(stripped)
  const trimmed = stripped.replace(/[-_](plugin|dsh)$/u, '')
  if (trimmed !== '') keys.add(trimmed)
  return [...keys].filter((key) => key.length >= 3)
}

/**
 * 找一个插件可能的数据文件。
 *
 * 没有统一规范：dsh-windows-mcp 的数据叫 dsh-windows-mcp.settings.json，
 * @linxin666/dsh-pet 的却叫 pet.json。所以按包名归一出的短名去匹配顶层条目名，
 * 并且只收小体积的配置类文件、跳过日志——宁可少收，不能把无关文件装进快照。
 */
// dsh-aupdate 自己的落盘（备份、快照、导出、历史、日志）：它们不是「插件数据」，
// 收进快照会让快照里再套一份旧快照，越拍越大。
const SELF_ENTRIES = new Set([
  'aupdate-backups', 'aupdate-exports', 'aupdate-snapshots', 'aupdate-version-snapshots', 'aupdate-repairs',
  'aupdate-settings.json', 'aupdate-history.json', 'aupdate-lastrun.json', 'aupdate-failures.json', 'aupdate.log',
])

function dataFilesOf(rootDir, pkgName) {
  if (pkgName === 'dsh-aupdate') return { files: [], skipped: 0 }
  const keys = dataNameKeys(pkgName)
  if (keys.length === 0) return { files: [], skipped: 0 }
  const files = []
  let skipped = 0
  let total = 0
  let entries = []
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return { files, skipped }
  }
  for (const entry of entries) {
    const name = String(entry.name).toLowerCase()
    if (/[.]log$/u.test(name)) continue
    // 本插件自己的存储目录永远不当数据收（即使别的包名恰好也匹配上）。
    if (SELF_ENTRIES.has(entry.name) || entry.name.startsWith('dsh-aupdate-snapshot-')) continue
    if (!keys.some((key) => name === key || name.startsWith(key + '.') || name.startsWith(key + '-') || name.startsWith(key + '_'))) continue
    const full = join(rootDir, entry.name)
    if (entry.isDirectory()) {
      // 目录只下钻一层，且只收配置类文件：深度再大就是在翻人家的缓存了。
      let children = []
      try {
        children = readdirSync(full, { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of children) {
        if (!child.isFile()) continue
        const ext = child.name.slice(child.name.lastIndexOf('.')).toLowerCase()
        if (!DATA_EXTS.has(ext)) continue
        const file = join(full, child.name)
        try {
          const info = statSync(file)
          if (info.size > DATA_MAX_FILE || total + info.size > DATA_MAX_PLUGIN) { skipped += 1; continue }
          files.push({ path: entry.name + '/' + child.name, data: readFileSync(file).toString('base64'), bytes: info.size })
          total += info.size
        } catch { skipped += 1 }
      }
      continue
    }
    if (!entry.isFile()) continue
    const ext = entry.name.slice(entry.name.lastIndexOf('.')).toLowerCase()
    if (!DATA_EXTS.has(ext)) continue
    try {
      const info = statSync(full)
      if (info.size > DATA_MAX_FILE || total + info.size > DATA_MAX_PLUGIN) { skipped += 1; continue }
      files.push({ path: entry.name, data: readFileSync(full).toString('base64'), bytes: info.size })
      total += info.size
    } catch { skipped += 1 }
  }
  return { files, skipped }
}

/**
 * 导入一份从别处导出的快照。
 *
 * 只做校验与落盘，不执行恢复——「导入」不该顺手改动当前环境，
 * 到底要不要装回去，由用户在列表里再点一次。
 *
 * 校验分三层：结构（packages 是非空数组）、内容（包名合法、版本可解析）、
 * 路径（数据文件必须是 ~/.dsh 内的相对路径）。任何一层不过就整份拒绝，
 * 不做「部分导入」——半份快照比没有更危险。
 */
function importVersionSnapshot(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: { code: 'importBadShape' } }
  const list = Array.isArray(raw.packages) ? raw.packages : []
  if (list.length === 0) return { ok: false, reason: { code: 'importEmpty' } }
  const packages = []
  for (const item of list) {
    const name = typeof item?.name === 'string' ? item.name.trim() : ''
    const version = typeof item?.version === 'string' ? item.version.trim() : ''
    if (name === '' || !NPM_NAME_RE.test(name)) continue
    if (parseVersion(version) === null) continue
    packages.push({ name, version })
  }
  if (packages.length === 0) return { ok: false, reason: { code: 'importEmpty' } }
  const patchText = typeof raw.cordisPatch === 'string' ? raw.cordisPatch : ''
  if (Buffer.byteLength(patchText) > 4 * 1024 * 1024) return { ok: false, reason: { code: 'importTooLarge' } }
  const incoming = Array.isArray(raw.data) ? raw.data : []
  const data = []
  let total = 0
  for (const file of incoming.slice(0, 4000)) {
    const rel = typeof file?.path === 'string' ? file.path : ''
    const payload = typeof file?.data === 'string' ? file.data : ''
    if (rel === '' || payload === '') continue
    // 只允许 ~/.dsh 内的相对路径：绝对路径、盘符、.. 一律拒绝。
    if (rel.startsWith('/') || rel.includes('..') || /^[A-Za-z]:/u.test(rel) || rel.includes('\\')) continue
    const bytes = Buffer.byteLength(payload, 'base64')
    if (bytes > DATA_MAX_FILE) continue
    if (total + bytes > DATA_MAX_SNAPSHOT) break
    data.push({ pkg: typeof file?.pkg === 'string' ? file.pkg : '', path: rel, bytes, data: payload })
    total += bytes
  }
  const at = new Date().toISOString()
  let id = at.replace(/[:.]/gu, '-')
  // 同一毫秒内导入两次也不能覆盖：加序号直到空位。
  for (let n = 1; versionSnapshotFile(id) !== null && existsSync(versionSnapshotFile(id)); n += 1) id = at.replace(/[:.]/gu, '-') + '-' + n
  const file = versionSnapshotFile(id)
  if (file === null) return { ok: false, reason: { code: 'importBadShape' } }
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({
      at,
      dsh: typeof raw.dsh === 'string' ? raw.dsh : '',
      note: typeof raw.note === 'string' ? raw.note.slice(0, 120) : '',
      importedFrom: typeof raw.at === 'string' ? raw.at : '',
      packages,
      cordisPatch: patchText,
      data,
    }, null, 2) + '\n', 'utf8')
  } catch (error) {
    writeLog('snapshotImportFailed', [oneLine(error?.message ?? error, 160)])
    return { ok: false, reason: { code: 'importWriteFailed' } }
  }
  pruneVersionSnapshots()
  return { ok: true, id, count: packages.length, configBytes: Buffer.byteLength(patchText), data: data.length }
}

/**
 * 导出的文件放这里。
 *
 * 默认是 <备份目录>/aupdate-exports/；设置里填了「导出目录」就直接用那一个，
 * 不再套子目录——用户想直接落到某个文件夹时，多一层 aupdate-exports 是多余的。
 */
function exportsRoot() {
  try {
    const configured = cleanBackupRoot(readOverrides().exportsDir)
    if (typeof configured === 'string' && configured !== '') return configured
  } catch {}
  return join(aupdateHome(), 'aupdate-exports')
}

/**
 * 把一张快照导出到磁盘（不是浏览器下载）。
 *
 * 浏览器只能存到它自己的下载目录，网页没法指定文件夹——所以「导出到指定目录」
 * 必须由服务端来写。目标目录就是备份目录下的 aupdate-exports/，
 * 用户在设置里改了备份目录，导出的文件也跟着去那里。
 */
function exportVersionSnapshot(id) {
  const snapshot = readVersionSnapshot(id)
  if (snapshot === null) return { ok: false, reason: { code: 'snapshotMissing', args: [String(id ?? '')] } }
  const dir = exportsRoot()
  const file = join(dir, 'dsh-aupdate-snapshot-' + String(id) + '.json')
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')
  } catch (error) {
    writeLog('snapshotExportFailed', [String(id ?? ''), oneLine(error?.message ?? error, 200)])
    return { ok: false, reason: { code: 'exportWriteFailed', args: [oneLine(error?.message ?? error, 160)] } }
  }
  writeLog('snapshotExported', [String(id ?? ''), file])
  return { ok: true, id, path: file, bytes: readFileSync(file).length }
}

/** 删掉一张快照。只删文件，不动已装插件。 */
function deleteVersionSnapshot(id) {
  const file = versionSnapshotFile(id)
  if (file === null) return { ok: false, reason: { code: 'snapshotMissing', args: [String(id ?? '')] } }
  if (!existsSync(file)) return { ok: false, reason: { code: 'snapshotMissing', args: [String(id ?? '')] } }
  try {
    rmSync(file, { force: true })
  } catch (error) {
    writeLog('snapshotDeleteFailed', [String(id ?? ''), oneLine(error?.message ?? error, 160)])
    return { ok: false, reason: { code: 'deleteFailed', args: [oneLine(error?.message ?? error, 160)] } }
  }
  writeLog('snapshotDeleted', [String(id ?? '')])
  return { ok: true, id }
}

/**
 * 删掉某个包某个版本的备份目录。
 *
 * name/version 都来自界面，必须校验：name 得是合法 npm 名、version 得能解析，
 * 否则拼出来的路径可能跳出备份根目录。
 * 只删备份副本，不动 node_modules 里正在用的包。
 */
function deletePackageBackup(name, version) {
  const pkg = typeof name === 'string' ? name.trim() : ''
  const ver = typeof version === 'string' ? version.trim() : ''
  if (pkg === '' || !NPM_NAME_RE.test(pkg)) return { ok: false, reason: { code: 'deleteBadName' } }
  if (parseVersion(ver) === null) return { ok: false, reason: { code: 'deleteBadVersion' } }
  const dir = backupPathFor(pkg, ver)
  if (!existsSync(dir)) return { ok: false, reason: { code: 'backupMissing', args: [pkg, ver] } }
  try {
    rmSync(dir, { recursive: true, force: true })
    // 包目录空了就一起删掉，别留空壳。
    const pkgDir = join(backupRoot(), backupDirName(pkg))
    try {
      if (readdirSync(pkgDir).length === 0) rmSync(pkgDir, { recursive: true, force: true })
    } catch {}
  } catch (error) {
    writeLog('backupDeleteFailed', [pkg, ver, oneLine(error?.message ?? error, 160)])
    return { ok: false, reason: { code: 'deleteFailed', args: [oneLine(error?.message ?? error, 160)] } }
  }
  writeLog('backupDeleted', [pkg, ver])
  return { ok: true, name: pkg, version: ver }
}

function readVersionSnapshot(id) {
  const file = versionSnapshotFile(id)
  if (file === null || !existsSync(file)) return null
  const raw = readJson(file)
  if (raw === null || !Array.isArray(raw.packages)) return null
  return raw
}

/**
 * 按版本快照恢复。
 *
 * 只装「与目标不一致」的包，一致的完全不动——一次恢复不该把几十个包
 * 全部重装一遍。自身排最后：换掉自身之后这一轮剩下的代码就来自旧模块了。
 * 整段过程持 profile 锁，与定时轮次、切版本、卸载互斥。
 */
async function restoreVersionSnapshot(ctxRef, id, options = {}) {
  const body = options !== null && typeof options === 'object' ? options : {}
  const snapshot = readVersionSnapshot(id)
  if (snapshot === null) return { ok: false, reason: { code: 'snapshotMissing', args: [String(id ?? '')] } }
  const settings = settingsOf(ctxRef.config)
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = basename(profileDir)
  const runner = cliRunner()
  if (runner === null) return { ok: false, reason: { code: 'noCli' } }
  // 先算差异：已经在目标版本上的包不进计划。
  // 本地插件（link:/file:/workspace:/portal:）不走 npm：记下来单独告诉用户，不尝试安装。
  const plan = []
  const localSkipped = []
  const manifest = readJson(join(profileDir, 'package.json'))
  const deps = manifest?.dependencies ?? {}
  for (const item of snapshot.packages) {
    const name = typeof item?.name === 'string' ? item.name : ''
    const version = typeof item?.version === 'string' ? item.version : ''
    if (name === '' || parseVersion(version) === null) continue
    const spec = typeof item?.spec === 'string' ? item.spec : (typeof deps[name] === 'string' ? deps[name] : '')
    if (/^(link|file|workspace|portal):/iu.test(spec)) {
      localSkipped.push({ name, version, spec })
      continue
    }
    const current = installedVersion(profileDir, name, null)
    if (current === version) continue
    plan.push({ name, version, from: typeof current === 'string' ? current : '' })
  }
  const localNames = localSkipped.map((row) => row.name)
  const patchText = typeof snapshot.cordisPatch === 'string' ? snapshot.cordisPatch : ''
  const dataFiles = Array.isArray(snapshot.data) ? snapshot.data : []
  const restoreConfig = body?.restoreConfig !== false
  const restoreData = body?.restoreData !== false
  if (plan.length === 0 && !(restoreConfig && patchText !== '') && !(restoreData && dataFiles.length > 0)) {
    writeLog('snapshotRestoreNoop', [String(id ?? '')])
    // 形状要和正常返回一致：调用方按固定字段读数，缺字段会读成 undefined。
    return { ok: true, id, changed: 0, applied: 0, failed: 0, configBytes: 0, data: 0, reload: 'skipped', localSkipped: localNames }
  }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, reason: lock.reason }
  try {
    // 恢复前也留一份现场：恢复本身也是一次批量改动，出问题要能退。
    // snapshotProfile 会连 cordis.patch.yml 一起拷贝，所以配置也有得退。
    const snapshotBefore = snapshotProfile(profileDir, new Date())
    if (snapshotBefore !== null) writeLog('snapshotTaken', [snapshotBefore.dir, snapshotBefore.files])
    // ── 配置：整份写回 cordis.patch.yml ─────────────────────
    let configBytes = 0
    if (restoreConfig && patchText !== '') {
      try {
        const patchFile = cordisPatchPath(profileDir)
        const before = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : ''
        if (before !== patchText) {
          writeFileSync(patchFile, patchText, 'utf8')
          configBytes = Buffer.byteLength(patchText)
          writeLog('configRestored', [String(id ?? ''), configBytes])
        }
      } catch (error) {
        writeLog('configRestoreFailed', [String(id ?? ''), oneLine(error?.message ?? error, 200)])
      }
    }
    // ── 数据：把快照里的文件写回去 ──────────────────────────
    let dataRestored = 0
    if (restoreData && dataFiles.length > 0) {
      // 写回宿主的数据目录（~/.dsh），不是备份目录。
      const rootDir = dataHome()
      for (const file of dataFiles) {
        const rel = typeof file?.path === 'string' ? file.path : ''
        // 只允许相对路径，且不许跳出 ~/.dsh：快照文件也可能被手改过。
        if (rel === '' || rel.startsWith('/') || rel.includes('..') || /^[A-Za-z]:/u.test(rel)) continue
        try {
          const target = join(rootDir, rel)
          mkdirSync(dirname(target), { recursive: true })
          writeFileSync(target, Buffer.from(String(file.data ?? ''), 'base64'))
          dataRestored += 1
        } catch (error) {
          writeLog('dataRestoreFailed', [rel, oneLine(error?.message ?? error, 160)])
        }
      }
      if (dataRestored > 0) writeLog('dataRestored', [String(id ?? ''), dataRestored])
    }
    const results = []
    const selfLast = plan.slice().sort((a, b) => (a.name === name ? 1 : b.name === name ? -1 : 0))
    for (const item of selfLast) {
      const outcome = await installOne(runner, profileName, profileDir, item.name, item.version, settings.registry)
      results.push({ name: item.name, from: item.from, to: item.version, ok: outcome.ok === true, detail: outcome.detail ?? '' })
      writeLog('install', [item.name, item.version, outcome.ok === true, outcome.detail ?? ''])
      if (outcome.ok) {
        clearFailure(item.name, item.version)
        appendHistory({
          at: new Date().toISOString(),
          name: item.name,
          from: item.from,
          to: item.version,
          tag: 'snapshot',
          profile: profileName,
          rolledBack: false,
        })
      } else if (outcome.policy !== undefined && outcome.policy !== null) {
        // 策略拒绝：pnpm 已把 pin 与锁文件改脏，必须还原（同 0.9.16 的处理）。
        // 已经恢复成功的包不能跟着退回，否则清单与磁盘对不上。
        if (!results.some((row) => row.ok === true)) restoreManifests(profileDir, snapshotBefore?.dir ?? '')
      } else if (outcome.vanished !== true) {
        noteFailure(item.name, item.version)
      }
    }
    const okCount = results.filter((row) => row.ok).length
    const failed = results.length - okCount
    let reload = { status: 'skipped', reason: { code: 'reloadOff' } }
    if (okCount > 0 && settings.hotReload) reload = await hotApply(ctxRef.ctx, [])
    writeLog('snapshotRestored', [String(id ?? ''), okCount, failed, configBytes, dataRestored, reload?.status ?? 'none'])
    return {
      ok: okCount > 0 || configBytes > 0 || dataRestored > 0 || plan.length === 0,
      id,
      changed: plan.length,
      applied: okCount,
      failed,
      configBytes,
      data: dataRestored,
      reload: reload?.status ?? 'off',
      results,
      // 本地插件原样留在磁盘上、不走 npm 重装；界面据此提示用户。
      localSkipped: localNames,
    }
  } finally {
    releaseProfileLock(lock)
  }
}


/**
 * ── 插件体检与冲突提示 ────────────────────────────────────────────────
 *
 * 能做准的只有「拿得到的事实」：profile 声明的依赖、node_modules 里的真实目录、
 * 包自己声明的 engines.dsh、以及本插件记下的加载失败。这些直接展示，不标概率。
 *
 * 需要运行时注册信息才能确认的（比如两个插件抢同一个工具名、抢同一个槽位），
 * 只能在启动源码里做启发式扫描，所以这一类明确标成「提示」，不冒充判定。
 */

/** 从包的源码里扫它注册的工具名，用于启发式冲突检测。 */
function toolNamesOf(profileDir, pkgName) {
  const names = []
  try {
    const source = readFileSync(join(profileDir, 'node_modules', pkgName, 'index.js'), 'utf8')
    const pattern = /tools\s*\.\s*register\s*\(\s*\{[\s\S]{0,240}?name\s*:\s*['"]([^'"]+)['"]/gu
    for (const match of source.matchAll(pattern)) names.push(match[1])
  } catch {}
  return names
}

/**
 * 名称像更新器/市场的关键词，用来找「同类插件装了多个」。
 *
 * 按分段判断而不是整串子串匹配：包名里的一段只要「等于或以关键词结尾」就算，
 * 所以 dsh-aupdate（段是 aupdate）能认出来，而 dsh-tool 不会；反过来，
 * 用整串子串匹配会让 dsh-restore-pack 这种名字因为含 store 误报。
 */
function looksLikeManager(pkgName) {
  const segments = String(pkgName).toLowerCase().split(/[\/._-]+/u).filter((part) => part !== '')
  const keywords = ['update', 'updater', 'upgrade', 'upgrader', 'market', 'store', 'shop']
  // 只认「等于关键词」或「单字母前缀 + 关键词」（aupdate / aupdater）。
  // 不能放宽成 endsWith：restore 以 store 结尾，会被误判成商店类插件。
  const matches = (part) => keywords.some((word) => part === word || part === 'a' + word || part === 'auto' + word)
  return segments.some(matches)
}

/**
 * 体检表：每包一行。
 *
 * 四个状态里只有 loadFailed 来自历史记录，其余三个都是本地可判定的事实：
 * manifest 不在盘上 → missing；engines.dsh 与本机不符 → incompatible；否则 ok。
 * facts 由 scanOf 传入；单独调用时自己扫一遍。
 */
function healthOf(profileDir, facts = null) {
  const rows = []
  try {
    for (const row of facts ?? dependencyFacts(profileDir)) {
      rows.push({
        name: row.name,
        version: row.version,
        need: row.need,
        ok: row.ok,
        health: !row.present ? 'missing' : row.bad ? 'loadFailed' : row.ok === false ? 'incompatible' : 'ok',
      })
    }
  } catch {}
  rows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return rows
}

/**
 * 启发式冲突检测。结果里每一项都带 kind 和 confidence，界面按提示呈现，
 * 不把启发式说成宿主确认的冲突。
 */
/**
 * 一条冲突结论的稳定标识。
 *
 * 界面上的「忽略」按这个键存：同一种类型、涉及同一批包，才算同一条。
 * 参与包名排序后拼接，避免「忽略」在不同机器上对不上号。
 */
function conflictKey(item) {
  const names = Array.isArray(item.names) ? item.names.slice().sort() : []
  return String(item.kind ?? '') + '|' + names.join(',')
}

function conflictsOf(profileDir, settings) {
  const hints = []
  try {
    const manifest = readJson(join(profileDir, 'package.json'))
    const deps = manifest?.dependencies ?? {}
    const managed = Object.entries(deps)
      .filter(([, spec]) => typeof spec === 'string' && !/^(link|file|workspace|portal):/iu.test(spec))
    const byName = new Map()
    for (const [name, spec] of managed) byName.set(name, spec)
    // 1) 多个更新器/市场类插件同时存在，都是「自动改系统」的，功能重叠。
    const managers = [...byName.keys()].filter((name) => looksLikeManager(name))
    if (managers.length > 1) {
      hints.push({ kind: 'multiple-managers', confidence: 'heuristic', names: managers, detail: '同为更新/市场类插件，功能重叠，建议只保留一个' })
    }
    // 2) 两个包在补丁里挂载了同一个条目 id。
    //
    // 不能比补丁的文件名：dsh.bundle.patch 是相对各个包自己目录的，
    // 人人都有一个 cordis.patch.yml，那是常态不是冲突（第一版就是栽在这里，
    // 21 个包全被列进了同一条提示）。真正会打架的是条目 id——宿主用它区分插件，
    // 两个包挂同一个 id 才会有一个把另一个顶掉。
    const entryIds = new Map()
    for (const name of byName.keys()) {
      const local = readJson(join(profileDir, 'node_modules', name, 'package.json'))
      const patch = propOf(propOf(local, 'dsh'), 'bundle')
      const file = typeof patch?.patch === 'string' ? patch.patch : ''
      if (file === '') continue
      let text = ''
      try {
        text = readFileSync(join(profileDir, 'node_modules', name, file), 'utf8')
      } catch {
        continue
      }
      for (const match of text.matchAll(/^\s*-?\s*id\s*:\s*['"]?([A-Za-z0-9@/_.-]+)['"]?/gmu)) {
        const id = match[1]
        if (!entryIds.has(id)) entryIds.set(id, [])
        const owners = entryIds.get(id)
        if (!owners.includes(name)) owners.push(name)
      }
    }
    for (const [id, names] of entryIds) {
      if (names.length > 1) hints.push({ kind: 'duplicate-patch', confidence: 'heuristic', names, detail: id })
    }
    // 3) 两个包注册了同一个工具名。
    const tools = new Map()
    for (const name of byName.keys()) {
      for (const tool of toolNamesOf(profileDir, name)) {
        if (!tools.has(tool)) tools.set(tool, [])
        tools.get(tool).push(name)
      }
    }
    for (const [tool, names] of tools) {
      if (names.length > 1) hints.push({ kind: 'duplicate-tool', confidence: 'heuristic', names, detail: tool })
    }
    // 4) 声明了依赖但目录不在盘上：启动时会 bundle 解析失败。
    for (const [name, spec] of managed) {
      if (typeof spec !== 'string') continue
      if (!existsSync(join(profileDir, 'node_modules', name, 'package.json'))) {
        hints.push({ kind: 'missing-package', confidence: 'certain', names: [name], detail: 'profile 声明了，node_modules 里没有' })
      }
    }
  } catch {}
  return hints
}

/**
 * 按用户忽略清单过滤冲突提示。
 *
 * 忽略的是「这条结论」，不是那个包：同一个包在别的检查里出问题仍然要报出来。
 * 已忽略的条目单独返回，界面上给一个「恢复」入口，免得忽略了就再也找不回来。
 */
function applyConflictIgnore(hints, settings) {
  const ignored = new Set(Array.isArray(settings?.conflictIgnore) ? settings.conflictIgnore : [])
  const kept = []
  const dropped = []
  for (const item of hints) {
    const key = conflictKey(item)
    if (ignored.has(key)) dropped.push({ ...item, key })
    else kept.push({ ...item, key })
  }
  return { kept, dropped }
}

/**
 * ── 一键卸载 ─────────────────────────────────────────────────────────
 *
 * 只做两个最小场景：用户在版本页明确点删除、以及被通知的「该包换版本失败需要处理」。
 * 不做通用的插件管理面板——那是 dsh-open-market 的定位，做出来就是功能重叠。
 *
 * 走 dsh plugin 透传给 pnpm 的 remove，与安装同一条通道、同一把锁。
 */
async function uninstallOne(ctxRef, pkgName, registry = '') {
  if (pkgName === name) return { ok: false, reason: { code: 'selfUninstall' } }
  const settings = settingsOf(ctxRef.config)
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = basename(profileDir)
  const runner = cliRunner()
  if (runner === null) return { ok: false, reason: { code: 'noCli' } }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, reason: lock.reason }
  let result
  try {
    const args = [...runner.prefix, 'plugin', '--profile', profileName, 'remove', pkgName]
    const env = { ...runner.env, CI: '1' }
    if (registry !== '') env.npm_config_registry = registry
    result = await runOnce(runner.command, args, {
      cwd: profileDir,
      env,
      shell: runner.shell === true,
      timeoutMs: INSTALL_TIMEOUT_MS,
    })
  } finally {
    releaseProfileLock(lock)
  }
  const tail = String(result.output ?? '').trim().split('\n').slice(-4).join(' / ')
  versionCache.delete(join(profileDir, 'node_modules', pkgName, 'package.json'))
  const onDisk = installedVersion(profileDir, pkgName, null)
  invalidateScanCache()
  if (!result.ok) return { ok: false, reason: { code: 'uninstallFailed', args: [oneLine(tail, 300)] } }
  if (onDisk !== null) {
    return { ok: false, reason: { code: 'uninstallIncomplete', args: [pkgName, String(onDisk)] } }
  }
  appendHistory({
    at: new Date().toISOString(),
    name: pkgName,
    from: 'installed',
    to: '',
    tag: 'uninstall',
    profile: profileName,
    rolledBack: false,
  })
  writeLog('uninstalled', [pkgName])
  let reload = { status: 'skipped', reason: { code: 'reloadOff' } }
  if (settings.hotReload) reload = await hotApply(ctxRef.ctx, [])
  return { ok: true, name: pkgName, reload: reload?.status ?? 'off' }
}

/**
 * ── 市场联动探测 ─────────────────────────────────────────────────────
 *
 * 只探测、不调用。dsh-open-market 的源码显示宿主提供 pluginManager 服务，可用的
 * 方法包括 listBundles / listPlugins / removeBundle / setBundleEnabled。这里把
 * 本机实际拿到的实例与方法名列出来，交给用户和后续开发判断能不能真正替代市场
 * 的安装方案——接口签名不能靠猜，必须先看清本机暴露了什么。
 */
/**
 * 体检 / 冲突 / 备份列表的短时缓存。
 *
 * 这三项都要遍历 node_modules、读每个包的 manifest、扫补丁与源码，
 * 而 /state 在页面打开时每 15 秒被拉一次。不缓存的话，光是「看着这一页」
 * 就每 15 秒把几十个包重读一遍——纯浪费。
 *
 * 缓存 30 秒：比轮询间隔长，足够把同一屏的重复扫描省掉；
 * 又短到装完一个包之后，下一次轮询就能看到新结果。写入路径（安装、
 * 恢复、卸载）会主动清掉它，所以不必等过期。
 */
const SCAN_TTL_MS = 30 * 1000
let scanCache = { at: 0, profileDir: '', value: null }

function invalidateScanCache() {
  scanCache = { at: 0, profileDir: '', value: null }
}

/**
 * 把检查阶段的逐包结论分成「这一轮要装」与「这一轮不动」两堆。
 *
 * 判据必须是「有没有 why」，不是「有没有 target」。兼容性拦下与抑制窗口内
 * 这两类都带着 target——下游界面要拿它显示「当前 → 目标」那一对，所以不能
 * 靠 target 缺失去识别它们。按 target 分会把这两类塞进安装队列，
 * 结果是兼容性预检和失败抑制同时失效：装不上的版本照样去装，
 * 而且每轮都重试（实测 12-08 06:24 三轮内试了三次同一个版本）。
 */
function splitAnswers(answers) {
  const updates = []
  const skipped = []
  for (const answer of Array.isArray(answers) ? answers : []) {
    if (answer === null || typeof answer !== 'object') continue
    if (answer.why !== undefined) skipped.push(answer)
    else updates.push(answer)
  }
  return { updates, skipped }
}

function scanOf(profileDir, settings, now = Date.now()) {
  const fresh = scanCache.value !== null
    && scanCache.profileDir === profileDir
    && now - scanCache.at < SCAN_TTL_MS
  if (fresh) return scanCache.value
  // 一趟扫完：体检表与勾选清单共用同一份包事实，不再各读一遍每个包的 manifest。
  const facts = dependencyFacts(profileDir)
  const value = {
    backups: listBackups().map((row) => ({ name: row.name, version: row.version, dir: row.dir })),
    health: healthOf(profileDir, facts),
    conflicts: conflictsOf(profileDir, settings),
    packages: packageChoices(profileDir, settings, facts),
  }
  scanCache = { at: now, profileDir, value }
  return value
}

/**
 * ── 版本更新说明 ─────────────────────────────────────────────────────
 *
 * npm 不提供「某一版改了什么」：缩写 packument 连 repository 都没有，
 * 完整 packument 的 readme 只有最新版那一份。所以说明得从仓库取。
 *
 * 链路照 dsh-open-market 的做法，但顺序按「省配额」重排：
 *   1. 仓库里的 CHANGELOG.md —— 走 raw.githubusercontent.com，不占 API 配额，
 *      一次拿全文再本地按标题切分，一个包只花一次请求
 *   2. GitHub Releases 的 v<version> —— 只在 CHANGELOG 里切不出这一版时才查
 *   3. 都没有 → 返回 null，界面显示「没有找到说明」并给原文链接
 *
 * 全部按需触发：用户点开某一版才查，且结果带缓存。
 */

/** 从已装包的本地 manifest 读仓库地址，认 git+https / https / github: 几种写法。 */
function repositoryOf(profileDir, pkgName) {
  const manifest = readJson(join(profileDir, 'node_modules', pkgName, 'package.json'))
  const raw = manifest?.repository
  const url = typeof raw === 'string' ? raw : typeof raw?.url === 'string' ? raw.url : ''
  if (url === '') return null
  const text = url.trim()
  // github:owner/repo 这种简写
  const short = /^github:([\w.-]+)\/([\w.-]+)$/iu.exec(text)
  if (short !== null) return short[1] + '/' + short[2].replace(/\.git$/iu, '')
  try {
    const parsed = new URL(text.replace(/^git\+/u, ''))
    if (parsed.hostname !== 'github.com') return null
    const match = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/u.exec(parsed.pathname)
    return match === null ? null : match[1] + '/' + match[2]
  } catch {
    return null
  }
}

/**
 * 从 CHANGELOG 全文里切出某一版的段落。
 *
 * 按标题层级切：找到版本号匹配的那个标题，一直取到「下一个层级不高于它的标题」为止。
 * 这样 ## [1.2.3] 下面嵌套的 ### 小节会一起带上，而不会在第一个 ### 处被截断。
 */
function extractVersionNotes(markdown, version) {
  const headings = [...String(markdown ?? '').matchAll(/^(#{1,6})\s+(.+)$/gmu)]
  const wanted = String(version)
  const at = headings.findIndex((heading) => {
    const found = /(?:^|[\s\[@/]|-v)v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)(?=$|[\s\]])/u.exec(heading[2])
    return found !== null && found[1] === wanted
  })
  if (at < 0) return null
  const heading = headings[at]
  const end = headings.slice(at + 1).find((next) => next[1].length <= heading[1].length)?.index ?? markdown.length
  const body = String(markdown).slice(heading.index + heading[0].length, end).trim()
  return body === '' ? null : body.slice(0, 20000)
}

/** 带大小上限的文本读取：超过上限立即中止，别让一个巨型 README 把内存吃掉。 */
async function fetchText(url, limit = 512 * 1024, timeoutMs = 12000) {
  const response = await fetch(url, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-aupdate' },
    credentials: 'omit',
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (response.status === 404) return null
  if (!response.ok) {
    const error = new Error('http ' + response.status)
    error.status = response.status
    throw error
  }
  const text = await response.text()
  if (text.length > limit) throw new Error('too large')
  return text
}

/**
 * 取某一版的更新说明。
 *
 * 返回 { body, source, url } 或 null。任何一步失败都不抛出：
 * 说明只是「看一眼」的辅助信息，取不到就显示「没有找到」，不该让整个版本列表报错。
 */
const notesInFlight = new Map()

async function releaseNotesOf(profileDir, pkgName, version) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(String(version))) return null
  const repo = repositoryOf(profileDir, pkgName)
  if (repo === null) return null
  const cacheKey = repo + '@' + pkgName + '@' + version
  const hit = notesCache.get(cacheKey)
  if (hit !== undefined && Date.now() - hit.at < NOTES_TTL_MS) return hit.value
  // 并发去重：同一版的说明只发一次网络请求。客户端在 StrictMode 下会把 effect
  // 跑两遍，两个请求一前一后进来；没有这一层就是两倍的 GitHub 配额。
  const pending = notesInFlight.get(cacheKey)
  if (pending !== undefined) return pending
  const task = notesFetch(pkgName, version, repo, cacheKey).finally(() => {
    notesInFlight.delete(cacheKey)
  })
  notesInFlight.set(cacheKey, task)
  return task
}

async function notesFetch(pkgName, version, repo, cacheKey) {
  let value = null
  let rateLimited = false
  // 第一级：CHANGELOG.md，不占 API 配额。大小写两种命名都试一次。
  for (const file of ['CHANGELOG.md', 'changelog.md']) {
    try {
      const text = await fetchText('https://raw.githubusercontent.com/' + repo + '/HEAD/' + file)
      if (text === null) continue
      const body = extractVersionNotes(text, version)
      if (body !== null) {
        value = { body, source: 'changelog', url: 'https://github.com/' + repo + '/blob/HEAD/' + file }
        break
      }
    } catch {}
  }
  // 第二级：GitHub Release。tag 命名各家不同，按常见几种依次试。
  if (value === null) {
    const short = pkgName.split('/').pop()
    const tags = [...new Set(['v' + version, version, pkgName + '-v' + version, short + '-v' + version, pkgName + '@' + version, short + '@' + version])]
    for (const tag of tags) {
      try {
        const text = await fetchText('https://api.github.com/repos/' + repo + '/releases/tags/' + encodeURIComponent(tag))
        if (text === null) continue
        const release = JSON.parse(text)
        if (typeof release?.body === 'string' && release.body.trim() !== '' && release.tag_name === tag) {
          value = { body: release.body.slice(0, 20000), source: 'release', url: 'https://github.com/' + repo + '/releases/tag/' + encodeURIComponent(tag) }
          break
        }
      } catch (error) {
        // 403/429 是配额用尽：后面的 tag 不用再试了，直接退出这一级。
        if (error?.status === 403 || error?.status === 429) { rateLimited = true; break }
      }
    }
  }
  // 第三级：没有发布说明时退到提交记录（GitHub compare），只列提交标题，最多 20 条。
  // 这是 best-effort：API 限流或仓库不可用就保持没有说明。
  if (value === null && !rateLimited) {
    const tag = 'v' + version
    for (const base of ['v' + version, version]) {
      try {
        const text = await fetchText('https://api.github.com/repos/' + repo + '/commits?per_page=20&sha=' + encodeURIComponent(tag))
        if (text === null) continue
        const list = JSON.parse(text)
        if (!Array.isArray(list) || list.length === 0) continue
        const lines = list
          .map((item) => (item?.commit?.message ? String(item.commit.message).split(/\r?\n/u)[0].trim() : ''))
          .filter((line) => line !== '')
        if (lines.length === 0) continue
        value = { body: lines.map((line) => '- ' + line).join('\n'), source: 'commits', url: 'https://github.com/' + repo + '/commits/' + encodeURIComponent(tag) }
        break
      } catch (error) {
        if (error?.status === 403 || error?.status === 429) { rateLimited = true; break }
      }
    }
  }
  const record = { value, rateLimited, at: Date.now() }
  // 没拿到就缓存 2 分钟（短），拿到了缓存 6 小时：失败要能较快重试，成功不必反复请求。
  notesCache.set(cacheKey, { at: Date.now() - (value === null ? NOTES_TTL_MS - 120_000 : 0), value, rateLimited })
  if (notesCache.size > 200) {
    const oldest = notesCache.keys().next()
    if (!oldest.done) notesCache.delete(oldest.value)
  }
  return value === null ? { body: '', source: '', url: '', rateLimited } : value
}

const NOTES_TTL_MS = 6 * 60 * 60 * 1000
const notesCache = new Map()

function transactionContext(service) {
  try {
    if (typeof service?.executing?.exit === 'function') return service.executing
    for (const value of Object.values(service ?? {})) if (value instanceof AsyncLocalStorage) return value
  } catch {}
  return null
}

function isNestedTransaction(error) {
  return /\btransactions? cannot be nested\b/iu.test(String(error?.message ?? error))
}

/**
 * 会话目录里最近一次写入距今多少分钟；目录不存在时返回 null（未知）。
 *
 * 为什么还要看文件 mtime，而不是只看 agent.status：竞品 niubi 实测踩过这个坑——
 * turn 结束后 status 可能长期停在 running。只看 status 的话，「有子任务在跑」
 * 会变成永久成立，自动更新永远不落地，而且用户从界面上看不出原因。
 * 文件 mtime 是磁盘事实，谁在写会话一目了然。
 *
 * 代价也很清楚：深遍历会 stat 很多文件，所以限深四层、逐层只 readdir 一次。
 * 实测本机 ~/.dsh/sessions 只有 251 个文件，扫一遍是毫秒级。
 */
function sessionAgeMinutes(now, root = null) {
  const home = typeof root === 'string' && root !== ''
    ? root
    : (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME !== ''
      ? process.env.DSH_HOME
      : join(homedir(), '.dsh'))
  const base = join(home, 'sessions')
  let newest = 0
  let seen = 0
  const walk = (dir, depth) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      // 单个条目 stat 失败就跳过：它可能是刚被删掉的文件，也可能权限不对。
      // 读不到就当没看见，让判断回落到其它文件；全都读不到时 seen 为 0，
      // 返回 null 表示「不知道」，调用方据此不拦更新——宁可照常跑，
      // 也不因为一个读不了的文件把自动更新永久停掉。
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 4) walk(full, depth + 1)
        continue
      }
      try {
        const info = statSync(full)
        seen += 1
        if (info.mtimeMs > newest) newest = info.mtimeMs
      } catch {}
    }
  }
  walk(base, 0)
  if (seen === 0 || newest === 0) return null
  return (now.getTime() - newest) / 60000
}

/**
 * 现在为什么不该动手（安装或换代码）。
 *
 * 两件事都会被「有人在用」否决，但理由不同：子任务在跑时换代码会把它中止；
 * 会话在写说明用户正干着活，装包会占住 pnpm 并让界面变卡。
 * 探测失败时返回空数组——宁可照常跑，也不因为读不到目录就把更新永久停掉。
 */
function activityReasons(ctx, now, idleMinutes) {
  const reasons = []
  const agents = runningSubagents(ctx)
  if (agents.length > 0) reasons.push({ code: 'agentsBusy', args: [agents.length] })
  if (!(idleMinutes > 0)) return reasons
  const age = sessionAgeMinutes(now)
  if (age !== null && age < idleMinutes) {
    reasons.push({ code: 'sessionActive', args: [age] })
  }
  return reasons
}

/**
 * 跨进程的安装锁。
 *
 * 原来的 running 只是进程内的互斥：自己的两轮不会叠在一起，但管不了别的进程
 * （另一个窗口、另一个 profile 的宿主、用户自己开的终端）。而 pnpm 的锁是
 * 按 profile 目录算的，两个进程同时装就会撞 pnpm-workspace.yaml 的瞬时 EPERM。
 * 这个文件锁把「同一 profile 同时只有一个安装」这件事落到磁盘上。
 *
 * 超时接管是为了不让一次崩溃永久堵住更新：锁超过 LOCK_STALE_MS 就当作没主。
 */
/** 动手前要留底的文件。这四个丢了任何一个，profile 都可能起不来。 */
const SNAPSHOT_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml']
/** 留最近几份。一份约 100KB，三份足够覆盖「刚才那次装坏了」。 */
const SNAPSHOT_KEEP = 3

/**
 * aupdate 的「家目录」：正常是 ~/.dsh（设置文件所在那一层）。
 *
 * 所有备份/快照目录都从它派生，测试用 AUPDATE_HOME 指到临时目录，
 * 这样一次设置就能隔离全部四类落盘（manifest 快照、按包备份、版本快照、日志）。
 */
/**
 * 把设置里的「备份目录」规范化成绝对路径。
 *
 * 返回 '' 表示用默认目录；返回 null 表示这个值不合法、应当忽略（不落盘）。
 * 规则：支持 ~ 展开、Windows 盘符与 POSIX 绝对路径；拒绝相对路径与含 .. 的，
 * 免得用户填个 "./x" 之后备份散落到进程工作目录里。
 */
function cleanBackupRoot(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return ''
  if (text.includes('..')) return null
  const expanded = text.startsWith('~') ? join(homedir(), text.slice(1)) : text
  if (!/^(?:[A-Za-z]:[\\/]|[\\/])/u.test(expanded)) return null
  // 去掉尾部分隔符，避免 join 出双斜杠。
  return expanded.replace(/[\\/]+$/u, '') || null
}

function aupdateHome() {
  const override = process.env.AUPDATE_HOME
  if (typeof override === 'string' && override !== '') return override
  // 设置里的备份目录优先于默认的 ~/.dsh。
  try {
    const configured = cleanBackupRoot(readOverrides().backupRoot)
    if (typeof configured === 'string' && configured !== '') return configured
  } catch {}
  return dirname(settingsPath())
}

/**
 * 插件数据文件所在的那个「~/.dsh」。
 *
 * 它和 aupdateHome() 是两回事：aupdateHome() 是「备份存哪」（用户可改成
 * D:\backup 之类的目录），这里必须始终是宿主放插件数据的 ~/.dsh。
 * 1.0.1 及以前创建/恢复快照时误用了 aupdateHome()，把备份目录当成了数据目录：
 * 配置了 backupRoot 的用户，快照里收的是备份目录下碰巧名字对得上的文件，
 * 真正的 ~/.dsh 插件数据一个都没收到，恢复时还会写错地方。
 * 测试可用 AUPDATE_HOME（或更明确的 DSH_AUPDATE_DATA_HOME）把它指到临时目录。
 */
function dataHome() {
  const explicit = process.env.DSH_AUPDATE_DATA_HOME
  if (typeof explicit === 'string' && explicit !== '') return explicit
  const override = process.env.AUPDATE_HOME
  if (typeof override === 'string' && override !== '') return override
  return dirname(settingsPath())
}

function snapshotRoot() {
  const override = process.env.AUPDATE_SNAPSHOT_ROOT
  if (typeof override === 'string' && override !== '') return override
  return join(aupdateHome(), 'aupdate-snapshots')
}

/**
 * 动手前把 manifest 那一套拷一份。
 *
 * 这一条抄自 publieople 和 z460440448，但只抄一半：他们还会「还原快照并重装」，
 * 我们不做自动还原。原因是还原 manifest 会和已经装好的 node_modules 打架——
 * 把旧的 pnpm-lock.yaml 盖回去、再让 pnpm 重装，等于用一次更长的高风险操作
 * 去修一次可能的失败，判错的代价比原问题还大。
 * 所以这里只留底、记下路径、在设置页显示出来；要不要用它，人自己决定。
 * 这也让它和已有的「按包回滚」完全不重叠：那个是「我要旧版本」，这个是「留个现场」。
 */
function snapshotProfile(profileDir, now) {
  try {
    const stamp = now.toISOString().replace(/[:.]/gu, '-')
    const dir = join(snapshotRoot(), stamp)
    mkdirSync(dir, { recursive: true })
    const saved = []
    for (const file of SNAPSHOT_FILES) {
      const from = join(profileDir, file)
      if (!existsSync(from)) continue
      writeFileSync(join(dir, file), readFileSync(from))
      saved.push(file)
    }
    if (saved.length === 0) return null
    pruneSnapshots()
    return { dir, files: saved }
  } catch (error) {
    // 留底失败不该拦住更新本身：它只是事后证据，不是前置条件。
    writeLog('snapshotFailed', [oneLine(error?.message ?? error, 200)])
    return null
  }
}

/**
 * 安装失败后把被 pnpm 改写过的 manifest 还原回去。
 *
 * pnpm 的流水线是「先写到 package.json 与 pnpm-lock.yaml，再做供应链策略校验」。
 * 策略一旦拒绝，进程退出码是 1，可**磁盘上已经被改脏了**：依赖被钉到新版本、
 * 锁文件里多了一条不过策略的条目。之后这个 profile 的任何 pnpm 操作——
 * 包括装别的插件——都会在锁文件校验那一步失败。
 *
 * 实测 12-08：dsh-mobile-plugin@0.5.170 被策略拒绝后，profile 的 package.json
 * 钉着 0.5.170、锁文件里也有它，连装 dsh-aupdate 自己都装不进去。
 *
 * 只还原这两份，不动 pnpm-workspace.yaml：那个文件里可能有宿主机刚追加的
 * 策略排除项（装新包时宿主自己会往里加），盖回去等于把它的改动也抹了。
 */
function restoreManifests(profileDir, snapshotDir, keep = []) {
  if (typeof snapshotDir !== 'string' || snapshotDir === '') return 0
  let restored = 0
  for (const file of ['package.json', 'pnpm-lock.yaml']) {
    // 同一轮里别的包已经装成功了：整份还原会把它们的 pin 也退回旧版，
    // 而 node_modules 里已经是新版本，清单和磁盘对不上，下次 pnpm 还会报锁文件不一致。
    // 有成功项时只还原「还没被成功改过」的文件，交给调用方用 keep 传进来。
    if (keep.includes(file)) continue
    const from = join(snapshotDir, file)
    try {
      if (!existsSync(from)) continue
      writeFileSync(join(profileDir, file), readFileSync(from))
      restored += 1
    } catch (error) {
      writeLog('manifestRestoreFailed', [file, oneLine(error?.message ?? error, 160)])
    }
  }
  if (restored > 0) {
    // 依赖声明变了，缓存里的已装版本结论全部作废。
    versionCache.clear()
    invalidateScanCache()
    writeLog('manifestRestored', [snapshotDir, restored])
  }
  return restored
}

function pruneSnapshots() {
  try {
    const root = snapshotRoot()
    const dirs = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse()
    for (const stale of dirs.slice(SNAPSHOT_KEEP)) {
      rmSync(join(root, stale), { recursive: true, force: true })
    }
  } catch {}
}

/**
 * 按保留天数清理更新记录。
 *
 * 不能简单地「按 at 删老行」：pickRollbackTarget 是从回滚记录反推哪些更新已消费的。
 * 若把回滚记录删了、留下对应更新行，那次已经回滚过的降级就会重新变得可回滚——
 * 用户点一下，等于把一个已经被撤销的更新又执行一次。
 *
 * 所以按「一组」判新旧：一条更新 + 所有撤销它的回滚记录算一组，组内最新的时间
 * 决定这一组去留。同时删，就不会留下半组。
 */
function pruneHistory(days, now) {
  if (!(days > 0)) return 0
  const rows = readHistory()
  if (rows.length === 0) return 0
  const cutoff = now.getTime() - days * 86400_000
  const stampOf = (row) => {
    const at = Date.parse(String(row?.at ?? ''))
    return Number.isFinite(at) ? at : 0
  }
  const keyOf = (row) => [row?.name ?? '', row?.from ?? '', row?.to ?? '', row?.profile ?? ''].join('\u0000')

  // 组 key 用「被更新的那次」的 (包, from, to, profile)。
  // 回滚行的 from/to 是反的（from=新版本, to=旧版本），换回来就落到同一个 key。
  // 这样一条更新和撤销它的回滚一定同进同退，不会出现半组。
  const groups = new Map()
  for (const row of rows) {
    const isRollback = row?.tag === 'rollback'
    const key = keyOf(isRollback
      ? { name: row.name, from: row.to, to: row.from, profile: row.profile }
      : row)
    const group = groups.get(key) ?? { rows: [], newest: 0 }
    group.rows.push(row)
    group.newest = Math.max(group.newest, stampOf(row))
    groups.set(key, group)
  }

  const survivors = []
  for (const group of groups.values()) {
    if (group.newest >= cutoff) survivors.push(...group.rows)
  }
  const removed = rows.length - survivors.length
  if (removed > 0) {
    // 保持原有顺序（新→旧），组被打散过，按时间重排一次即可。
    survivors.sort((a, b) => stampOf(b) - stampOf(a))
    saveHistory(survivors)
  }
  return removed
}

/**
 * 按保留天数清理运行日志。
 *
 * 日志是「一行一条」的纯文本，每行以 [ISO 时间] 开头。逐行解析时间，只保留
 *  cutoff 之后的行；解析不出时间的行（旧格式里偶有）一律保留——宁可多留，
 *  不因为格式不认识就删掉用户的现场。
 *
 * 写之前先 flush，否则待写队列里的新行还没落盘，写完被旧内容覆盖。
 */
function pruneLog(days, now) {
  if (!(days > 0)) return 0
  try {
    flushLogNow()
  } catch {}
  const file = logPath()
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return 0
  }
  const cutoff = now.getTime() - days * 86400_000
  const lines = raw.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const kept = []
  let removed = 0
  for (const line of lines) {
    const match = /^\[([^\]]+)\]/u.exec(line)
    if (match === null) {
      kept.push(line)
      continue
    }
    const at = Date.parse(match[1])
    if (Number.isFinite(at) && at < cutoff) removed += 1
    else kept.push(line)
  }
  if (removed === 0) return 0
  try {
    writeFileSync(file, kept.length > 0 ? kept.join('\n') + '\n' : '', 'utf8')
  } catch {
    return 0
  }
  return removed
}

/** 一次清理：记录、日志、快照目录。按各自设置独立开关，0 表示不动。 */
/**
 * 按保留天数清理按包备份。
 *
 * 和「每个包只留最近 3 份」是两道独立的闸：那道管份数，这道管时间。
 * 一份备份可能很大（一个插件目录动辄几十 MB），时间到了就该走，
 * 不必等到被新的备份挤掉。
 *
 * 用目录的 mtime 判断年龄：备份是「复制出来的目录」，复制完成时 mtime 就是那一刻，
 * 之后不会被别的东西改写，作为「这份备份是什么时候做的」足够可靠。
 */
function pruneBackupsByAge(days, now) {
  if (!(days > 0)) return 0
  const cutoff = now.getTime() - days * 86400_000
  let removed = 0
  try {
    const root = backupRoot()
    for (const pkgDir of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
      const pkgPath = join(root, pkgDir.name)
      for (const verDir of readdirSync(pkgPath, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
        const dir = join(pkgPath, verDir.name)
        let stamp = null
        try {
          stamp = statSync(dir).mtimeMs
        } catch {
          continue
        }
        if (stamp >= cutoff) continue
        rmSync(dir, { recursive: true, force: true })
        removed += 1
      }
      // 包目录空了就一起删掉，别在 ~/.dsh 下留一堆空壳目录。
      try {
        if (readdirSync(pkgPath).length === 0) rmSync(pkgPath, { recursive: true, force: true })
      } catch {}
    }
  } catch {}
  return removed
}

function pruneAll(settings, now) {
  const historyDays = settings.historyRetentionDays
  const logDays = settings.logRetentionDays
  const backupDays = settings.backupRetentionDays
  if (!(historyDays > 0) && !(logDays > 0) && !(backupDays > 0)) return
  const removedHistory = pruneHistory(historyDays, now)
  const removedLog = pruneLog(logDays, now)
  const removedBackups = pruneBackupsByAge(backupDays, now)
  if (removedHistory > 0) writeLog('cleaned', ['更新记录', removedHistory, historyDays])
  if (removedLog > 0) writeLog('cleaned', ['运行日志', removedLog, logDays])
  if (removedBackups > 0) writeLog('cleaned', ['按包备份', removedBackups, backupDays])
}

function profileLockPath(profileDir) {
  return join(profileDir, '.aupdate-install.lock')
}

/**
 * 判断一个进程号还在不在。
 *
 * 只用来回答「写这把锁的进程还活着吗」：读不到答案（权限、平台差异）时返回 true，
 * 宁可保守地让开，也不要因为一次探测失败就把别人正在用的锁抢掉。
 */
function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // ESRCH = 没有这个进程，这是唯一能确定「已死」的信号。
    return error?.code !== 'ESRCH'
  }
}

function lockHolder(file) {
  try {
    return readFileSync(file, 'utf8').trim().slice(0, 200)
  } catch {
    return ''
  }
}

function takeProfileLock(profileDir, now) {
  const file = profileLockPath(profileDir)
  const stamp = process.pid + ' ' + now.toISOString()
  try {
    writeFileSync(file, stamp + '\n', { encoding: 'utf8', flag: 'wx' })
    return { ok: true, file }
  } catch (error) {
    if (error?.code !== 'EEXIST') return { ok: false, reason: { code: 'lockFailed', args: [oneLine(error?.message ?? error, 160)] } }
  }
  // 锁已存在：先看写锁的那个进程还在不在，再看过期时间。
  //
  // 只按「锁龄 30 分钟」判是不够的：DSH 重启后上一个进程留下的锁还在盘上，
  // 而它已经死了。这时锁龄可能只有几分钟，按时间判会把更新白白挡半小时，
  // 日志里只会一直重复「另一个进程正在装」，而那个进程早就不存在了。
  let ageMinutes = null
  try {
    ageMinutes = Math.round((now.getTime() - statSync(file).mtimeMs) / 60000)
  } catch {
    ageMinutes = null
  }
  const holder = lockHolder(file)
  const holderPid = Number.parseInt(String(holder).split(/\s+/u)[0] ?? '', 10)
  const holderDead = Number.isInteger(holderPid) && holderPid > 0 && holderPid !== process.pid && !pidAlive(holderPid)
  if (holderDead) {
    // 持有者已经不在：直接接管，并把「为什么接管」写清楚，便于事后核对。
    try {
      unlinkSync(file)
    } catch {}
    try {
      writeFileSync(file, stamp + '\n', { encoding: 'utf8', flag: 'wx' })
      writeLog('tookOverDeadLock', [holderPid, ageMinutes])
      return { ok: true, file }
    } catch (error) {
      return { ok: false, reason: { code: 'lockFailed', args: [oneLine(error?.message ?? error, 160)] } }
    }
  }
  if (ageMinutes === null || ageMinutes * 60000 <= LOCK_STALE_MS) {
    return {
      ok: false,
      reason: { code: 'lockHeld', args: [holder, ageMinutes] },
    }
  }
  try {
    unlinkSync(file)
  } catch {}
  try {
    writeFileSync(file, stamp + '\n', { encoding: 'utf8', flag: 'wx' })
    writeLog('tookOverLock', [ageMinutes])
    return { ok: true, file }
  } catch (error) {
    return { ok: false, reason: { code: 'lockFailed', args: [oneLine(error?.message ?? error, 160)] } }
  }
}

function releaseProfileLock(lock) {
  if (lock === null || lock === undefined || typeof lock.file !== 'string') return
  try {
    unlinkSync(lock.file)
  } catch {}
}

/** 正在跑的子任务；有它们时换代码会把它们中止。 */
function runningSubagents(ctx) {
  try {
    const agents = serviceOf(ctx, 'agents')
    if (typeof agents?.list !== 'function' || typeof agents?.roots !== 'function') return []
    const list = agents.list()
    const roots = agents.roots()
    if (!Array.isArray(list) || !Array.isArray(roots)) return []
    const top = new Set(roots)
    return list
      .filter((agent) => agent !== null && typeof agent === 'object' && !top.has(agent) && agent.status !== 'idle')
      .map((agent) => String(agent.id ?? ''))
  } catch {
    return []
  }
}

/** 现在在跑的 Loader 条目；热生效用它们判断换完之后谁没起来。 */
function activeEntryIds(ctx) {
  try {
    const loader = serviceOf(ctx, 'loader')
    if (typeof loader?.entries !== 'function') return []
    const ids = []
    for (const entry of loader.entries()) {
      const id = entry?.options?.id
      if (typeof id === 'string' && id !== '' && entry?.fiber?.state === 2) ids.push(id)
    }
    return ids
  } catch {
    return []
  }
}

/**
 * 就地换掉插件代码。只用公开契约：reconcileProfile 做换，runExclusive 排队。
 * 服务不在、或换的过程中抛错，都退化成「已装好，等重启」，绝不让宿主崩。
 */
/**
 * 识别宿主 app-boot 的「条目没有激活」异常。
 *
 * DSH 0.3 的 hmr.reconcileProfile 在重组后若发现 required 或本次新失败的 Loader 条目，
 * 会抛出 `dsh: warning: N entries did not activate\n...`（message 带 `warning:` 前缀只是
 * activationDiagnostic 的固定格式，实际是抛错）。这类失败的性质是「包已经装好、
 * 个别插件条目在重载瞬间没起来」，和「插件本身加载失败」是两回事，必须分开报告。
 * 返回 null 表示不是这一类错误。
 */
function activationFailureOf(error) {
  const raw = String(error?.message ?? error ?? '')
  const head = /^(?:dsh:\s*)?warning:\s*(\d+)\s+entr(?:ies|y)\s+did\s+not\s+activate\b[^\n]*/iu.exec(raw)
  if (head === null) return null
  const count = Number(head[1])
  const lines = raw.split(/\r?\n/u).slice(1).map((line) => line.trim()).filter((line) => line !== '')
  const entries = []
  for (const line of lines) {
    // 形如 `rea-mcp (@deepseek-ai/dsh-mcp-client): failed to import: Error: ...`
    const m = /^([^\s(]+)\s+\(([^)]+)\)\s*:\s*(.+)$/u.exec(line)
    if (m !== null) entries.push({ id: m[1], name: m[2], detail: m[3] })
    else entries.push({ id: '', name: '', detail: line })
  }
  const names = entries.map((entry) => entry.id || entry.name).filter((item) => item !== '')
  return { count: Number.isFinite(count) && count > 0 ? count : entries.length, entries, names, text: raw }
}

async function hotApply(ctx, requiredBefore) {
  const hmr = serviceOf(ctx, 'hmr')
  if (hmr === null || typeof hmr.reconcileProfile !== 'function' || typeof hmr.runExclusive !== 'function') {
    return { status: 'unavailable', reason: { code: 'reloadUnavailable' } }
  }
  const context = transactionContext(hmr)
  const baseline = requiredBefore.filter((id) => id !== name)
  const inside = async () => hmr.reconcileProfile(baseline)
  const run = () => (context === null ? hmr.runExclusive(inside) : context.exit(() => hmr.runExclusive(inside)))
  let timedOut = false
  let timeoutTimer = null
  const timeout = new Promise((resolvePromise) => {
    // 这个定时器被 await 着，不能 unref：一旦没有别的句柄撑着事件循环，
    // unref 的定时器永远不会触发，Promise.race 就永远停在那儿。
    timeoutTimer = setTimeout(() => {
      timedOut = true
      resolvePromise(null)
    }, RELOAD_TIMEOUT_MS)
  })
  // 热重载遇到「条目未激活」时再试的次数与退避。宿主重新解析被 pnpm 提升过的依赖可能
  // 需要一次新的导入机会；但重试不是万能的，仍失败就如实报告并建议重启，不无限重试。
  const APPLY_RETRY_MAX = 1
  const APPLY_RETRY_DELAY_MS = 800
  let attempt = 0
  let inactive = null
  let inactiveTries = 0
  try {
    let result = null
    while (true) {
      try {
        result = await Promise.race([run(), timeout])
        if (timedOut) return { status: 'applying', reason: { code: 'reloadApplying' } }
        break
      } catch (error) {
        if (isNestedTransaction(error) && attempt < 9) {
          await new Promise((resolvePromise) => {
            setTimeout(resolvePromise, 250 * (attempt + 1))
          })
          if (timedOut) return { status: 'applying', reason: { code: 'reloadQueued' } }
          attempt += 1
          continue
        }
        const parsed = activationFailureOf(error)
        if (parsed !== null) {
          inactive = parsed
          inactiveTries += 1
          if (inactiveTries <= APPLY_RETRY_MAX && !timedOut) {
            writeLog('hotApplyRetry', [parsed.count, parsed.names.join('、')])
            await new Promise((resolvePromise) => { setTimeout(resolvePromise, APPLY_RETRY_DELAY_MS) })
            if (timedOut) return { status: 'applying', reason: { code: 'reloadApplying' } }
            continue
          }
          // 重试用尽：包已装好、只是个别条目没恢复，属于「需重启」而不是安装失败。
          // 原因里保留条目清单与首条细节；完整原文另放 errors，供日志与排查。
          return {
            status: 'restart',
            reason: {
              code: 'reloadInactive',
              args: [parsed.count, parsed.names.join('、'), oneLine(parsed.entries[0]?.detail ?? '', 240)],
            },
            warnings: [oneLine(parsed.text, 2000)],
            entries: parsed.entries.map((entry) => entry.id).filter((id) => id !== ''),
            attempts: inactiveTries,
          }
        }
        throw error
      }
    }
    const warnings = Array.isArray(result?.warnings) ? result.warnings.map((item) => oneLine(item, 300)) : []
    const pending = Array.isArray(result?.pending) ? result.pending : []
    const restartReason = typeof result?.restartReason === 'string' ? result.restartReason : null
    if (restartReason !== null) return { status: 'restart', reason: oneLine(restartReason, 400), warnings }
    // 0.3 的 reconcileProfile 还会返回「需要重启才能换掉的模块」（pending）：
    // 此时再报 done 就是谎报已热生效。宿主自己的插件管理也把 pending 当 restart。
    if (pending.length > 0) {
      const why = typeof pending[0]?.reason === 'string' ? pending[0].reason : 'module-comparison'
      return { status: 'restart', reason: { code: 'reloadPending', args: [why] }, warnings }
    }
    if (warnings.length > 0) return { status: 'blocked', reason: oneLine(warnings[0], 400), warnings }
    return { status: 'done', reason: { code: 'reloadDone' }, warnings }
  } catch (error) {
    return { status: 'failed', reason: oneLine(error?.message ?? error, 400) }
  } finally {
    // 成功路径上这个 180 秒的定时器原来一直挂着，热重载一次就多一个；
    // 清掉它，别让进程为一个没人要的 timeout 继续撑着。
    if (timeoutTimer !== null) clearTimeout(timeoutTimer)
  }
}
function beginningRun(mode, ctxRef, options = {}) {
  if (running !== null || repairing !== null) return null
  cancelRequested = false
  if (mode === 'update') setProgress({ phase: 'checking', index: 0, total: 0, name: '', line: '', startedAt: Date.now() })
  const promise = runCycle(mode, ctxRef, options).finally(() => {
    running = null
    cancelRequested = false
    clearProgress()
  })
  running = promise
  return promise
}

async function runCycle(mode, ctxRef, options = {}) {
  const settings = settingsOf(ctxRef.config)
  const only = Array.isArray(options.names) ? options.names.filter((item) => typeof item === 'string' && item !== '') : []
  // 「检查更新」要能绕过缓存：dist-tags 缓存 10 分钟，用户刚在别处发了新版时
  // 等 10 分钟才看见没有道理。
  if (options.fresh === true) {
    tagCache.clear()
    versionsCache.clear()
    manifestCache.clear()
  }
  const report = {
    status: 'done',
    startedAt: new Date().toISOString(),
    mode,
    checked: 0,
    updates: [],
    skipped: [],
    installed: [],
    // 镜像落后 / 兼容性拦下：声明在字面量里，push 时不会碰到 undefined。
    lagged: [],
    blocked: [],
    // 这一轮因为 maxPerCycle 被压到下一轮的条目：界面要能说清「还有几个」。
    deferred: [],
    reload: null,
    reason: '',
    snapshot: '',
  }
  try {
    const profileDir = profileDirOf(ctxRef.ctx)
    const profileName = basename(profileDir)
    let deps = dependencyList(profileDir, settings.exclude)
    // 只跑选中的那些：版本管理页的「升级选中」用它，别为了几个包重查整轮。
    // 选了子集时仍要报「这个 profile 一共有多少个插件」：日志里出现
    // 「检查 1 个插件」会让人以为插件变少了，其实是这一轮只看了选中的那个。
    const totalDeps = deps.length
    if (only.length > 0) deps = deps.filter((dep) => only.includes(dep.name))
    report.checked = totalDeps
    if (deps.length === 0) {
      report.reason = { code: 'noDeps' }
      return report
    }
    // 镜像落后 / 兼容性拦下的明细：这一轮结束后写进 lastRun，界面按名字展示。
    const lagged = []
    const blocked = []
    const collectors = { lagged, blocked }
    for (let i = 0; i < deps.length; i += FETCH_CONCURRENCY) {
      if (cancelRequested) break
      // 每批之间让出一次事件循环：同步读 package.json 和结果合批都在主线程上，
      // 一口气跑完 24 个包会让界面掉帧。setImmediate 只让一次，代价可以忽略。
      if (i > 0) await new Promise((settle) => setImmediate(settle))
      const batch = deps.slice(i, i + FETCH_CONCURRENCY)
      const answers = await Promise.all(batch.map(async (dep) => {
        if (cancelRequested) return null
        return scanDependencyCandidate(profileDir, dep, settings, options?.fresh === true, collectors)
      }))
      const split = splitAnswers(answers)
      report.updates.push(...split.updates)
      report.skipped.push(...split.skipped)
    }
    report.lagged = lagged
    report.blocked = blocked
    writeLog('checked', [report.checked, report.updates.length])
    // 扫描阶段被取消：立刻结束这一轮，不进入安装，也不把「已取消」写成「没有更新」。
    if (cancelRequested) {
      report.status = 'cancelled'
      report.reload = { status: 'skipped', reason: { code: 'runCancelledScan' } }
      report.reason = { code: 'runCancelledScan' }
      return report
    }
    if (report.updates.length === 0) {
      report.reason = { code: 'noUpdates' }
      return report
    }
    // 单轮上限：装包会一直占着 pnpm 锁，一轮装 20 个能把 profile 占住几十分钟。
    // 超出部分留在 updates 里，下一轮接着装——「发现」和「这一轮装到哪」是两件事。
    const overCap = settings.maxPerCycle > 0 ? report.updates.length - settings.maxPerCycle : 0
    if (overCap > 0) {
      // 被截掉的不能直接丢：它们仍然是「可更新」，只是排到下一轮。
      // 丢掉会让界面上的「可升级」凭空少几个，用户只能翻日志猜。
      report.deferred = report.updates.slice(settings.maxPerCycle).map((item) => ({ name: item.name, from: item.current ?? '', to: item.target }))
      report.updates = report.updates.slice(0, settings.maxPerCycle)
      writeLog('capped', [settings.maxPerCycle, overCap])
    }
    // 手动「一键升级」传 force：用户当场点了装，就不该被「自动安装」这个开关挡住——
    // 那个开关管的是定时轮次，不是人按下的按钮。
    if (mode === 'check' || (!settings.autoApply && options.force !== true)) {
      report.reason = { code: 'checkOnly' }
      return report
    }
    // 空闲门槛：装包会常驻占住 pnpm 并让界面变卡，换代码会把子任务中止。
    // 只有 update 且真的有事可做时才检查——check 模式什么都没装，打断不了任何人。
    if (settings.idleOnly) {
      // sessionIdleMinutes=0 表示不看会话写入，只保留「有子任务在跑」这一条。
      const idleWindow = settings.sessionIdleMinutes
      const why = activityReasons(ctxRef.ctx, new Date(), idleWindow)
      if (why.length > 0) {
        report.status = 'blocked'
        report.reason = { code: 'gated', args: [why] }
        // 同一个原因在短时间内重复出现时只写一条：界面上「上一轮」本来就是覆盖写的，
        // 而日志会被刷成几十行一样的内容（实测 9 秒内 18 次）。
        // 只有原因变化、或距上次记录超过 10 分钟才再写一条。
        const stamp = JSON.stringify(why)
        const nowMs = Date.now()
        if (stamp !== lastGateStamp || nowMs - lastGateAt > GATE_LOG_INTERVAL_MS) {
          lastGateStamp = stamp
          lastGateAt = nowMs
          writeLog('skipInstall', [why])
        }
        return report
      }
      // 放行了就清掉记忆，下次再被挡住时能立刻看到一条新的。
      lastGateStamp = ''
    }
    const runner = cliRunner()
    if (runner === null) {
      report.status = 'failed'
      report.reason = { code: 'noCli' }
      return report
    }
    // 进程内的 running 管得住自己的两轮，管不住别的进程；pnpm 的锁是按 profile 算的。
    const lock = takeProfileLock(profileDir, new Date())
    if (!lock.ok) {
      report.status = 'blocked'
      report.reason = lock.reason
      writeLog('skipInstall', [lock.reason])
      return report
    }
    try {
      // 动手之前留个现场。装失败了至少有东西可查，而不是只剩日志。
      const snapshot = snapshotProfile(profileDir, new Date())
      if (snapshot !== null) {
        report.snapshot = snapshot.dir
        writeLog('snapshotTaken', [snapshot.dir, snapshot.files])
      }
      return await applyUpdates(ctxRef, report, settings, runner, profileDir, profileName)
    } finally {
      releaseProfileLock(lock)
    }
  } catch (error) {
    report.status = 'failed'
    report.reason = { code: 'raw', args: [oneLine(error?.message ?? error, 400)] }
    writeLog('cycleFailed', [report.reason])
    return report
  } finally {
    report.finishedAt = new Date().toISOString()
    lastRun = {
      status: report.status,
      at: report.finishedAt,
      checked: report.checked,
      // 这一轮「镜像落后」与「兼容性拦下」的明细：界面要能指着名字说清为什么。
      lagged: Array.isArray(report.lagged) ? report.lagged : [],
      blocked: Array.isArray(report.blocked) ? report.blocked : [],
      deferred: Array.isArray(report.deferred) ? report.deferred : [],
      // 结构化存：界面要分开排「包名」和「版本」，句子做不到。
      updates: report.updates.map((item) => ({ name: item.name, from: item.current ?? '', to: item.target, tag: typeof item.tag === 'string' ? item.tag : '' })),
      installed: report.installed.map((item) => item.name + '@' + item.version + (item.ok ? '' : ' !failed')),
      reload: report.reload?.status ?? 'none',
      // 热生效未完成且原因是「个别条目没恢复」时，单独存下条目清单，界面与后续排查都能用。
      reloadInactive: report.reload?.inactive ?? null,
      reason: report.reason,
      snapshot: report.snapshot,
    }
    saveLastRun(lastRun)
  }
}

/** 真正去装的那一段；从 runCycle 里拆出来，好让锁的释放有明确的 finally。 */
async function applyUpdates(ctxRef, report, settings, runner, profileDir, profileName) {
  // 安装与换代码。锁由外层 runCycle 持有并在 finally 里释放，
  // 所以这里只管把包一个个装上、最后换一次代码，不碰锁。
  {
    const requiredBefore = activeEntryIds(ctxRef.ctx)
    // 自身放到最后：换掉自身之后，这一轮剩下的代码就来自旧模块了。
    const ordered = report.updates.slice().sort((a, b) => (a.name === name ? 1 : b.name === name ? -1 : 0))
    const total = ordered.length
    // GitHub Release 来源的包各自要下载+SHA256 校验，不能塞进 registry 的合并 pnpm 命令里。
    const registryOrdered = ordered.filter((item) => !(item.source === 'github' && item.github))
    const githubOrdered = ordered.filter((item) => item.source === 'github' && item.github)
    let progressDone = 0
    let githubPrecheckFailed = false
    const recordOutcome = (update, outcome) => {
      const policy = outcome.policy ?? null
      report.installed.push(outcome)
      writeLog('install', [update.name, update.target, outcome.ok === true, outcome.detail ?? ''])
      if (outcome.cancelled === true) {
        report.cancelled = (report.cancelled ?? 0) + 1
        writeLog('runCancelledInstall', [update.name, outcome.ok === true])
      }
      if (outcome.ok) {
        clearFailure(update.name, update.target)
        appendHistory({
          at: new Date().toISOString(),
          name: update.name,
          from: update.current,
          to: update.target,
          tag: update.tag,
          profile: profileName,
          fromSpec: typeof update.fromSpec === 'string' && update.fromSpec !== '' ? update.fromSpec : undefined,
          rolledBack: false,
        })
      } else if (outcome.cancelled === true) {
        // 取消导致未装上：已记取消，不记失败抑制。
      } else if (outcome.vanished === true) {
        writeLog('vanishedBlocked', [update.name, outcome.restored === true])
        report.blocked.push({
          name: update.name,
          target: update.target,
          need: '',
          dsh: '',
          from: outcome.restored === true ? 'restored' : 'broken',
        })
        if (outcome.restored !== true) {
          report.status = 'failed'
          report.reason = { code: 'vanishedBroken', args: [update.name] }
        }
      } else if (outcome.busy === true) {
        writeLog('skippedBusy', [update.name])
        report.skipped.push({ name: update.name, current: update.current, target: update.target, why: { code: 'skippedBusy', args: [1] } })
      } else if (policy !== null) {
        writeLog('installTooNew', [update.name, update.target, policy.readyAt ?? ''])
        noteFailure(update.name, update.target, policy.readyAt ?? '')
        // 策略拒绝时 pnpm 已经把 pin 与锁文件改脏了；只在整批都没成功时整份还原，避免把已成功的新版 pin 退回去。
        if (!report.installed.some((row) => row.ok === true)) restoreManifests(profileDir, report.snapshot)
        report.skipped.push({
          name: update.name,
          current: update.current,
          target: update.target,
          why: { code: 'tooNew', args: [String(policy.readyAt ?? '').slice(0, 16).replace('T', ' ')] },
        })
      } else {
        noteFailure(update.name, update.target)
      }
    }
    // 先试一次合并安装：多个包合成一条 pnpm 命令，依赖树只解析一次。
    // 返回 null（单包、有自身、目录被占）就退回下面的逐包路径，行为与旧版一致。
    const batchTargets = registryOrdered.map((update) => ({ name: update.name, version: update.target }))
    let batchDone = false
    if (batchTargets.length > 1 && cancelRequested) {
      report.status = 'cancelled'
      report.reload = { status: 'skipped', reason: { code: 'runCancelledScan' } }
      report.reason = { code: 'runCancelledScan' }
      return report
    }
    if (batchTargets.length > 1) {
      setProgress({ phase: 'installing', index: batchTargets.length, total, name: '', line: '', startedAt: progress?.startedAt ?? Date.now() })
      writeLog('installingBatch', [batchTargets.length, batchTargets.map((item) => item.name).join('、')])
      // 慢装提示按整轮计时：合并后一个 pnpm 进程跑完所有包，没有逐包边界，
      // 再按包各报一次只会刷屏。
      const batchSlow = setTimeout(() => {
        writeLog('installTimeoutBatch', [batchTargets.length, Math.round(INSTALL_SLOW_MS / 60000)])
      }, INSTALL_SLOW_MS)
      batchSlow.unref?.()
      let batchOutcomes = null
      try {
        batchOutcomes = await installBatch(runner, profileName, profileDir, batchTargets, settings.registry, settings)
      } finally {
        clearTimeout(batchSlow)
      }
      if (batchOutcomes !== null) {
        batchDone = true
        progressDone = batchTargets.length
        for (const outcome of batchOutcomes) {
          const update = registryOrdered.find((item) => item.name === outcome.name)
          if (update === undefined) continue
          recordOutcome(update, outcome)
        }
      }
    }
    if (!batchDone) {
      for (let i = 0; i < registryOrdered.length; i += 1) {
        if (cancelRequested) break
        const update = registryOrdered[i]
        progressDone += 1
        setProgress({ phase: 'installing', index: progressDone, total, name: update.name, line: '', startedAt: Date.now() })
        writeLog('installing', [progressDone, total, update.name])
        const slowTimer = setTimeout(() => {
          writeLog('installTimeout', [update.name, Math.round(INSTALL_SLOW_MS / 60000)])
        }, INSTALL_SLOW_MS)
        slowTimer.unref?.()
        let outcome
        try {
          outcome = await installOne(runner, profileName, profileDir, update.name, update.target, settings.registry, settings)
        } finally {
          clearTimeout(slowTimer)
        }
        recordOutcome(update, outcome)
      }
    }
    // GitHub Release 源：逐个先下载校验，再交给宿主 plugin add 本地 tgz 安装。
    // 注意放在 if (!batchDone) 外面：registry 合并安装成功时，GitHub 更新这一轮也必须装上。
    for (const update of githubOrdered) {
      if (cancelRequested) break
      progressDone += 1
      setProgress({ phase: 'installing', index: progressDone, total, name: update.name, line: '', startedAt: Date.now() })
      writeLog('installing', [progressDone, total, update.name])
      const slowTimer = setTimeout(() => {
        writeLog('installTimeout', [update.name, Math.round(INSTALL_SLOW_MS / 60000)])
      }, INSTALL_SLOW_MS)
      slowTimer.unref?.()
      let outcome = null
      try {
        const prepared = await prepareGithubTarball(update, settings, profileDir)
        if (!prepared.ok) {
          githubPrecheckFailed = true
          writeLog('installPrecheckFailed', [update.name, prepared.reason])
          report.skipped.push({ name: update.name, current: update.current, target: update.target, why: prepared.reason })
        } else {
          writeLog('githubTarballReady', [update.name, update.target, prepared.cached === true])
          outcome = await installOne(runner, profileName, profileDir, update.name, update.target, settings.registry, settings, update.name + '@' + prepared.depSpec)
        }
      } catch (error) {
        githubPrecheckFailed = true
        const reason = { code: 'githubDownloadFailed', args: [update.github?.assetName ?? update.name, oneLine(error?.message ?? error, 160)] }
        writeLog('installPrecheckFailed', [update.name, reason])
        report.skipped.push({ name: update.name, current: update.current, target: update.target, why: reason })
      } finally {
        clearTimeout(slowTimer)
      }
      if (outcome !== null) recordOutcome(update, outcome)
    }
    const cancelledDuringInstall = cancelRequested === true
    const okCount = report.installed.filter((item) => item.ok).length
    if (cancelledDuringInstall) {
      report.status = okCount > 0 ? 'partial' : 'cancelled'
      report.reload = { status: 'skipped', reason: { code: 'runCancelled' } }
      report.reason = { code: 'runCancelled', args: [okCount] }
      writeLog('cycle', [report.mode, report.status, report.reason])
      return report
    }
    setProgress({ phase: 'applying', index: total, total, name: '', line: '', startedAt: Date.now() })
    if (okCount === 0) {
      report.status = 'failed'
      report.reason = githubPrecheckFailed && report.skipped.length > 0
        ? { code: 'allPrecheckSkipped', args: [report.skipped.length, report.skipped[0].why] }
        : { code: 'noneInstalled' }
      return report
    }
    if (!settings.hotReload) {
      report.reload = { status: 'skipped', reason: { code: 'reloadOff' } }
      report.reason = { code: 'installedRestart', args: [okCount] }
      return report
    }
    // 装完之后再确认一次：安装可能耗时几分钟，期间可能有人开了子任务。
    // 这里只看子任务，不看会话写入——换代码不会打断正在打字的用户，
    // 但会因为「刚有写入」就放弃热生效，让装好的东西白等一次重启。
    if (settings.idleOnly && runningSubagents(ctxRef.ctx).length > 0) {
      report.reload = { status: 'cancelled', reason: { code: 'reloadCancelled' } }
      report.reason = { code: 'installedNoHot', args: [okCount] }
      return report
    }
    report.reload = await hotApply(ctxRef.ctx, requiredBefore)
    // 就地生效没有完全成功但新版本已全部写入磁盘：单独记录，原因写清楚是哪几个条目没恢复，
    // 不要把「已安装 4 个」报成「安装失败」。
    if (report.reload.status === 'restart' && report.reload.reason?.code === 'reloadInactive') {
      const parsed = report.reload.reason
      writeLog('hotApplyInactive', [report.reload.reason.args?.[0] ?? '?', report.reload.reason.args?.[1] ?? '', oneLine(report.reload.warnings?.[0] ?? '', 2000)])
      report.reload.inactive = { count: parsed.args?.[0] ?? 0, names: parsed.args?.[1] ?? '', entries: report.reload.entries ?? [] }
    }
    writeLog('hotApply', [report.reload.status, report.reload.reason ?? ''])
    report.reason = { code: 'installedWith', args: [okCount, report.reload.reason] }
    if (report.reload.status === 'failed') report.status = 'failed'
    else if (report.reload.status === 'blocked' || report.reload.status === 'restart') report.status = 'partial'
    return report
  }
}
/**
 * 挑出可以回滚的那一条记录。
 *
 * 「哪条已经被回滚过」不靠改标志位，而是从回滚记录反推：只要存在一条更晚的
 * 回滚记录、把同一个包退回了这条的旧版本，这条就算用掉了。这样即使写历史失败，
 * 同一个操作也不可能被重放——之前用可变标志位就踩过这个坑，第二次回滚
 * 又摸回原始更新行，等于降级可以无限重复。
 */
function pickRollbackTarget(rows, entryName) {
  const rollbacks = rows.filter((item) => item?.tag === 'rollback')
  for (const item of rows) {
    if (item?.name !== entryName) continue
    if (item.tag === 'rollback') continue
    if (item.rolledBack === true) continue
    if (typeof item.from !== 'string' || typeof item.to !== 'string') continue
    // from 必须是真版本号。从备份恢复写的那条历史是 from:'backup'、tag:'restore'——
    // 它没有「之前的版本」可退，restoreBackup 的 from 只是个来源标记。
    // 不拦住就会拿字面量 'backup' 去 pnpm install，日志里那次
    // 「The latest release is 0.9.97」就是这么来的：dsh-free-search@backup 不存在。
    if (parseVersion(item.from) === null) continue
    if (parseVersion(item.to) === null) continue
    // 只有「更晚发生的、把这个版本退回去的」回滚才算消费了这条更新。
    // 光看 (包名, 版本对) 会误伤：同一对版本后来又更新过一次时，
    // 上一次的回滚记录会把新的那条也判成已经用掉。
    const stamp = String(item.at ?? '')
    const used = rollbacks.some((rb) =>
      rb.name === item.name &&
      rb.from === item.to &&
      rb.to === item.from &&
      String(rb.at ?? '') > stamp,
    )
    if (used) continue
    return item
  }
  return undefined
}

/**
 * 回滚到某一次更新之前的版本。
 *
 * 只允许回滚「本插件自己装上去的那一次」：from 必须是历史上记下来的旧版本，
 * 否则就成了任意版本降级出口，风险比自动更新本身还大。
 */
async function rollbackOne(ctxRef, entryName) {
  const settings = settingsOf(ctxRef.config)
  const rows = readHistory()
  const row = pickRollbackTarget(rows, entryName)
  if (row === undefined) return { ok: false, reason: { code: 'rollbackNoRecord', args: [entryName] } }
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = basename(profileDir)
  // 回滚同样是把包换成一个别的版本：那个旧版本声明的 engines.dsh 可能不满足当前宿主。
  // 不先问一句，宿主的闸门会在 bundle 已经卸下之后才拒绝，留下一半装的状态——
  // 和切版本踩的是同一个坑，所以走同一条预检。
  const rowSpec = typeof row.fromSpec === 'string' ? row.fromSpec : ''
  const localArg = localTgzInstallArg(profileDir, rowSpec, row.name)
  if (localArg === '' && isTgzSpec(rowSpec)) {
    // 原 tgz 已不在本地（例如缓存过期被清）：优先从 GitHub Release 重新取回同一版本的原包装回，
    // 绝不静默退回 npm——npm 上的同名包不一定是同一份构建。
    const fetchedSpec = await fetchOriginalGithubSpec(ctxRef, profileDir, row.name, row.from, settings)
    if (fetchedSpec !== null) {
      const runner = cliRunner()
      if (runner === null) return { ok: false, reason: { code: 'noCli' } }
      const lock = takeProfileLock(profileDir, new Date())
      if (!lock.ok) return { ok: false, reason: lock.reason }
      try {
        const outcome = await installOne(runner, profileName, profileDir, row.name, row.from, settings.registry, settings, fetchedSpec)
        if (!outcome.ok) return { ok: false, reason: outcome.detail ?? '' }
      } finally {
        releaseProfileLock(lock)
      }
      writeLog('rollback', [row.name, row.from, row.to, true, 'github refetch'])
      const reload = await recordRollbackSuccess(row, profileName, settings, ctxRef)
      return { ok: true, name: row.name, to: row.from, reload: reload.status }
    }
    return { ok: false, reason: { code: 'localTgzMissing', args: [row.name, rowSpec] } }
  }
  if (localArg !== '') {
    // 旧版来自本地 tgz：回滚直接装回原 tgz，不走 npm（npm 上可能根本没有这一版）。
    // 预检直接读 tgz 里的 engines.dsh，理由与 npm 预检一致（避免先卸后拒）。
    const tgzPath = filePathFromSpec(profileDir, rowSpec)
    const verify = tgzPath !== null
      ? await verifyTarballManifest(tgzPath, row.name, row.from, settings)
      : { ok: false, reason: { code: 'githubSourceMismatch', args: [row.name] } }
    if (!verify.ok) {
      writeLog('installPrecheckFailed', [row.name, verify.reason])
      return { ok: false, reason: verify.reason }
    }
  } else {
    const compat = await compatOf(row.name, row.from, settings.registry)
    if (compat !== null && !compat.ok) {
      writeLog('rollbackBlocked', [row.name, row.from, compat.range, compat.dsh])
      return { ok: false, reason: { code: 'compatBlocked', args: [row.from, compat.range, compat.dsh] } }
    }
  }
  const runner = cliRunner()
  if (runner === null) return { ok: false, reason: { code: 'noCli' } }
  // 回滚也是一次 pnpm 安装，和定时轮次抢同一把 profile 锁。
  // 拿不到就明确告诉用户「有别的进程在装」，而不是让两个 pnpm 撞锁报 EPERM。
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, reason: lock.reason }
  let outcome
  try {
    outcome = await installOne(runner, profileName, profileDir, row.name, row.from, settings.registry, settings, localArg)
  } finally {
    releaseProfileLock(lock)
  }
  writeLog('rollback', [row.name, row.from, row.to, outcome.ok === true, outcome.detail ?? ''])
  if (!outcome.ok) return { ok: false, reason: outcome.detail }
  const reload = await recordRollbackSuccess(row, profileName, settings, ctxRef)
  return { ok: true, name: row.name, to: row.from, reload: reload.status }
}

async function fetchOriginalGithubSpec(ctxRef, profileDir, pkgName, version, settings) {
  try {
    const gh = resolveGithubTargetByVersion(profileDir, pkgName, version, settings, true)
    const meta = gh && typeof gh.then === 'function' ? await gh : gh
    if (meta === null || meta === undefined) return null
    const prepared = await prepareGithubTarball(
      { name: pkgName, target: version, github: meta },
      settings,
      profileDir,
    )
    return prepared.ok === true ? prepared.depSpec : null
  } catch {
    return null
  }
}

async function recordRollbackSuccess(row, profileName, settings, ctxRef) {
  const rowSpec = typeof row.fromSpec === 'string' ? row.fromSpec : ''
  const next = readHistory().slice()
  next.unshift({
    at: new Date().toISOString(),
    name: row.name,
    from: row.to,
    to: row.from,
    tag: 'rollback',
    profile: profileName,
    fromSpec: rowSpec !== '' ? rowSpec : undefined,
    rolledBack: true,
  })
  saveHistory(next)
  let reload = { status: 'skipped', reason: { code: 'rollbackRestart' } }
  if (settings.hotReload) reload = await hotApply(ctxRef.ctx, [])
  return reload
}

/* ── 一键兼容修复 ──────────────────────────────────────────────────────
 *
 * 只处理「已选且被当前宿主判为版本不兼容」的 bundle：
 *  - 本地 link:/file: 插件：只修声明（engines.dsh 或过旧的 DSH peer 范围），
 *    不碰业务代码；检测到旧式 remote.<ns> 注入时归为需人工/上游迁移；
 *    写入前备份，原子替换，热重载后必须由宿主原生 pluginManager/loader
 *    回读确认目标条目真的 active，否则回滚。
 *  - registry 插件：不原地改 node_modules；从 registry 选择一个非弃用、
 *    正式版、对当前宿主兼容的已发布版本，用现有 dsh plugin add 通道换装，
 *    备份旧包与 profile 清单，失败/验证不通过时离线恢复并回滚。
 *  - 绝不自动授予 allow-version 风险豁免；那只是接受风险，不是修复。
 *  - 与自动更新/切版本/卸载共用 profile 锁和进程内互斥，不与 HMR 事务嵌套。
 */
const REPAIR_TTL_MS = 15 * 1000

function repairRoot() {
  // 与按包备份根分离：即使用户把 backupRoot 指向别处，修复备份也不会被 listBackups 当成旧包备份。
  return join(dataHome(), 'aupdate-repairs')
}

function repairRecordDir(id) {
  return join(repairRoot(), id)
}

function repairLastPath() {
  return join(repairRoot(), 'last.json')
}

function sha256Of(value) {
  return createHash('sha256').update(value).digest('hex')
}

function sha256File(file) {
  try {
    return sha256Of(readFileSync(file))
  } catch {
    return null
  }
}

function repairTreeDigest(root) {
  const entries = []
  const walk = (dir, rel) => {
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const abs = join(dir, item.name)
      const r = rel ? rel + '/' + item.name : item.name
      if (item.isDirectory()) walk(abs, r)
      else if (item.isFile()) entries.push([r, sha256File(abs)])
    }
  }
  try { walk(root, ''); return sha256Of(JSON.stringify(entries)) } catch { return null }
}

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {}
}

function renameWithRetry(from, to) {
  let lastError = null
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      lastError = error
      if (!['EACCES', 'EBUSY', 'EPERM'].includes(error?.code)) throw error
      sleepSync(20 * (attempt + 1))
    }
  }
  throw lastError ?? new Error('rename failed')
}

/** 同目录临时文件写完后原子替换目标条目；不会原地写共享 inode/硬链接。 */
function atomicReplaceFile(file, data, mode) {
  const dir = dirname(file)
  mkdirSync(dir, { recursive: true })
  const temp = join(dir, '.' + basename(file) + '.aupdate-repair-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.tmp')
  try {
    const options = { flag: 'wx' }
    if (typeof mode === 'number' && mode > 0) options.mode = mode
    writeFileSync(temp, data, options)
    renameWithRetry(temp, file)
  } catch (error) {
    try { rmSync(temp, { force: true }) } catch {}
    throw error
  }
}

function atomicWriteJson(file, value) {
  atomicReplaceFile(file, Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8'))
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function repairLangOf(lang) {
  return lang === 'en' ? 'en' : 'zh'
}

function repairProfileName(ctx, profileDir) {
  const context = serviceOf(ctx, 'profileContext')
  const fromContext = propOf(context, 'name')
  if (typeof fromContext === 'string' && fromContext.trim() !== '') return fromContext.trim()
  return basename(profileDir) || 'desktop'
}

function dshPluginCommand(profileName, ...args) {
  return ['dsh', 'plugin', '--profile', profileName, ...args].join(' ')
}

function repairStrings(lang) {
  const zh = repairLangOf(lang) !== 'en'
  return {
    busy: zh ? '已有兼容修复或更新任务在进行，请稍候' : 'A compatibility repair or update is already running; try again shortly',
    planning: zh ? '正在生成修复计划' : 'Building the repair plan',
    backingUp: zh ? '正在备份原始文件' : 'Backing up original files',
    repairing: zh ? '正在修复' : 'Repairing',
    installing: zh ? '正在换装兼容版本' : 'Installing a compatible version',
    reloading: zh ? '正在让宿主重新加载' : 'Reloading through the host',
    verifying: zh ? '正在回读运行时激活状态' : 'Verifying live activation',
    rollingBack: zh ? '正在回滚' : 'Rolling back',
    busyLock: zh ? '另一个进程正占用此 profile 的安装锁，请稍后再试' : 'Another process holds this profile install lock; try again later',
    badId: zh ? '修复记录编号不合法' : 'Invalid repair record id',
    noRecord: zh ? '找不到这次修复记录' : 'Repair record not found',
    noRollback: zh ? '这次修复没有可回滚的内容' : 'This repair has nothing to roll back',
    rolledBack: zh ? '已回滚上次修复并恢复原始文件' : 'The previous repair was rolled back and original files restored',
    rollbackPartial: zh ? '部分内容未能回滚，请查看明细' : 'Some changes could not be rolled back; see details',
    noAuto: zh ? '没有可自动修复的插件' : 'No plugin can be repaired automatically',
    failed: zh ? '兼容修复失败' : 'Compatibility repair failed',
    noop: zh ? '没有需要修复的版本不兼容插件' : 'No selected plugin is rejected for version incompatibility',
  }
}

function repairOutcomeText(outcome, lang, verified = true) {
  const zh = repairLangOf(lang) !== 'en'
  switch (outcome) {
    case 'repaired': return verified ? (zh ? '已修复并生效' : 'Repaired and active') : (zh ? '已修复，等待验证' : 'Repaired; activation not verified')
    case 'restart': return zh ? '已修复，需重启 DSH 后生效' : 'Repaired; restart DSH to activate'
    case 'rolled-back': return zh ? '未成功，已回滚' : 'Not applied; rolled back'
    case 'failed': return zh ? '修复失败' : 'Repair failed'
    case 'manual': return zh ? '需手动或上游修复' : 'Needs manual or upstream repair'
    case 'skipped': return zh ? '已跳过' : 'Skipped'
    default: return String(outcome ?? '')
  }
}

function repairStatusText(status, lang, verified = true) {
  const zh = repairLangOf(lang) !== 'en'
  switch (status) {
    case 'repaired': return verified ? (zh ? '修复完成，已验证生效' : 'Repair complete; activation verified') : (zh ? '修复已写入磁盘，激活尚未验证' : 'Repair saved; activation not verified')
    case 'restart': return zh ? '修复已写入磁盘，需要重启 DSH 后生效' : 'Repair saved; restart DSH to activate'
    case 'partial': return zh ? '部分完成：有项目需要重启、失败或仍需手动处理' : 'Partly complete: some items need a restart, failed, or still need manual work'
    case 'rolled-back': return zh ? '未生效，已恢复原状' : 'Not applied; original state restored'
    case 'failed': return zh ? '修复失败' : 'Repair failed'
    case 'noop': return zh ? '无需修复' : 'Nothing to repair'
    case 'locked': return zh ? '安装锁被占用，未修改' : 'Install lock busy; nothing changed'
    case 'busy': return zh ? '已有任务在进行' : 'Another task is running'
    default: return String(status ?? '')
  }
}

function repairRequirementsText(manifest, nativeIssue) {
  const need = manifest !== null && manifest !== undefined ? dshRequirementOf(manifest) : null
  if (need !== null && typeof need.range === 'string' && need.range !== '') return need.range
  const req = nativeIssue?.requirements
  if (isPlainObject(req)) {
    const parts = Object.entries(req).map(([key, value]) => key + '=' + String(value))
    if (parts.length > 0) return parts.join('; ')
  }
  return ''
}

/**
 * 计算把声明修正为当前宿主可用所需的最小改动；只返回计划，不写盘。
 * 宿主闸门规则：engines.dsh 存在时独占；否则检查所有 @deepseek-ai/dsh(-*) peer。
 */
function planManifestRepair(manifest, host) {
  if (!isPlainObject(manifest)) return { ok: false, code: 'invalidManifest' }
  if (typeof host !== 'string' || parseVersion(host) === null) return { ok: false, code: 'hostUnknown' }
  const currentHost = host.trim().replace(/^v/iu, '')
  const need = dshRequirementOf(manifest)
  if (need === null) return { ok: false, code: 'noRequirement' }
  const verdict = dshRequirementOk(need, host)
  if (verdict === true) return { ok: false, code: 'alreadyCompatible' }
  if (verdict === null) return { ok: false, code: 'hostUnknown' }
  const range = '^' + currentHost
  const next = JSON.parse(JSON.stringify(manifest))
  const changed = []
  let beforeRange = ''
  let reasonCode = ''
  if (need.from === 'engines.dsh') {
    if (!isPlainObject(manifest.engines) || typeof manifest.engines.dsh !== 'string') return { ok: false, code: 'invalidDeclaration' }
    const oldRange = manifest.engines.dsh.trim()
    if (oldRange === '' || semverParseRange(oldRange) === null) return { ok: false, code: 'invalidDeclaration' }
    beforeRange = oldRange
    next.engines = { ...manifest.engines, dsh: range }
    changed.push('engines.dsh')
    reasonCode = 'staleEngines'
  } else {
    const reqs = Array.isArray(need.requirements) ? need.requirements : []
    if (reqs.length === 0 || !isPlainObject(manifest.peerDependencies)) return { ok: false, code: 'invalidDeclaration' }
    const beforeParts = []
    for (const req of reqs) {
      if (req.workspace === true) continue
      if (req.invalid === true) return { ok: false, code: 'invalidDeclaration' }
      const key = typeof req.from === 'string' && req.from.startsWith('peer ') ? req.from.slice(5) : ''
      if (key === '' || typeof manifest.peerDependencies[key] !== 'string') return { ok: false, code: 'invalidDeclaration' }
      const oldRange = manifest.peerDependencies[key].trim()
      if (oldRange === '' || semverParseRange(oldRange) === null) return { ok: false, code: 'invalidDeclaration' }
      beforeParts.push(key + ': ' + oldRange)
      if (!satisfiesRange(oldRange, host)) {
        next.peerDependencies[key] = range
        changed.push('peerDependencies.' + key)
      }
    }
    if (changed.length === 0) return { ok: false, code: 'invalidDeclaration' }
    beforeRange = beforeParts.join('; ')
    reasonCode = 'stalePeers'
  }
  if (dshRequirementOk(dshRequirementOf(next), host) !== true) return { ok: false, code: 'unrepairableRange' }
  return {
    ok: true,
    manifest: next,
    changed,
    range,
    beforeRange,
    afterRange: range,
    reasonCode,
  }
}

/** 扫描本地插件里旧式 remote.<namespace> 字符串；发现即归人工/上游迁移，不自动改代码。 */
function scanLegacyRemote(rootDir) {
  const hits = []
  const skipDirs = new Set(['node_modules', '.git', '.hg', '.svn', 'tests', 'test', '__tests__', 'coverage', '.cache'])
  const seen = new Set()
  let visited = 0
  let bytes = 0
  const walk = (dir, depth) => {
    if (depth > 8 || visited >= 2000 || bytes > 12 * 1024 * 1024) return
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (visited >= 2000 || bytes > 12 * 1024 * 1024) return
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue
        walk(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      if (!/\.[cm]?[jt]sx?$/iu.test(entry.name) || /\.d\.[cm]?ts$/iu.test(entry.name)) continue
      let info
      try { info = statSync(full) } catch { continue }
      if (info.size > 2 * 1024 * 1024) continue
      visited += 1
      bytes += info.size
      let text
      try { text = readFileSync(full, 'utf8') } catch { continue }
      const lines = text.split(/\r?\n/u)
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        if (!line.includes('remote.')) continue
        const re = /(['"])(remote\.[A-Za-z_$][\w$]*)\1|\b(remote\.(?:pluginManager|pluginMarket|session|sessions|connection|tools|agents|webServer|slots|modelDirectories|models|connector|connectors|skill|skills|schedule|jobs|files|dialog|notification|workspace|terminal|preview|authentication|account|account|remote|fileUpload|resources|shortcuts|locale|commands|layout|theme|chat|settings|plugins))\b/g
        let match
        while ((match = re.exec(line)) !== null) {
          const pattern = match[2] ?? match[3]
          const file = relative(rootDir, full).replace(/\\/gu, '/')
          const key = file + ':' + (i + 1) + ':' + pattern
          if (seen.has(key)) continue
          seen.add(key)
          hits.push({ file, line: i + 1, pattern })
          if (hits.length >= 20) return
        }
      }
    }
  }
  try { walk(rootDir, 0) } catch {}
  return hits
}

function resolveLocalDir(profileDir, spec) {
  const raw = String(spec ?? '').replace(/^(?:link|file):/iu, '').trim()
  if (raw === '') return null
  const abs = isAbsolute(raw) ? raw : resolve(profileDir, raw)
  try { return existsSync(abs) ? realpathSync(abs) : null } catch { return null }
}


function repairHostVersion(ctx, fallback = null) {
  const context = serviceOf(ctx, 'profileContext')
  const runtime = propOf(context, 'runtimeVersion')
  if (typeof runtime === 'string' && parseVersion(runtime) !== null) return runtime.trim()
  const detected = dshVersion()
  if (detected !== null && parseVersion(detected) !== null) return detected
  if (typeof fallback === 'string' && parseVersion(fallback) !== null) return fallback.trim()
  return null
}

function repairPlanTexts(lang, code, params = {}) {
  const zh = repairLangOf(lang) !== 'en'
  switch (code) {
    case 'staleEngines':
      return {
        reason: zh ? '仅声明范围过旧：engines.dsh 不包含当前宿主' : 'Declaration is stale: engines.dsh excludes the current host',
        detail: zh
          ? `engines.dsh 由 ${params.before} 修正为 ${params.after}；不改代码与用户配置。`
          : `engines.dsh changes from ${params.before} to ${params.after}; code and user configuration are untouched.`,
        advice: zh ? '点击一键修复后由宿主热重载并回读激活状态；未激活会自动回滚。' : 'One-click repair reloads through the host and verifies activation; it rolls back if the entry does not activate.',
      }
    case 'stalePeers':
      return {
        reason: zh ? '仅声明范围过旧：DSH peer 依赖不包含当前宿主' : 'Declaration is stale: DSH peer dependencies exclude the current host',
        detail: zh
          ? `修正过旧的 DSH peer 范围（${params.before} → ${params.after}）；其它 peer 与 engines 保持不变。`
          : `Outdated DSH peer ranges are updated (${params.before} → ${params.after}); other peers and engines stay unchanged.`,
        advice: zh ? '修复只调整宿主包 peer 范围，不修改业务代码。' : 'Only host-package peer ranges change; application code is untouched.',
      }
    case 'legacyRemote':
      return { ...params.fallback,
        reason: zh ? '代码仍使用旧式 remote.<namespace> 注入，需要迁移后才能安全启用' : 'Code still uses legacy remote.<namespace> injection and needs migration before it can be enabled safely',
        detail: zh
          ? `在 ${params.count} 处发现旧式命名空间引用（如 ${params.sample}）。仅放宽版本声明会掩盖运行时错误，因此不会自动改写。`
          : `Found ${params.count} legacy namespace reference(s), e.g. ${params.sample}. Relaxing the version range would hide runtime errors, so code is not rewritten automatically.`,
        advice: zh ? '请更新到作者已适配当前 DSH 的版本，或按 DSH 0.4 迁移为 remote:<namespace> 注入与对应作用域代理后重试。' : 'Install a release updated for this DSH, or migrate to remote:<namespace> injection and scoped proxies before retrying.',
      }
    case 'noRequirement':
      return { ...params.fallback, reason: zh ? '读不到可修正的 DSH 版本声明' : 'No repairable DSH version declaration was found', detail: zh ? 'manifest 中既没有 engines.dsh，也没有 DSH peer 依赖。' : 'The manifest has neither engines.dsh nor DSH peer dependencies.', advice: zh ? '请联系插件作者补充正确的声明。' : 'Ask the plugin author to provide a valid declaration.' }
    case 'invalidDeclaration':
      return { ...params.fallback, reason: zh ? '版本声明为空、类型错误或不是有效 semver 范围' : 'The version declaration is empty, malformed, or not a valid semver range', detail: zh ? '自动修复不会猜测或覆盖无效声明。' : 'Automatic repair will not guess or overwrite an invalid declaration.', advice: zh ? '请修正 package.json 的 engines.dsh / DSH peer 范围后重试。' : 'Fix engines.dsh or the DSH peer ranges in package.json and retry.' }
    case 'invalidManifest':
      return { reason: zh ? '本地插件的 package.json 无法解析或缺少 name' : 'The local plugin package.json cannot be parsed or lacks a name', detail: '', advice: zh ? '请先修复本地包的 package.json。' : 'Repair the local package manifest first.' }
    case 'hostUnknown':
      return { reason: zh ? '读不到当前 DSH 运行时版本，无法判断兼容性' : 'The running DSH version is unavailable; compatibility cannot be judged', detail: '', advice: zh ? '请确认宿主运行时完整后重试。' : 'Verify the host runtime installation and retry.' }
    case 'missingSource':
      return { reason: zh ? '本地插件源目录不存在或 package.json 不可读' : 'The local plugin source directory is missing or its package.json is unreadable', detail: params.detail ? String(params.detail) : '', advice: zh ? '请恢复源目录，或用 dsh 重新安装该插件。' : 'Restore the source directory or reinstall the plugin with dsh.' }
    case 'unsupportedSource':
      return { reason: zh ? '该安装来源不支持自动修复' : 'This installation source is not supported for automatic repair', detail: params.detail ? String(params.detail) : '', advice: zh ? '请从插件页或上游更新。' : 'Update from the plugins page or upstream.' }
    case 'alreadyCompatible':
      return { ...params.fallback, reason: zh ? '磁盘上的声明已兼容当前宿主，但宿主仍报告不兼容' : 'The on-disk declaration already accepts this host, but the host still reports incompatibility', detail: zh ? '可能需要重启 DSH 或让宿主重新加载插件。' : 'DSH may need a restart or reload to pick up the current manifest.', advice: zh ? '重启 DSH 后查看插件是否恢复；若仍失败，请检查宿主诊断。' : 'Restart DSH and check the plugin; if it still fails, inspect the host diagnostics.' }
    case 'registryUpdate':
      return {
        reason: zh ? `已发布兼容版本 ${params.target}（当前 ${params.current} 不兼容）` : `Published compatible version ${params.target} is available (installed ${params.current} is incompatible)`,
        detail: zh ? `从 registry 换装 ${params.name}@${params.target}（${params.direction}）；当前版本要求 DSH ${params.before || '未声明'}，目标版本要求 DSH ${params.after || '未声明'}。` : `Reinstall ${params.name}@${params.target} from the registry (${params.direction}); installed requires DSH ${params.before || 'unspecified'}, target requires DSH ${params.after || 'unspecified'}.`,
        advice: zh ? '不会原地修改 node_modules；换装前完整备份旧包与 profile 清单，失败自动恢复。' : 'node_modules is never patched in place; the old package and profile manifests are backed up first and restored on failure.',
      }
    case 'noCompatibleVersion':
      return { ...params.fallback, reason: zh ? 'registry 上没有找到当前宿主可用的稳定兼容版本' : 'No stable published version compatible with this host was found', detail: params.latest ? (zh ? `registry 最新标签为 ${params.latest}；可能仍要求其它 DSH 版本，或全部版本已弃用/为预发布。` : `Registry latest is ${params.latest}; it may still require another DSH version, or all versions are deprecated/prerelease.`) : '', advice: zh ? '请联系插件作者发布适配当前 DSH 的版本，或升级 DSH 后重试。allow-version 只是接受风险，不是兼容修复。' : 'Ask the author for a release supporting this DSH, or upgrade DSH and retry. allow-version only accepts risk; it is not a compatibility fix.' }
    case 'registryUnavailable':
      return { ...params.fallback, reason: zh ? '无法查询 registry，不能确认是否有兼容版本' : 'The registry could not be queried, so a compatible version cannot be confirmed', detail: params.detail ? String(params.detail) : '', advice: zh ? '检查网络/安装源后重试，或手动执行 dsh plugin add 安装兼容版本。' : 'Check the network/registry and retry, or install a compatible version with dsh plugin add.' }
    default:
      return { reason: zh ? '需要人工检查' : 'Needs manual inspection', detail: params.detail ? String(params.detail) : '', advice: zh ? '请查看插件页诊断或联系作者。' : 'Check the plugin diagnostics or contact the author.' }
  }
}


function repairManualCommand(profileName, name, host) {
  const desktopCli = 'C:\\Users\\ch802\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd'
  const base = profileName === 'desktop' ? [desktopCli, 'plugin', '--profile', 'desktop'] : ['dsh', 'plugin', '--profile', profileName]
  return [...base, 'add', name + '@<兼容当前 DSH ' + String(host ?? '?') + ' 的版本>'].join(' ')
}

function repairManualCandidate(lang, code, params = {}) {
  const texts = repairPlanTexts(lang, code, params)
  const fallback = isPlainObject(params.fallback) ? params.fallback : {}
  return { reasonCode: code, reasonText: texts.reason, detailText: texts.detail, advice: texts.advice, ...fallback, commands: Array.isArray(fallback.commands) ? fallback.commands : [], notes: Array.isArray(fallback.notes) ? fallback.notes : [] }
}

function repairPublicCandidate(candidate) {
  const { manifestPath, dir, nativeIssue, hostVersion, changed, beforeManifestHash, ...rest } = candidate
  return rest
}

function repairPlanEmpty(hostVersion, profile) {
  return {
    at: Date.now(),
    hostVersion: hostVersion ?? null,
    profile,
    summary: { total: 0, auto: 0, manual: 0, incompatible: 0 },
    candidates: [],
  }
}

function repairSerializeManifest(originalText, next) {
  const match = /\r?\n([ \t]+)"/u.exec(originalText)
  const indent = match !== null ? match[1] : '  '
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n'
  const trailing = /\r?\n$/u.test(originalText) ? eol : ''
  const json = JSON.stringify(next, null, indent).replace(/\n/gu, eol)
  return json + trailing
}

function repairLocalCandidate(lang, ctx, profileDir, profileName, name, spec, nativeBundle, settings) {
  const version = String(nativeBundle?.version ?? installedVersion(profileDir, name, null) ?? '')
  const source = String(nativeBundle?.source ?? spec ?? '')
  const base = {
    name,
    version,
    source,
    spec: spec ?? source,
    locality: 'local',
    kind: 'manual',
    auto: false,
    action: 'none',
    method: 'manual',
    reasonCode: 'unsupportedSource',
    reasonText: '',
    detailText: '',
    beforeRange: '',
    afterRange: '',
    targetVersion: '',
    legacy: [],
    commands: [],
    notes: [],
  }
  const nativeIssue = Array.isArray(nativeBundle?.error?.incompatible) ? nativeBundle.error.incompatible.find((row) => row?.name === name) ?? nativeBundle.error.incompatible[0] : null
  const host = repairHostVersion(ctx, nativeIssue?.runtimeVersion)
  const localSpec = spec ?? (String(nativeBundle?.source ?? '').match(/^(?:link|file|workspace|portal):/iu) ? nativeBundle.source : null)
  let dir = null
  if (typeof localSpec === 'string' && /^(?:link|file):/iu.test(localSpec)) {
    dir = resolveLocalDir(profileDir, localSpec)
  } else if (typeof localSpec === 'string' && /^(?:workspace|portal):/iu.test(localSpec)) {
    try { dir = realpathSync(join(profileDir, 'node_modules', ...name.split('/'))) } catch {}
  } else if (String(nativeBundle?.source ?? '').startsWith('link:') || String(nativeBundle?.source ?? '').startsWith('file:')) {
    dir = resolveLocalDir(profileDir, nativeBundle.source)
  }
  if (dir === null) {
    const texts = repairManualCandidate(lang, 'missingSource', { detail: localSpec ? '' : '无法解析本地路径' })
    return { ...base, ...texts, reasonCode: 'missingSource' }
  }
  let text = ''
  let manifest = null
  try {
    text = readFileSync(join(dir, 'package.json'), 'utf8')
    manifest = JSON.parse(text)
  } catch (error) {
    const texts = repairManualCandidate(lang, 'missingSource', { detail: oneLine(error?.message ?? error, 160) })
    return { ...base, ...texts, reasonCode: 'missingSource', dir, manifestPath: join(dir, 'package.json') }
  }
  if (!isPlainObject(manifest) || manifest.name !== name) {
    const texts = repairManualCandidate(lang, 'invalidManifest')
    return { ...base, ...texts, reasonCode: 'invalidManifest', dir, manifestPath: join(dir, 'package.json') }
  }
  const beforeRange = repairRequirementsText(manifest, null)
  const beforeManifestHash = sha256Of(readFileSync(join(dir, 'package.json')))
  const legacy = scanLegacyRemote(dir)
  if (legacy.length > 0) {
    const sample = legacy[0].file + ':' + legacy[0].line + ' ' + legacy[0].pattern
    const texts = repairManualCandidate(lang, 'legacyRemote', { count: legacy.length, sample, fallback: { commands: [repairManualCommand(profileName, name, host)], notes: [lang === 'en' ? 'Check the DSH 0.4 migration guide for this plugin or install an adapted release; allow-version only waives a risk check.' : '请核对 DSH 0.4 迁移说明或升级到已适配版本；allow-version 只是风险豁免，不是修复。'] } })
    return { ...base, version: String(manifest.version ?? version), ...texts, reasonCode: 'legacyRemote', beforeRange, legacy, dir, manifestPath: join(dir, 'package.json') }
  }
  const plan = planManifestRepair(manifest, host)
  if (plan.ok) {
    const texts = repairPlanTexts(lang, plan.reasonCode, { before: plan.beforeRange, after: plan.afterRange })
    return {
      ...base,
      version: String(manifest.version ?? version),
      kind: 'manifest',
      auto: true,
      action: plan.reasonCode === 'staleEngines' ? 'updateEngines' : 'updatePeers',
      method: 'manifest',
      reasonCode: plan.reasonCode,
      reasonText: texts.reason,
      detailText: texts.detail,
      advice: texts.advice,
      beforeRange: plan.beforeRange,
      afterRange: plan.afterRange,
      changed: plan.changed,
      notes: [lang === 'en' ? 'Verification checks the host bundle error and the live fiber phase; it does not exercise every business function.' : '验证会检查宿主 bundle 错误与实时 fiber 状态，不等同于逐项业务功能测试。'],
      dir,
      manifestPath: join(dir, 'package.json'),
      beforeManifestHash,
      hostVersion: host,
    }
  }
  const code = plan.code === 'hostUnknown' ? 'hostUnknown' : plan.code === 'alreadyCompatible' ? 'alreadyCompatible' : plan.code === 'invalidDeclaration' ? 'invalidDeclaration' : plan.code === 'noRequirement' ? 'noRequirement' : 'invalidManifest'
  const texts = repairManualCandidate(lang, code)
  return { ...base, version: String(manifest.version ?? version), ...texts, reasonCode: code, beforeRange, dir, manifestPath: join(dir, 'package.json'), hostVersion: host }
}

async function repairRegistryCandidate(lang, ctx, profileDir, profileName, name, spec, nativeBundle, settings, fresh) {
  const nativeIssue = Array.isArray(nativeBundle?.error?.incompatible) ? nativeBundle.error.incompatible.find((row) => row?.name === name) ?? nativeBundle.error.incompatible[0] : null
  const host = repairHostVersion(ctx, nativeIssue?.runtimeVersion)
  const installedManifest = readJson(join(profileDir, 'node_modules', ...name.split('/'), 'package.json'))
  const version = String(nativeBundle?.version ?? installedManifest?.version ?? installedVersion(profileDir, name, null) ?? '')
  const source = String(nativeBundle?.source ?? spec ?? name + '@' + version)
  const base = {
    name,
    version,
    source,
    spec: spec ?? source,
    locality: 'registry',
    kind: 'manual',
    auto: false,
    action: 'none',
    method: 'manual',
    reasonCode: 'registryUnavailable',
    reasonText: '',
    detailText: '',
    beforeRange: repairRequirementsText(installedManifest, nativeIssue),
    afterRange: '',
    targetVersion: '',
    legacy: [],
    commands: [],
    notes: [],
  }
  if (host === null) {
    const texts = repairManualCandidate(lang, 'hostUnknown', { fallback: { commands: [repairManualCommand(profileName, name, null)] } })
    return { ...base, ...texts, reasonCode: 'hostUnknown' }
  }
  let listed
  try {
    listed = await publishedVersions(name, settings.registry, fresh === true)
  } catch (error) {
    const detail = oneLine(error?.message ?? error, 160)
    const texts = repairManualCandidate(lang, 'registryUnavailable', { detail, fallback: { commands: [repairManualCommand(profileName, name, host)] } })
    return { ...base, ...texts, reasonCode: 'registryUnavailable', detailText: texts.detail }
  }
  const rows = Array.isArray(listed?.versions) ? listed.versions : []
  // 兼容规则与宿主一致：engines.dsh 存在时独占；否则所有 @deepseek-ai/dsh(-*) peer 都要满足。
  // 单个 peer 无法满足时，换装其它版本通常也救不了，直接给诊断而不是挑一个仍被拒绝的版本。
  const currentNeed = dshRequirementOf(installedManifest)
  const currentIssue = currentNeed !== null && dshRequirementOk(currentNeed, host) === false
    ? (currentNeed.requirements.find((req) => !req.workspace && !satisfiesRange(req.range, host)) ?? null)
    : null
  const unfixablePeers = currentIssue !== null && currentNeed !== null
    && !Object.prototype.hasOwnProperty.call(installedManifest?.engines ?? {}, 'dsh')
    && /^peer @deepseek-ai\/dsh/u.test(currentIssue.from)
    && currentNeed.requirements.some((req) => /^peer @deepseek-ai\/dsh/u.test(req.from) && !satisfiesRange(req.range, host))
  if (unfixablePeers === true) {
    const texts = repairManualCandidate(lang, 'noCompatibleVersion', { latest: listed?.latest ?? '', fallback: { commands: [repairManualCommand(profileName, name, host)], notes: [lang === 'en' ? 'Several DSH peer ranges exclude the running host; a local link:/file: source can have only stale declarations corrected, while a registry release needs an upstream update.' : '多个 DSH peer 范围都不包含当前宿主：本地 link:/file: 插件仅可修过旧声明，registry 插件需等待上游发布适配版本。'] } })
    return { ...base, ...texts, reasonCode: 'noCompatibleVersion', beforeRange: base.beforeRange }
  }
  let target = null
  for (const row of rows) {
    if (row?.deprecated === true) continue
    if (row?.ok === false) continue
    if (row?.ok !== true) {
      if (typeof row?.need === 'string' && row.need !== '' && !satisfiesRange(row.need, host)) continue
    }
    if (row.version === version) continue
    const parsed = parseVersion(row.version)
    if (parsed === null || parsed.pre.length > 0) continue
    if (badVersionOf(name, row.version) !== null) continue
    if (!satisfiesRange(row.need, host) && row.need) continue
    target = row
    break
  }
  if (target === null) {
    const texts = repairManualCandidate(lang, 'noCompatibleVersion', { latest: listed?.latest ?? '', fallback: { commands: [repairManualCommand(profileName, name, host)] } })
    return { ...base, ...texts, reasonCode: 'noCompatibleVersion' }
  }
  const direction = (compareVersions(target.version, version) ?? 0) >= 0 ? (lang === 'en' ? 'upgrade' : '升级') : (lang === 'en' ? 'downgrade' : '降级')
  const texts = repairPlanTexts(lang, 'registryUpdate', { name, target: target.version, current: version, direction, before: base.beforeRange, after: target.need || '' })
  const localToRegistry = /^(?:link|file|workspace|portal):/iu.test(String(spec ?? '')) || /^(?:link|file|workspace|portal):/iu.test(String(nativeBundle?.source ?? ''))
  const command = repairManualCommand(profileName, name, host).replace('@<兼容当前 DSH ' + String(host ?? '?') + ' 的版本>', '@' + target.version)
  const realSpec = typeof spec === 'string' && spec !== '' ? spec : String(nativeBundle?.source ?? '')
  return {
    ...base,
    version,
    kind: 'registry',
    auto: localToRegistry !== true,
    action: localToRegistry === true ? 'manualRegistrySwitch' : 'switchVersion',
    method: localToRegistry === true ? 'manual' : 'registry',
    localToRegistry,
    sourceChange: localToRegistry === true ? ('原来源 ' + realSpec + ' → registry ' + name + '@' + target.version) : '',
    reasonCode: 'registryUpdate',
    reasonText: texts.reason,
    detailText: texts.detail,
    advice: texts.advice,
    afterRange: target.need || '',
    targetVersion: target.version,
    direction,
    commands: [command],
    notes: [localToRegistry === true ? (lang === 'en' ? 'The installed source is local; switching to a registry release changes the installation source. Apply the command manually after confirming the target.' : '当前安装来自本地源（' + realSpec + '）；换装 registry 版本会改变安装来源，请核对目标版本后手动执行。') : (lang === 'en' ? 'A downgrade may be required when only older releases accept this DSH. Rollback restores the exact previous package from the local repair backup.' : '若只有较旧版本声明兼容当前 DSH，可能需要降级。回滚会从本次修复备份原样恢复旧包。')],
    hostVersion: host,
  }
}

async function buildRepairPlan(ctx, profileDir, settings, lang, options = {}) {
  const l = repairLangOf(lang)
  const profileName = repairProfileName(ctx, profileDir)
  const manifest = readJson(join(profileDir, 'package.json'))
  const dependencies = isPlainObject(manifest?.dependencies) ? manifest.dependencies : {}
  const selected = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : null
  let nativeBundles = null
  try {
    const manager = serviceOf(ctx, 'pluginManager')
    if (manager !== null && typeof manager.listBundles === 'function') {
      const raw = await manager.listBundles()
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.entries) ? raw.entries : null)
      if (list !== null) nativeBundles = list
    }
  } catch {}
  const host = repairHostVersion(ctx)
  const plan = repairPlanEmpty(host, profileName)
  const rows = []
  if (nativeBundles !== null) {
    for (const bundle of nativeBundles) {
      if (!isPlainObject(bundle) || typeof bundle.name !== 'string' || bundle.name === name) continue
      if (bundle.availability !== 'profile') continue
      if (bundle.enabled !== true) continue
      if (bundle.error?.code !== 'incompatible-version') continue
      rows.push({ name: bundle.name, spec: dependencies[bundle.name], nativeBundle: bundle })
    }
  } else {
    for (const [pkgName, spec] of Object.entries(dependencies)) {
      if (pkgName === name || typeof spec !== 'string') continue
      if (selected !== null && !selected.includes(pkgName)) continue
      const local = /^(?:link|file|workspace|portal):/iu.test(spec)
      let localManifest = null
      if (local) {
        let dir = null
        if (/^(?:link|file):/iu.test(spec)) dir = resolveLocalDir(profileDir, spec)
        else { try { dir = realpathSync(join(profileDir, 'node_modules', ...pkgName.split('/'))) } catch {} }
        if (dir !== null) localManifest = readJson(join(dir, 'package.json'))
      } else {
        localManifest = readJson(join(profileDir, 'node_modules', ...pkgName.split('/'), 'package.json'))
      }
      if (!isPlainObject(localManifest)) continue
      const need = dshRequirementOf(localManifest)
      if (need === null) continue
      const runtime = repairHostVersion(ctx, localManifest?.engines?.dsh)
      if (runtime === null) continue
      if (dshRequirementOk(need, runtime) === false) {
        rows.push({ name: pkgName, spec, nativeBundle: { name: pkgName, version: localManifest.version, source: local ? spec : pkgName + '@' + (localManifest.version ?? ''), enabled: true, availability: 'profile', error: { code: 'incompatible-version', incompatible: [{ name: pkgName, version: localManifest.version, runtimeVersion: runtime, requirements: { [need.from]: need.range } }] } } })
      }
    }
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const spec = typeof row.spec === 'string' ? row.spec : ''
    const nativeSource = String(row.nativeBundle?.source ?? '')
    const isLocal = /^(?:link|file|workspace|portal):/iu.test(spec) || /^(?:link|file|workspace|portal):/iu.test(nativeSource)
    let candidate
    if (isLocal) candidate = repairLocalCandidate(l, ctx, profileDir, profileName, row.name, spec || null, row.nativeBundle, settings)
    else candidate = await repairRegistryCandidate(l, ctx, profileDir, profileName, row.name, spec || null, row.nativeBundle, settings, options.fresh === true)
    if (candidate.auto === true) plan.summary.auto += 1
    else plan.summary.manual += 1
    rows[index] = candidate
  }
  plan.candidates = rows.filter((row) => isPlainObject(row) && typeof row.name === 'string').map(options.internal === true ? (row) => row : repairPublicCandidate)
  plan.summary.total = plan.candidates.length
  plan.summary.incompatible = plan.candidates.length
  plan.hostVersion = host ?? plan.candidates.find((row) => row.hostVersion)?.hostVersion ?? null
  plan.profile = profileName
  plan.at = Date.now()
  return plan
}

function readLastRepair() {
  // 修复记录按 profile 隔离：换 profile（或测试改了 AUPDATE_HOME）时不能沿用上一份 last.json。
  if (lastRepair === null || lastRepair.profileDir !== repairRoot()) {
    const raw = readJson(repairLastPath())
    lastRepair = isPlainObject(raw) ? raw : null
  }
  return lastRepair
}

function repairPublicLast(lang) {
  const last = readLastRepair()
  if (!isPlainObject(last)) return null
  const items = Array.isArray(last.items) ? last.items.map((item) => ({ ...item, outcomeText: repairOutcomeText(item.outcome, lang, item.verified === true) })) : []
  const awaiting = last.status === 'repaired' && items.some((item) => item.outcome === 'repaired' && item.verified !== true)
  return {
    ...last,
    statusText: repairStatusText(last.status, lang, !awaiting),
    items,
    repaired: Array.isArray(last.repaired) ? last.repaired : [],
    unrepaired: Array.isArray(last.unrepaired) ? last.unrepaired : [],
    rollbackAvailable: last.rollbackAvailable === true,
  }
}

function repairLiteSnapshot(lang) {
  let last = null
  try { last = repairPublicLast(lang) } catch {}
  let active = null
  if (repairing !== null) {
    const { promise, ...rest } = repairing
    active = { ...rest }
  }
  return { busy: repairing !== null, active, last }
}

async function getRepairState(ctxRef, lang, fresh = false) {
  const l = repairLangOf(lang)
  const profileDir = profileDirOf(ctxRef.ctx)
  const settings = settingsOf(ctxRef.config)
  const cached = repairStatusCache.value
  const cacheValid = cached !== null && repairStatusCache.profileDir === profileDir && repairStatusCache.lang === l && repairStatusCache.root === repairRoot() && Date.now() - repairStatusCache.at < REPAIR_TTL_MS
  let plan = cached
  if (!cacheValid || fresh === true) {
    try {
      plan = await buildRepairPlan(ctxRef.ctx, profileDir, settings, l, { fresh })
    } catch (error) {
      plan = repairPlanEmpty(dshVersion(), repairProfileName(ctxRef.ctx, profileDir))
      plan.error = oneLine(error?.message ?? error, 200)
      writeLog('repairPlanFailed', [plan.error])
    }
    repairStatusCache = { at: Date.now(), profileDir, lang: l, root: repairRoot(), value: plan }
  }
  return { ...repairLiteSnapshot(l), plan }
}


function repairDirEscaped(pkgName) {
  return backupDirName(pkgName)
}

function repairFileInfo(file) {
  try {
    const info = lstatSync(file)
    return { exists: true, isLink: info.isSymbolicLink(), mode: info.mode & 0o777, size: info.size }
  } catch {
    return { exists: false }
  }
}

function backupProfileFiles(profileDir, dir) {
  mkdirSync(dir, { recursive: true })
  const rows = []
  for (const file of SNAPSHOT_FILES) {
    const src = join(profileDir, file)
    let bytes = null
    let mode = 0o644
    try {
      const info = statSync(src)
      if (!info.isFile()) throw new Error('not a file')
      bytes = readFileSync(src)
      mode = info.mode & 0o777
    } catch {}
    if (bytes === null) {
      rows.push({ file, existed: false, hash: null, mode: null })
      continue
    }
    writeFileSync(join(dir, file), bytes)
    rows.push({ file, existed: true, hash: sha256Of(bytes), mode })
  }
  return rows
}

function restoreProfileFiles(profileDir, backupDir, rows, options = {}) {
  const restored = []
  const after = isPlainObject(options.afterHashes) ? options.afterHashes : null
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!SNAPSHOT_FILES.includes(row.file)) continue
    const target = join(profileDir, row.file)
    const currentHash = sha256File(target)
    const originalHash = row.hash ?? null
    if (options.strict === true && after !== null) {
      const expectedAfter = after[row.file] ?? null
      if (currentHash !== expectedAfter) return { restored, conflict: row.file }
      if (originalHash === expectedAfter) continue
    } else if (options.force !== true) continue
    if (row.existed === true) {
      const bytes = readFileSync(join(backupDir, row.file))
      atomicReplaceFile(target, bytes, row.mode ?? 0o644)
      restored.push(row.file)
    } else if (options.force === true) {
      if (currentHash !== null) {
        try { rmSync(target, { force: true }) } catch {}
        restored.push(row.file)
      }
    }
  }
  return { restored }
}
function repairClearCaches() {
  try { versionCache.clear() } catch {}
  try { invalidateScanCache() } catch {}
  try { repairStatusCache = { at: 0, profileDir: '', lang: '', root: '', value: null } } catch {}
}

async function verifyRepairActivation(ctx, pkgName) {
  const manager = serviceOf(ctx, 'pluginManager')
  if (manager === null || typeof manager.listBundles !== 'function') {
    return { available: false, ok: false, detail: 'host pluginManager unavailable' }
  }
  let bundlesRaw
  let pluginsRaw = null
  try {
    bundlesRaw = await manager.listBundles()
    if (typeof manager.listPlugins === 'function') pluginsRaw = await manager.listPlugins()
  } catch (error) {
    return { available: true, ok: false, detail: 'listBundles/listPlugins failed: ' + oneLine(error?.message ?? error, 160) }
  }
  const bundles = Array.isArray(bundlesRaw) ? bundlesRaw : (Array.isArray(bundlesRaw?.entries) ? bundlesRaw.entries : [])
  const bundle = bundles.find((row) => row?.name === pkgName)
  if (bundle === undefined) return { available: true, ok: false, detail: 'bundle not listed by host after repair' }
  if (bundle.error !== undefined && bundle.error !== null) return { available: true, ok: false, detail: 'host still reports error: ' + oneLine(JSON.stringify(bundle.error), 200) }
  if (bundle.enabled !== true) return { available: true, ok: false, detail: 'bundle is not enabled in host state' }
  if (bundle.installed === false) return { available: true, ok: false, detail: 'bundle is not installed' }
  const rows = Array.isArray(bundle.rows) ? bundle.rows : []
  if (rows.length === 0) return { available: true, ok: false, detail: 'bundle declares no live rows' }
  if (pluginsRaw === null) return { available: false, ok: false, detail: 'host listPlugins unavailable' }
  const plugins = Array.isArray(pluginsRaw) ? pluginsRaw : (Array.isArray(pluginsRaw?.entries) ? pluginsRaw.entries : [])
  const fibers = []
  for (const row of rows) {
    let entry = null
    if (typeof row.entryId === 'string' && row.entryId !== '') entry = plugins.find((item) => item?.entryId === row.entryId) ?? null
    if (entry === null) entry = plugins.find((item) => item?.moduleName === row.moduleName) ?? null
    if (entry === null) return { available: true, ok: false, detail: 'live fiber missing for ' + String(row.moduleName ?? row.rowId ?? 'row') }
    if (entry.enabled === false) return { available: true, ok: false, detail: 'live entry disabled: ' + String(entry.entryId ?? entry.moduleName ?? '') }
    if (entry.fiberPhase !== 'active') return { available: true, ok: false, detail: 'fiber not active (' + String(entry.fiberPhase ?? 'unknown') + ') for ' + String(entry.entryId ?? entry.moduleName ?? '') + (entry.diagnostic ? ': ' + oneLine(entry.diagnostic, 160) : '') }
    if (typeof entry.diagnostic === 'string' && entry.diagnostic.trim() !== '') return { available: true, ok: false, detail: 'fiber diagnostic: ' + oneLine(entry.diagnostic, 160) }
    fibers.push({ entryId: entry.entryId ?? '', moduleName: entry.moduleName ?? '', fiberPhase: entry.fiberPhase })
  }
  return { available: true, ok: true, detail: 'active', fibers }
}

function repairRecordFile(id) {
  return join(repairRecordDir(id), 'record.json')
}

function readRepairRecord(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/u.test(id)) return null
  const raw = readJson(repairRecordFile(id))
  return isPlainObject(raw) ? raw : null
}

function saveRepairRecord(record) {
  mkdirSync(repairRecordDir(record.id), { recursive: true })
  atomicWriteJson(repairRecordFile(record.id), record)
}

function publicLastOfRecord(record, lang) {
  return repairPublicLast(lang)
}

function repairSaveLast(record, lang) {
  const publicLast = {
    id: record.id,
    at: record.at,
    status: record.status,
    hostVersion: record.hostVersion ?? null,
    items: Array.isArray(record.items) ? record.items.map((item) => ({
      name: item.name,
      version: item.version ?? '',
      fromVersion: item.fromVersion ?? '',
      toVersion: item.toVersion ?? '',
      locality: item.locality ?? '',
      method: item.method ?? '',
      outcome: item.outcome ?? 'skipped',
      detail: item.detail ?? '',
      beforeRange: item.beforeRange ?? '',
      afterRange: item.afterRange ?? '',
      verified: item.verified === true,
      rollbackAvailable: item.rollbackAvailable === true && item.rolledBack !== true,
    })) : [],
    repaired: Array.isArray(record.repaired) ? record.repaired : [],
    unrepaired: Array.isArray(record.unrepaired) ? record.unrepaired : [],
    rollbackAvailable: record.rollbackAvailable === true && record.rolledBack !== true,
  }
  // 随记录一起保存自己的 profile 根，读回时据此判断是否跨 profile。
  publicLast.profileDir = repairRoot()
  lastRepair = publicLast
  try { atomicWriteJson(repairLastPath(), publicLast) } catch (error) { writeLog('repairFailed', ['save last: ' + oneLine(error?.message ?? error, 160)]) }
  return publicLast
}

function repairItemRollbackable(item) {
  return item?.rollback !== undefined && item.rollback !== null && item.rolledBack !== true
}

function repairReloadReason(reload) {
  if (reload === null || reload === undefined) return ''
  if (typeof reload.reason === 'string') return reload.reason
  if (isPlainObject(reload.reason)) {
    if (reload.reason.code === 'reloadPending') return String(reload.reason.args?.[0] ?? 'module-comparison')
    if (reload.reason.code === 'reloadInactive') return 'reloadInactive'
    return String(reload.reason.code ?? '')
  }
  return ''
}

function repairReloadIsRestartOnly(reload) {
  if (reload === null || reload === undefined) return false
  if (reload.status === 'unavailable') return true
  if (reload.status !== 'restart') return false
  const code = isPlainObject(reload.reason) ? reload.reason.code : ''
  if (code === 'reloadInactive') return false
  const why = repairReloadReason(reload)
  return ['no-hmr', 'package-moved', 'host-module', 'unmanaged-plugin', 'module-comparison', 'reloadPending'].includes(why) || reload.reason?.code === 'reloadPending'
}

function repairReloadDetail(reload) {
  if (reload === null || reload === undefined) return ''
  const why = repairReloadReason(reload)
  if (isPlainObject(reload.reason) && reload.reason.code === 'reloadInactive') {
    return oneLine(String(reload.reason.args?.join(' ') ?? reload.reason.code), 240)
  }
  return oneLine(why || String(reload.status ?? ''), 240)
}


/**
 * file: 安装的插件在 source/package.json 与 profile/node_modules/<pkg>/package.json
 * 通常是硬链接（同一 inode、nlink=2）。只替换源文件会让宿主继续读旧清单，
 * 因此写前找出所有同 inode 的安装副本；回滚时也一并恢复。
 * link: 安装的 node_modules/<pkg> 是 symlink，realpath 一致时不重复处理。
 */
function repairManifestTargets(profileDir, candidate, manifestPath, raw) {
  const mainInfo = statSync(manifestPath)
  const mainHash = sha256Of(raw)
  const targets = [{ path: manifestPath, mode: mainInfo.mode & 0o777, hash: mainHash, backupFile: '' }]
  if (candidate.locality !== 'local' || typeof candidate.name !== 'string' || candidate.name === '') return targets
  let installed
  try { installed = join(profileDir, 'node_modules', ...candidate.name.split('/'), 'package.json') } catch { return targets }
  try {
    const info = statSync(installed)
    if (!info.isFile()) return targets
    const bytes = readFileSync(installed)
    const sameInode = info.ino === mainInfo.ino
    const sameReal = realpathSync(installed) === realpathSync(manifestPath)
    if (sameReal || (!sameInode && sha256Of(bytes) !== mainHash)) return targets
    targets.push({ path: installed, mode: info.mode & 0o777, hash: sha256Of(bytes), backupFile: '' })
  } catch {}
  return targets
}

async function applyManifestRepair(ctxRef, profileDir, profileName, candidate, settings, lang, record, itemRec) {
  const dir = candidate.dir ?? (candidate.manifestPath ? dirname(candidate.manifestPath) : null)
  if (typeof dir !== 'string' || dir === '') return { outcome: 'failed', detail: 'local package directory unavailable' }
  const manifestPath = join(dir, 'package.json')
  let raw
  let manifest
  let info
  try {
    raw = readFileSync(manifestPath)
    manifest = JSON.parse(raw.toString('utf8'))
    info = statSync(manifestPath)
  } catch (error) {
    return { outcome: 'failed', detail: 'manifest unreadable: ' + oneLine(error?.message ?? error, 160) }
  }
  if (!isPlainObject(manifest) || manifest.name !== candidate.name) return { outcome: 'failed', detail: 'manifest name changed before repair' }
  const host = repairHostVersion(ctxRef.ctx, candidate.hostVersion ?? null)
  const legacy = scanLegacyRemote(dir)
  if (legacy.length > 0) {
    return { outcome: 'manual', detail: repairPlanTexts(lang, 'legacyRemote', { count: legacy.length, sample: legacy[0].file + ':' + legacy[0].line + ' ' + legacy[0].pattern }).reason }
  }
  const plan = planManifestRepair(manifest, host)
  if (!plan.ok) {
    if (plan.code === 'alreadyCompatible') return { outcome: 'skipped', detail: repairPlanTexts(lang, 'alreadyCompatible').reason }
    return { outcome: 'manual', detail: repairPlanTexts(lang, plan.code === 'hostUnknown' ? 'hostUnknown' : plan.code === 'invalidDeclaration' ? 'invalidDeclaration' : plan.code === 'noRequirement' ? 'noRequirement' : 'invalidManifest').reason }
  }
  // 计划阶段到执行阶段的并发改动检测：所有目标都必须还是计划时的原始内容。
  let targets
  try { targets = repairManifestTargets(profileDir, candidate, manifestPath, raw) } catch (error) { return { outcome: 'failed', detail: 'manifest targets unavailable: ' + oneLine(error?.message ?? error, 160) } }
  for (const target of targets) {
    if (sha256File(target.path) !== target.hash) return { outcome: 'failed', detail: 'manifest changed since planning; refusing to overwrite' }
  }
  const recordDir = repairRecordDir(record.id)
  const backupDir = join(recordDir, 'original', repairDirEscaped(candidate.name))
  mkdirSync(backupDir, { recursive: true })
  const nextText = repairSerializeManifest(raw.toString('utf8'), plan.manifest)
  let parsedNext
  try { parsedNext = JSON.parse(nextText) } catch (error) { return { outcome: 'failed', detail: 'repaired manifest serialization failed: ' + oneLine(error?.message ?? error, 160) } }
  if (dshRequirementOk(dshRequirementOf(parsedNext), host) !== true) return { outcome: 'failed', detail: 'repaired manifest still not accepted by current host' }
  const rollbackTargets = []
  for (let idx = 0; idx < targets.length; idx += 1) {
    const target = targets[idx]
    const beforeBytes = readFileSync(target.path)
    const backupFile = join(backupDir, idx === 0 ? 'package.json' : 'package.json.copy-' + String(idx) + '.json')
    writeFileSync(backupFile, beforeBytes)
    rollbackTargets.push({ path: target.path, backupFile, originalHash: sha256Of(beforeBytes), mode: target.mode, afterHash: null })
  }
  try {
    for (const target of rollbackTargets) {
      if (sha256File(target.path) !== target.originalHash) throw new Error('manifest changed before write: ' + target.path)
      atomicReplaceFile(target.path, Buffer.from(nextText, 'utf8'), target.mode)
      target.afterHash = sha256File(target.path)
    }
  } catch (error) {
    // 多目标写入中途失败：把已替换的目标恢复，确保不留半修状态。
    for (const target of rollbackTargets) {
      if (target.afterHash !== null && sha256File(target.path) === target.afterHash) {
        try { atomicReplaceFile(target.path, readFileSync(target.backupFile), target.mode) } catch {}
      }
    }
    return { outcome: 'failed', detail: 'manifest write failed: ' + oneLine(error?.message ?? error, 180) }
  }
  const mainTarget = rollbackTargets[0]
  itemRec.rollback = {
    type: 'manifest',
    name: candidate.name,
    path: mainTarget.path,
    backupFile: mainTarget.backupFile,
    originalHash: mainTarget.originalHash,
    afterHash: mainTarget.afterHash,
    mode: mainTarget.mode,
    targets: rollbackTargets,
    beforeRange: candidate.beforeRange ?? '',
    afterRange: plan.afterRange,
  }
  itemRec.fromVersion = String(manifest.version ?? candidate.version ?? '')
  itemRec.toVersion = String(parsedNext.version ?? manifest.version ?? '')
  itemRec.beforeRange = candidate.beforeRange ?? ''
  itemRec.afterRange = plan.afterRange
  itemRec.rollbackAvailable = true
  saveRepairRecord(record)
  repairClearCaches()
  let reload = null
  if (settings.hotReload) {
    repairing = { ...repairing, phase: 'reloading', current: candidate.name }
    reload = await hotApply(ctxRef.ctx, [])
    writeLog('reloaded', [reload?.status ?? 'none', reload?.reason ?? ''])
  }
  if (settings.hotReload !== true) {
    return { outcome: 'restart', verified: false, detail: '声明已修复并写入磁盘；热生效已关闭，重启 DSH 后生效' }
  }
  const verify = await verifyRepairActivation(ctxRef.ctx, candidate.name)
  const reloadBad = reload !== null && (reload.status === 'failed' || reload.status === 'blocked' || (reload.status === 'restart' && !repairReloadIsRestartOnly(reload)))
  if (reloadBad) {
    const why = repairReloadDetail(reload) || 'hot reload rejected repaired package'
    const back = await rollbackManifestItem(ctxRef, settings, itemRec, false)
    return { outcome: back.ok ? 'rolled-back' : 'failed', verified: false, rollbackAvailable: !back.ok, detail: back.ok ? ('修复后宿主未激活，已回滚：' + why) : ('修复后宿主未激活且回滚失败：' + why + '；' + back.detail) }
  }
  if (reload !== null && repairReloadIsRestartOnly(reload)) {
    return { outcome: 'restart', verified: false, detail: '声明已修复并写入磁盘，需要重启 DSH 生效（' + (repairReloadDetail(reload) || 'no-hmr') + '）' }
  }
  if (verify.available === true) {
    if (verify.ok === true) {
      itemRec.verified = true
      return { outcome: 'repaired', verified: true, detail: '声明已修正并由宿主回读确认激活（' + plan.beforeRange + ' → ' + plan.afterRange + '）' }
    }
    const back = await rollbackManifestItem(ctxRef, settings, itemRec, false)
    return { outcome: back.ok ? 'rolled-back' : 'failed', verified: false, rollbackAvailable: !back.ok, detail: back.ok ? ('宿主回读未激活，已回滚：' + verify.detail) : ('宿主回读未激活且回滚失败：' + verify.detail + '；' + back.detail) }
  }
  if (settings.hotReload && reload?.status === 'done') {
    return { outcome: 'repaired', verified: false, detail: '声明已修正并请求热重载；宿主未提供原生插件管理器，无法回读激活状态，请确认插件功能' }
  }
  return { outcome: 'restart', verified: false, detail: '声明已修正并写入磁盘；未能确认热激活，请重启 DSH 后检查（' + (verify.detail || repairReloadDetail(reload) || 'hot reload unavailable') + '）' }
}

async function rollbackManifestItem(ctxRef, settings, itemRec, strict = true) {
  const rb = itemRec?.rollback
  if (!isPlainObject(rb) || rb.type !== 'manifest' || typeof rb.path !== 'string' || typeof rb.backupFile !== 'string') return { ok: false, detail: 'missing manifest backup' }
  const list = Array.isArray(rb.targets) && rb.targets.length > 0
    ? rb.targets
    : [{ path: rb.path, backupFile: rb.backupFile, originalHash: rb.originalHash, afterHash: rb.afterHash, mode: rb.mode }]
  if (strict) {
    for (const target of list) {
      if (sha256File(target.path) !== target.afterHash) return { ok: false, detail: 'manifest changed after repair; refusing to overwrite manual edits' }
    }
  }
  const originals = []
  for (const target of list) {
    let original
    try { original = readFileSync(target.backupFile) } catch (error) { return { ok: false, detail: 'backup unreadable: ' + oneLine(error?.message ?? error, 160) } }
    if (sha256Of(original) !== target.originalHash) return { ok: false, detail: 'backup checksum mismatch' }
    originals.push({ target, original })
  }
  try {
    for (const { target, original } of originals) {
      atomicReplaceFile(target.path, original, target.mode)
      if (sha256File(target.path) !== target.originalHash) return { ok: false, detail: 'restored manifest checksum mismatch' }
    }
  } catch (error) {
    return { ok: false, detail: 'restore write failed: ' + oneLine(error?.message ?? error, 160) }
  }
  itemRec.rolledBack = true
  itemRec.rollbackAvailable = false
  repairClearCaches()
  let reload = null
  if (settings.hotReload) {
    try { reload = await hotApply(ctxRef.ctx, []) } catch {}
  }
  return { ok: true, reload: reload?.status ?? 'off' }
}

function repairReplaceDirectory(backupDir, targetDir) {
  const tmp = targetDir + '.aupdate-restore-' + process.pid + '-' + Date.now()
  const old = targetDir + '.aupdate-old-' + process.pid + '-' + Date.now()
  mkdirSync(dirname(targetDir), { recursive: true })
  cpSync(backupDir, tmp, { recursive: true })
  let movedOld = false
  try {
    if (existsSync(targetDir)) {
      try {
        renameWithRetry(targetDir, old)
        movedOld = true
      } catch {
        rmSync(targetDir, { recursive: true, force: true })
      }
    }
    try {
      renameWithRetry(tmp, targetDir)
    } catch {
      if (!existsSync(targetDir)) cpSync(tmp, targetDir, { recursive: true })
      else throw new Error('target directory could not be replaced')
      try { rmSync(tmp, { recursive: true, force: true }) } catch {}
    }
    if (movedOld) { try { rmSync(old, { recursive: true, force: true }) } catch {} }
  } catch (error) {
    try { rmSync(tmp, { recursive: true, force: true }) } catch {}
    if (!existsSync(targetDir)) {
      try { cpSync(backupDir, targetDir, { recursive: true }) } catch {}
    }
    throw error
  }
}

async function restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, options = {}) {
  const strict = options.strict === true
  const rb = itemRec?.rollback
  if (!isPlainObject(rb) || rb.type !== 'registry') return { ok: false, detail: 'missing registry backup' }
  const pkgName = rb.name
  const targetDir = join(profileDir, 'node_modules', ...pkgName.split('/'))
  if (strict) {
    const currentVersion = installedVersion(profileDir, pkgName, null)
    if (currentVersion !== rb.toVersion) return { ok: false, detail: 'installed version changed after repair (' + String(currentVersion ?? 'missing') + '); refusing to overwrite' }
    if (typeof rb.afterPackageHash === 'string' && rb.afterPackageHash !== '' && repairTreeDigest(join(profileDir, 'node_modules', ...pkgName.split('/'))) !== rb.afterPackageHash) return { ok: false, detail: 'installed package files changed after repair; refusing to overwrite' }
    const afterHashes = isPlainObject(rb.afterProfileHashes) ? rb.afterProfileHashes : {}
    for (const file of SNAPSHOT_FILES) {
      if (!Object.prototype.hasOwnProperty.call(afterHashes, file)) continue
      const currentHash = sha256File(join(profileDir, file))
      if ((currentHash ?? null) !== (afterHashes[file] ?? null)) return { ok: false, detail: 'profile file ' + file + ' changed after repair; refusing to overwrite' }
    }
  }
  const recordDir = repairRecordDir(record.id)
  const backupPkg = join(recordDir, 'original-package', repairDirEscaped(pkgName))
  if (!existsSync(backupPkg)) return { ok: false, detail: 'registry package backup missing' }
  try {
    if (typeof rb.linkTarget === 'string' && rb.linkTarget !== '') {
      try { rmSync(targetDir, { recursive: true, force: true }) } catch {}
      mkdirSync(dirname(targetDir), { recursive: true })
      try { symlinkSync(rb.linkTarget, targetDir, process.platform === 'win32' ? 'junction' : 'dir') } catch { cpSync(backupPkg, targetDir, { recursive: true }) }
    } else {
      repairReplaceDirectory(backupPkg, targetDir)
    }
    const profileBackup = join(recordDir, 'original-profile')
    const rows = Array.isArray(rb.profileFiles) ? rb.profileFiles : []
    const restoredFiles = restoreProfileFiles(profileDir, profileBackup, rows, strict ? { strict: true, afterHashes: rb.afterProfileHashes } : { force: true })
    if (restoredFiles && restoredFiles.conflict) return { ok: false, detail: 'profile file ' + restoredFiles.conflict + ' changed after repair; refusing to overwrite' }
    itemRec.rolledBack = true
    itemRec.rollbackAvailable = false
    repairClearCaches()
    let reload = null
    if (settings.hotReload) {
      try { reload = await hotApply(ctxRef.ctx, []) } catch {}
    }
    return { ok: true, reload: reload?.status ?? 'off', restoredFiles }
  } catch (error) {
    return { ok: false, detail: 'registry restore failed: ' + oneLine(error?.message ?? error, 200) }
  }
}

/** 仅对一个安装事务隔离无关依赖的 preflight；不绕过目标版本预检，异常时恢复原始 manifest。 */
async function repairInstallWithIsolatedPreflight(runner, profileName, profileDir, name, targetVersion, settings, record) {
  const manifestFile = join(profileDir, 'package.json')
  const raw = readFileSync(manifestFile)
  const info = statSync(manifestFile)
  const manifest = JSON.parse(raw.toString('utf8'))
  const deps = isPlainObject(manifest.dependencies) ? manifest.dependencies : {}
  const originalSpec = typeof deps[name] === 'string' ? deps[name] : ''
  const originals = { ...deps }
  const keys = Object.keys(deps)
  const temporary = {}
  // 原生 preflight 读“已安装目录的 manifest”，所以仅把无关旧包范围切到其磁盘已装精确版本，避免其被再次拒绝；
  const installedExact = (key) => { try { const v = readJson(join(profileDir, 'node_modules', ...key.split('/'), 'package.json')); return v && typeof v.version === 'string' && parseVersion(v.version) !== null ? v.version : '0.0.0' } catch { return '0.0.0' } };
  for (const key of keys) temporary[key] = key === name ? (originalSpec || '0.0.0') : installedExact(key)
  if (!Object.hasOwn(temporary, name)) temporary[name] = '0.0.0'
  // 保留原始 key 顺序和未知字段；写入期间不碰依赖目录。保留真实目标包名和对它的原生版本检查。
  if (Object.keys(temporary).some((key) => temporary[key] !== originals[key])) {
    manifest.dependencies = temporary
    atomicReplaceFile(manifestFile, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'), info.mode & 0o777)
  }
  try {
    return await installOne(runner, profileName, profileDir, name, targetVersion, settings.registry, settings)
  } finally {
    const current = readJson(manifestFile)
    // 临时项精确版本与磁盘一致时 pnpm 不改它；若 pnpm 确实改了无关项或目标未安装，恢复其 manifest spec。
    const stillTemporary = (key) => temporary[key] !== originals[key]
    if (isPlainObject(current) && isPlainObject(current.dependencies)) {
      for (const key of Object.keys(temporary)) {
        if (!stillTemporary(key) || key === name) continue
        if (current.dependencies[key] === temporary[key]) current.dependencies[key] = originals[key]
      }
      if (current.dependencies[name] === '0.0.0' && originalSpec !== '') current.dependencies[name] = originalSpec
      else if (Object.hasOwn(current.dependencies, name) && !Object.hasOwn(originals, name) && current.dependencies[name] === '0.0.0') delete current.dependencies[name]
      atomicReplaceFile(manifestFile, Buffer.from(JSON.stringify(current, null, 2) + '\n'), info.mode & 0o777)
    } else {
      atomicReplaceFile(manifestFile, raw, info.mode & 0o777)
    }
  }
}


async function applyRegistryRepair(ctxRef, profileDir, profileName, candidate, settings, lang, record, itemRec) {
  const runner = cliRunner()
  if (runner === null) return { outcome: 'failed', detail: repairLangOf(lang) === 'en' ? 'dsh CLI entry not found; cannot install' : '找不到 dsh 命令行入口，无法安装' }
  const name = candidate.name
  const targetVersion = candidate.targetVersion
  if (typeof targetVersion !== 'string' || parseVersion(targetVersion) === null) return { outcome: 'failed', detail: 'target version unavailable' }
  const profileManifestBefore = readJson(join(profileDir, 'package.json'))
  const depsBefore = isPlainObject(profileManifestBefore?.dependencies) ? profileManifestBefore.dependencies : {}
  if (typeof depsBefore[name] !== 'string' || /^(?:link|file|workspace|portal|git|https?):/iu.test(depsBefore[name]) || !(String(candidate.auto) === 'true' && candidate.method === 'registry')) return { outcome: 'manual', detail: '该来源不是由本工具通过 registry 安全换装的 profile 依赖，需手动处理' }
  if (installedVersion(profileDir, name, null) !== String(candidate.version ?? '')) return { outcome: 'failed', detail: 'installed package changed since planning; refusing to replace' }
  const targetDir = join(profileDir, 'node_modules', ...name.split('/'))
  const recordDir = repairRecordDir(record.id)
  const backupPkg = join(recordDir, 'original-package', repairDirEscaped(name))
  const profileBackup = join(recordDir, 'original-profile')
  let linkTarget = ''
  try {
    const info = lstatSync(targetDir)
    if (info.isSymbolicLink()) linkTarget = readlinkSync(targetDir)
    cpSync(targetDir, backupPkg, { recursive: true, verbatimSymlinks: false })
  } catch (error) {
    return { outcome: 'failed', detail: 'could not back up installed package: ' + oneLine(error?.message ?? error, 180) }
  }
  const profileFiles = backupProfileFiles(profileDir, profileBackup)
  const currentVersion = installedVersion(profileDir, name, null)
  itemRec.rollback = { type: 'registry', name, linkTarget, profileFiles, toVersion: targetVersion, fromVersion: currentVersion ?? candidate.version ?? '' }
  itemRec.fromVersion = currentVersion ?? candidate.version ?? ''
  itemRec.toVersion = targetVersion
  itemRec.beforeRange = candidate.beforeRange ?? ''
  itemRec.afterRange = candidate.afterRange ?? ''
  itemRec.rollbackAvailable = true
  saveRepairRecord(record)
  repairing = { ...repairing, phase: 'installing', current: name }
  let outcome
  try {
    // 原生 runProfilePnpm 会对 profile 中所有依赖（含未选中的旧插件）做 preflight，
    // 本修复只改明确列出的目标；临时隔离其他依赖不参与本次 add，保留原始字节并最终恢复。
    outcome = await repairInstallWithIsolatedPreflight(runner, profileName, profileDir, name, targetVersion, settings, record)
  } catch (error) {
    outcome = { ok: false, detail: oneLine(error?.message ?? error, 220) }
  }
  repairClearCaches()
  if (outcome.ok !== true) {
    const back = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { force: true })
    return {
      outcome: back.ok ? 'rolled-back' : 'failed',
      verified: false,
      rollbackAvailable: !back.ok,
      detail: back.ok
        ? (repairLangOf(lang) === 'en' ? 'Install failed; original package restored: ' : '安装失败，已恢复原包：') + oneLine(outcome.detail ?? 'install failed', 220)
        : (repairLangOf(lang) === 'en' ? 'Install failed and restore failed: ' : '安装失败且恢复也失败：') + oneLine(outcome.detail ?? 'install failed', 160) + '；' + back.detail,
    }
  }
  const onDiskManifest = readJson(join(profileDir, 'node_modules', ...name.split('/'), 'package.json'))
  const onDiskVersion = installedVersion(profileDir, name, null)
  const host = repairHostVersion(ctxRef.ctx, candidate.hostVersion ?? null)
  const requirement = onDiskManifest ? dshRequirementOk(dshRequirementOf(onDiskManifest), host) : null
  if (onDiskVersion !== targetVersion || requirement === false) {
    const why = onDiskVersion !== targetVersion ? ('version on disk is ' + String(onDiskVersion ?? 'missing')) : 'installed manifest is still rejected by the current host'
    const back = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { force: true })
    return {
      outcome: back.ok ? 'rolled-back' : 'failed',
      verified: false,
      rollbackAvailable: !back.ok,
      detail: back.ok ? ('换装后校验失败，已恢复原包：' + why) : ('换装后校验失败且恢复失败：' + why + '；' + back.detail),
    }
  }
  let reload = null
  if (settings.hotReload) {
    repairing = { ...repairing, phase: 'reloading', current: name }
    reload = await hotApply(ctxRef.ctx, [])
    writeLog('reloaded', [reload?.status ?? 'none', reload?.reason ?? ''])
  }
  const afterProfileHashes = Object.fromEntries(SNAPSHOT_FILES.map((file) => [file, sha256File(join(profileDir, file))]))
  itemRec.rollback.afterProfileHashes = afterProfileHashes
  itemRec.rollback.afterPackageHash = repairTreeDigest(join(profileDir, 'node_modules', ...name.split('/')))
  saveRepairRecord(record)
  if (settings.hotReload !== true) {
    return { outcome: 'restart', verified: false, detail: '兼容版本 ' + targetVersion + ' 已写入磁盘；热生效已关闭，重启 DSH 后生效' }
  }
  const verify = await verifyRepairActivation(ctxRef.ctx, name)
  const reloadBad = reload !== null && (reload.status === 'failed' || reload.status === 'blocked' || (reload.status === 'restart' && !repairReloadIsRestartOnly(reload)))
  if (reloadBad) {
    const why = repairReloadDetail(reload) || 'hot reload rejected installed version'
    const back = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { force: true })
    return {
      outcome: back.ok ? 'rolled-back' : 'failed',
      verified: false,
      rollbackAvailable: !back.ok,
      detail: back.ok ? ('换装后宿主未激活，已恢复原包：' + why) : ('换装后宿主未激活且恢复失败：' + why + '；' + back.detail),
    }
  }
  if (reload !== null && repairReloadIsRestartOnly(reload)) {
    saveRepairRecord(record)
    return { outcome: 'restart', verified: false, detail: '兼容版本 ' + targetVersion + ' 已写入磁盘，需要重启 DSH 生效（' + (repairReloadDetail(reload) || 'no-hmr') + '）' }
  }
  if (verify.available === true) {
    if (verify.ok === true) {
      itemRec.verified = true
      saveRepairRecord(record)
      return { outcome: 'repaired', verified: true, detail: '已换装兼容版本 ' + targetVersion + ' 并由宿主回读确认激活' }
    }
    const back = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { force: true })
    return {
      outcome: back.ok ? 'rolled-back' : 'failed',
      verified: false,
      rollbackAvailable: !back.ok,
      detail: back.ok ? ('宿主回读未激活，已恢复原包：' + verify.detail) : ('宿主回读未激活且恢复失败：' + verify.detail + '；' + back.detail),
    }
  }
  if (settings.hotReload && reload?.status === 'done') {
    saveRepairRecord(record)
    return { outcome: 'repaired', verified: false, detail: '已换装兼容版本 ' + targetVersion + ' 并请求热重载；宿主未提供原生插件管理器，无法回读激活状态，请确认插件功能' }
  }
  return { outcome: 'restart', verified: false, detail: '兼容版本 ' + targetVersion + ' 已写入磁盘；未能确认热激活，请重启 DSH 后检查（' + (verify.detail || repairReloadDetail(reload) || 'hot reload unavailable') + '）' }
}

async function repairAll(ctxRef, options = {}) {
  if (repairing !== null || running !== null || switching !== null) {
    return { ok: false, status: 'busy', id: '', at: new Date().toISOString(), hostVersion: null, items: [], repaired: [], unrepaired: [], manual: [], detail: repairStrings(settingsOf(ctxRef.config).lang).busy }
  }
  const settings = settingsOf(ctxRef.config)
  const lang = repairLangOf(options.lang ?? settings.lang)
  const profileDir = profileDirOf(ctxRef.ctx)
  const profileName = repairProfileName(ctxRef.ctx, profileDir)
  repairSequence += 1
  const id = typeof options.id === 'string' && /^[A-Za-z0-9_-]{1,120}$/u.test(options.id) ? options.id : 'repair-' + Date.now() + '-' + repairSequence
  const startedAt = Date.now()
  repairing = { id, phase: 'planning', index: 0, total: 0, current: '', line: repairStrings(lang).planning, startedAt }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) {
    repairing = null
    return { ok: false, status: 'locked', id, at: new Date().toISOString(), hostVersion: null, items: [], repaired: [], unrepaired: [], manual: [], detail: repairStrings(lang).busyLock }
  }
  let record = null
  try {
    let plan
    try {
      plan = await buildRepairPlan(ctxRef.ctx, profileDir, settings, lang, { fresh: options.fresh === true, internal: true })
    } catch (error) {
      return { ok: false, status: 'failed', id, at: new Date().toISOString(), hostVersion: repairHostVersion(ctxRef.ctx), items: [], repaired: [], unrepaired: [], manual: [], detail: repairStrings(lang).failed + ': ' + oneLine(error?.message ?? error, 180) }
    }
    const candidates = Array.isArray(plan.candidates) ? plan.candidates : []
    const auto = candidates.filter((item) => item.auto === true && (item.method === 'manifest' || item.method === 'registry'))
    const manual = candidates.filter((item) => item.auto !== true)
    const hostVersion = plan.hostVersion ?? repairHostVersion(ctxRef.ctx)
    record = {
      id,
      at: new Date().toISOString(),
      profileDir,
      profileName,
      hostVersion,
      status: 'failed',
      items: [],
      manual: manual.map((item) => ({ name: item.name, version: item.version, locality: item.locality, method: item.method, outcome: 'manual', detail: item.reasonText + (item.advice ? ' ' + item.advice : ''), rollbackAvailable: false, verified: false })),
      rolledBack: false,
    }
    const reportItems = []
    const manualItems = manual.map((item) => ({ name: item.name, version: item.version, locality: item.locality, method: item.method, outcome: 'manual', detail: item.reasonText + (item.advice ? ' ' + item.advice : ''), rollbackAvailable: false, verified: false }))
    if (auto.length === 0) {
      const manualOnly = manual.length > 0
      record.status = manualOnly ? 'failed' : 'noop'
      record.repaired = []
      record.unrepaired = manual.map((item) => item.name)
      record.rollbackAvailable = false
      record.items = manualItems
      record.rollbackAvailable = false
      const pub = repairSaveLast(record, lang)
      return {
        ok: !manualOnly,
        status: record.status,
        id,
        at: record.at,
        hostVersion,
        items: manualItems,
        repaired: [],
        unrepaired: record.unrepaired,
        manual: manual.map((item) => item.name),
        detail: manualOnly ? repairStrings(lang).noAuto : repairStrings(lang).noop,
        reason: manualOnly ? repairStrings(lang).noAuto : repairStrings(lang).noop,
      }
    }
    repairing = { ...repairing, phase: 'repairing', total: auto.length, index: 0 }
    writeLog('repairStart', [auto.length])
    const repaired = []
    const unrepaired = []
    for (let i = 0; i < auto.length; i += 1) {
      const candidate = auto[i]
      repairing = { ...repairing, phase: 'repairing', index: i + 1, current: candidate.name, line: repairStrings(lang).repairing + ' ' + candidate.name }
      const itemRec = {
        name: candidate.name,
        version: candidate.version ?? '',
        locality: candidate.locality ?? '',
        method: candidate.method ?? '',
        outcome: 'failed',
        detail: '',
        beforeRange: candidate.beforeRange ?? '',
        afterRange: candidate.afterRange ?? '',
        verified: false,
        rollbackAvailable: false,
        rolledBack: false,
      }
      let result
      try {
        if (candidate.method === 'manifest') result = await applyManifestRepair(ctxRef, profileDir, profileName, candidate, settings, lang, record, itemRec)
        else if (candidate.method === 'registry') result = await applyRegistryRepair(ctxRef, profileDir, profileName, candidate, settings, lang, record, itemRec)
        else result = { outcome: 'manual', detail: candidate.reasonText ?? '' }
      } catch (error) {
        const detail = oneLine(error?.message ?? error, 240)
        let back = { ok: false, detail: 'no rollback target' }
        try {
          if (itemRec.rollback?.type === 'manifest') back = await rollbackManifestItem(ctxRef, settings, itemRec, false)
          else if (itemRec.rollback?.type === 'registry') back = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { force: true })
        } catch (rollbackError) { back = { ok: false, detail: oneLine(rollbackError?.message ?? rollbackError, 180) } }
        result = { outcome: back.ok ? 'rolled-back' : 'failed', verified: false, rollbackAvailable: !back.ok, detail: 'repair threw: ' + detail + (back.ok ? '；已回滚' : '') }
      }
      itemRec.outcome = result.outcome
      itemRec.detail = result.detail ?? ''
      itemRec.verified = result.verified === true
      if (result.outcome === 'repaired' && itemRec.verified !== true && settings.hotReload === true) itemRec.detail = (repairLangOf(lang) === 'en' ? 'Manifest/package changed and reload requested, but activation was not verified. ' : '已修改声明或包并请求热重载，但尚未验证激活。') + (itemRec.detail ?? '')
      itemRec.rollbackAvailable = itemRec.rollbackAvailable === true && itemRec.rolledBack !== true && result.rollbackAvailable !== false
      if (result.outcome === 'repaired') repaired.push(candidate.name)
      else if (result.outcome !== 'skipped') unrepaired.push(candidate.name)
      record.items.push(itemRec)
      reportItems.push({ ...itemRec, outcomeText: repairOutcomeText(itemRec.outcome, lang, itemRec.verified === true) })
      writeLog('repairItem', [candidate.name, candidate.method, itemRec.outcome, oneLine(itemRec.detail, 200)])
      saveRepairRecord(record)
    }
    const outcomes = record.items.map((item) => item.outcome)
    const hasRepaired = outcomes.includes('repaired')
    const hasRestart = outcomes.includes('restart')
    const hasBad = outcomes.some((o) => o === 'failed' || o === 'rolled-back' || o === 'manual')
    if (outcomes.every((o) => o === 'repaired')) record.status = 'repaired'
    else if (outcomes.every((o) => o === 'restart' || o === 'repaired') && hasRestart) record.status = hasRepaired || outcomes.length > 1 ? 'partial' : 'restart'
    else if (outcomes.every((o) => o === 'rolled-back')) record.status = 'rolled-back'
    else if (hasRepaired || hasRestart) record.status = 'partial'
    else record.status = 'failed'
    record.items = [...record.items, ...manualItems]
    record.repaired = repaired
    record.unrepaired = [...new Set([...unrepaired, ...manual.map((item) => item.name)])]
    record.rollbackAvailable = record.items.some((item) => repairItemRollbackable(item))
    record.manual = manual.map((item) => item.name)
    const lastPub = repairSaveLast(record, lang)
    record.detail = lastPub.statusText
    saveRepairRecord(record)
    return {
      ok: record.status === 'repaired' || record.status === 'restart',
      status: record.status,
      id,
      at: record.at,
      hostVersion,
      items: [...reportItems, ...manualItems.map((item) => ({ ...item, outcomeText: repairOutcomeText(item.outcome, lang) }))],
      repaired,
      unrepaired: record.unrepaired,
      manual: record.manual,
      detail: record.detail,
      reason: record.detail,
    }
  } catch (error) {
    const detail = oneLine(error?.message ?? error, 300)
    writeLog('repairFailed', [detail])
    return { ok: false, status: 'failed', id, at: new Date().toISOString(), hostVersion: repairHostVersion(ctxRef.ctx), items: record?.items ?? [], repaired: [], unrepaired: record?.items?.map((item) => item.name) ?? [], manual: record?.manual ?? [], detail: repairStrings(lang).failed + ': ' + detail, reason: repairStrings(lang).failed + ': ' + detail }
  } finally {
    repairing = null
    releaseProfileLock(lock)
    repairClearCaches()
  }
}

function beginRepair(ctxRef, options = {}) {
  if (repairing !== null || running !== null || switching !== null) return { started: false, busy: true, reason: repairStrings(settingsOf(ctxRef.config).lang).busy }
  const id = 'repair-' + Date.now() + '-' + (repairSequence + 1)
  const promise = repairAll(ctxRef, { ...options, id })
  promise.catch((error) => { writeLog('repairFailed', [oneLine(error?.message ?? error, 300)]) })
  return { started: true, id }
}

async function rollbackRepair(ctxRef, id, lang) {
  const settings = settingsOf(ctxRef.config)
  const l = repairLangOf(lang ?? settings.lang)
  const strings = repairStrings(l)
  if (repairing !== null || running !== null || switching !== null) return { ok: false, reason: strings.busy }
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/u.test(id)) return { ok: false, reason: strings.badId }
  const record = readRepairRecord(id)
  if (record === null) return { ok: false, reason: strings.noRecord }
  const profileDir = profileDirOf(ctxRef.ctx)
  if (record.profileDir !== profileDir) return { ok: false, reason: repairLangOf(l) === 'en' ? 'Repair record belongs to another profile' : '这条修复记录属于另一个 profile' }
  if (record.rolledBack === true) return { ok: true, unchanged: true, reason: strings.rolledBack }
  const items = Array.isArray(record.items) ? record.items.filter((item) => repairItemRollbackable(item)) : []
  if (items.length === 0) return { ok: false, reason: strings.noRollback }
  const lock = takeProfileLock(profileDir, new Date())
  if (!lock.ok) return { ok: false, reason: strings.busyLock }
  repairing = { id, phase: 'rolling-back', index: 0, total: items.length, current: '', line: strings.rollingBack, startedAt: Date.now() }
  const failures = []
  try {
    for (let i = 0; i < items.length; i += 1) {
      const itemRec = items[i]
      repairing = { ...repairing, phase: 'rolling-back', index: i + 1, current: itemRec.name, line: strings.rollingBack + ' ' + itemRec.name }
      let result
      try {
        if (itemRec.rollback?.type === 'manifest') result = await rollbackManifestItem(ctxRef, settings, itemRec, true)
        else if (itemRec.rollback?.type === 'registry') result = await restoreRegistryBackup(ctxRef, profileDir, settings, record, itemRec, { strict: true })
        else result = { ok: false, detail: 'unknown rollback type' }
      } catch (error) { result = { ok: false, detail: oneLine(error?.message ?? error, 200) } }
      if (result.ok === true) {
        itemRec.outcome = 'rolled-back'
        itemRec.verified = false
        itemRec.detail = (itemRec.detail ? itemRec.detail + '；' : '') + strings.rolledBack
        itemRec.rollbackAvailable = false
      } else {
        failures.push({ name: itemRec.name, detail: result.detail ?? 'rollback failed' })
      }
      writeLog('repairItem', [itemRec.name, 'rollback', result.ok === true ? 'rolled-back' : 'failed', oneLine(result.detail ?? '', 200)])
      saveRepairRecord(record)
    }
    const all = failures.length === 0
    record.rolledBack = all
    record.rolledBackAt = new Date().toISOString()
    record.status = all ? 'rolled-back' : 'failed'
    if (all) record.repaired = []
    record.detail = all ? strings.rolledBack : strings.rollbackPartial
    record.rollbackAvailable = record.items.some((item) => repairItemRollbackable(item))
    saveRepairRecord(record)
    repairSaveLast(record, l)
    repairClearCaches()
    return { ok: all, reason: all ? strings.rolledBack : strings.rollbackPartial + (failures.length ? '：' + failures.map((item) => item.name + ' ' + item.detail).join('; ') : '') }
  } finally {
    repairing = null
    releaseProfileLock(lock)
    repairClearCaches()
  }
}

function repairToolSummary(report, lang) {
  const strings = repairStrings(lang)
  const status = report?.status ?? 'failed'
  const detail = typeof report?.detail === 'string' && report.detail !== '' ? report.detail : ''
  const verifiedAll = (report?.items ?? []).every((item) => item.outcome !== 'repaired' || item.verified === true)
  const title = repairStatusText(status, lang, verifiedAll)
  return {
    status,
    reason: status === 'busy' || status === 'locked' ? (detail || title) : title + (detail && detail !== title ? (lang === 'en' ? ': ' : '：') + detail : ''),
    checked: Array.isArray(report?.items) ? report.items.length : 0,
    updates: [],
    installed: Array.isArray(report?.items) ? report.items.filter((item) => item.outcome === 'repaired' || item.outcome === 'restart').map((item) => item.name + '@' + (item.toVersion || item.version || '?') + ' [' + repairOutcomeText(item.outcome, lang, item.verified === true) + ']') : [],
    skipped: Array.isArray(report?.items) ? report.items.filter((item) => item.outcome === 'manual' || item.outcome === 'skipped').map((item) => item.name + (lang === 'en' ? ': ' : '：') + (item.detail || repairOutcomeText(item.outcome, lang))) : [],
    reload: status === 'restart' ? 'restart' : status === 'repaired' && (report?.items ?? []).every((item) => item.outcome !== 'repaired' || item.verified === true) ? 'done' : 'none',
    repaired: Array.isArray(report?.repaired) ? report.repaired : [],
    unrepaired: Array.isArray(report?.unrepaired) ? report.unrepaired : [],
    repair: status,
  }
}

function registerTool(ctx, config) {
  const tools = serviceOf(ctx, 'tools')
  if (tools === null || typeof tools.register !== 'function') return false
  const effect = propOf(ctx, 'effect')
  if (typeof effect !== 'function') return false
  const empty = { status: 'busy', reason: { code: 'runBusy' }, checked: 0, updates: [], installed: [], reload: 'none' }
  try {
    effect.call(ctx, () => tools.register({
      name: 'plugin_updater',
      description: '查可更新的 DSH 插件，装好后就地生效不重启',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['check', 'update', 'status', 'repair'],
            description: 'check 只查；update 查并装；status 看上一次的结果；repair 一键修复版本不兼容的已选插件（本地包只修声明，registry 包换装兼容版本；无法安全修复时给出诊断）',
          },
        },
        additionalProperties: false,
      },
      output: {
        presentationMeta: (_args, value) => ({ kind: 'plugin-updater', status: value?.status ?? 'done' }),
        schema: {
          type: 'object',
          properties: {
            status: { type: 'string' },
            reason: { type: 'string' },
            checked: { type: 'number' },
            updates: { type: 'array', items: { type: 'string' } },
            installed: { type: 'array', items: { type: 'string' } },
            skipped: { type: 'array', items: { type: 'string' } },
            reload: { type: 'string' },
            repaired: { type: 'array', items: { type: 'string' } },
            unrepaired: { type: 'array', items: { type: 'string' } },
            repair: { type: 'string' },
          },
          required: ['status'],
          additionalProperties: false,
        },
        render: (_args, value) => [{
          type: 'text',
          text: (settingsOf(config).lang === 'en' ? 'Plugin update · ' : '插件更新 · ') + (value?.reason || value?.status || ''),
        }],
      },
      execute: async (args) => {
        try {
          // 工具结果是给模型看的，也照设置里的语言出，别让 reason 变成 { code, args } 的裸 JSON。
          const lang = settingsOf(config).lang
          const action = args?.action === 'check' || args?.action === 'update' || args?.action === 'repair' ? args.action : 'status'
          if (action === 'repair') {
            const report = await repairAll({ ctx, config }, { lang })
            return repairToolSummary(report, lang)
          }
          if (action === 'status') {
            const seen = lastRun
            if (seen === null) return { status: 'done', reason: renderReason({ code: 'neverRun' }, lang), checked: 0, updates: [], installed: [], reload: 'none' }
            return {
              status: seen.status,
              // lastRun 的 updates 是 { name, from, to }，而 tools.register 的输出 schema
              // 把这一项声明成 string[]；新宿主会按 schema 校验，原样返回对象会直接报
              // 「value.updates[0] must be a string」并把工具结果丢弃。
              // reason 同样要先渲染成文字，不能把 { code, args } 塞进模板。
              reason: renderReason({ code: 'lastSummary', args: [seen.at, renderReason(seen.reason || seen.status, lang)] }, lang),
              checked: seen.checked,
              updates: seen.updates.map((item) => item.name + ' ' + (item.from || '?') + ' -> ' + (item.to || '?')),
              installed: seen.installed,
              reload: seen.reload,
            }
          }
          const report = await beginningRun(action, { ctx, config })
          if (report === null) return { ...empty, reason: renderReason(empty.reason, lang) }
          return {
            status: report.status,
            reason: renderReason(report.reason, lang),
            checked: report.checked,
            updates: report.updates.map((item) => item.name + ' ' + (item.current ?? '?') + ' -> ' + item.target),
            installed: report.installed.map((item) => item.name + '@' + item.version + (item.ok ? '' : ' !failed')),
            reload: report.reload?.status ?? 'none',
            skipped: report.skipped.map((item) => item.name + (lang === 'en' ? ': ' : '：') + renderReason(item.why, lang)),
          }
        } catch (error) {
          writeLog('toolFailed', [oneLine(error?.message ?? error, 300)])
          return {
            status: 'failed',
            reason: renderReason({ code: 'stateBroken' }, settingsOf(config).lang),
            checked: 0, updates: [], installed: [], reload: 'none',
          }
        }
      },
    }), 'dsh-aupdate: plugin_updater')
    return true
  } catch (error) {
    writeLog('toolUnavailable', [oneLine(error?.message ?? error, 300)])
    return false
  }
}

/**
 * 设置页的后端：一个小前缀路由。
 *
 * 客户端要读当前设置、写设置、立刻跑一次、看上次结果；这些都没法只靠 config 解决
 * （config 是宿主的，客户端改不到）。webServer 是插件注册 HTTP 的正式途径，
 * 取不到就用空实现降级 —— 没有它插件照样能自动更新，只是设置页会报告不可用。
 */
const ROUTE_PREFIX = '/api/dsh-aupdate'

function sendJson(res, status, value) {
  try {
    const body = JSON.stringify(value)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  } catch {}
}

/**
 * 谁能调这些路由。
 *
 * 浏览器里任何一个网页都能向 127.0.0.1 发请求，所以「只看 Host/Origin/回环地址」
 * 不算准入。宿主把这件事交给 connection 服务，这里只做转发：
 *
 * - 新宿主是 admit(req)，返回 { rejection: status } 信封；旧宿主是
 *   requestRejection(req)，直接返回状态码。两种拼写都要认，认错一种就会把
 *   鉴权整个关掉。
 * - 返回 undefined 才是放行。
 * - 服务不在、或调用抛错，一律当拒绝（503）。这里不能「降级成放行」——
 *   那等于宿主一抖动，设置页对全世界的网页开放。
 *
 * connection 故意不写进 inject：cordis 的注入是全或无的，多声明一个依赖会让
 * 整个作用域等一个可能永远不来的服务。改成每次请求惰性读一次。
 */
function admitRequest(scope, req, res) {
  const connection = serviceOf(scope, 'connection')
  // 必须回 true：调用点写的是 if (admitRequest(...)) return，回 undefined 的话
  // 请求照旧往下走，鉴权就形同虚设（写的时候真踩过一次）。
  const write = (status) => {
    try {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ error: 'unauthorized' }))
    } catch {}
    return true
  }
  if (connection === null) return write(503)
  // Cordis 4 的 reflect.get 返回的是 traceable 代理，不是服务实例本身。宿主 0.2.3 起，
  // 代理的 get 会把 authentication 这类「名字恰好也是已注册服务」的属性读取转发到调用方
  // ctx；本插件没 inject connection.authentication，于是 connection.admit() 内部读
  // this.authentication 会抛 without inject，被下面的 catch 收成 503。
  // 先用 Cordis 官方的原始实例符号解包，再以真实实例为 this 调用准入；符号读不到、
  // 值不是对象或宿主不给这个符号时退回 connection 原样调用，行为不变。
  // （思路来自 GitHub PR #3，AdekSisn215；这里移植到当前版本。）
  const original = propOf(connection, Symbol.for('cordis.original'))
  const realConnection = original !== undefined && original !== null && (typeof original === 'object' || typeof original === 'function')
    ? original
    : connection
  let status
  try {
    const admit = propOf(realConnection, 'admit')
    if (typeof admit === 'function') {
      const verdict = admit.call(realConnection, req)
      status = verdict && typeof verdict === 'object' ? verdict.rejection : undefined
    } else {
      const reject = propOf(realConnection, 'requestRejection')
      if (typeof reject !== 'function') return write(503)
      status = reject.call(realConnection, req)
    }
  } catch {
    return write(503)
  }
  if (status === undefined || status === null) return false
  return write(typeof status === 'number' ? status : 403)
}

function readBody(req, maxBytes = 65536) {
  return new Promise((settle) => {
    let size = 0
    const chunks = []
    let done = false
    const finish = (value) => {
      if (done) return
      done = true
      settle(value)
    }
    req.on('data', (chunk) => {
      size += chunk.length
      // 设置项都很小，默认 64KB 一定是打错了，直接丢；导入快照要单独放大上限。
      if (size > maxBytes) {
        finish(null)
        try { req.destroy() } catch {}
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        finish(text === '' ? {} : JSON.parse(text))
      } catch {
        finish(null)
      }
    })
    req.on('error', () => finish(null))
    // 没人发数据时别一直挂着。
    setTimeout(() => finish(null), 10000).unref?.()
  })
}

function settingsSnapshot(config, ctxRef, lang) {
  const settings = settingsOf(config)
  // 备份 / 体检 / 冲突 / 勾选清单四项出自同一趟扫描，共用一份 30 秒缓存。
  // 读失败就整组给空数组：设置页照常能开，只是这四块暂时没内容。
  let scan = { backups: [], health: [], conflicts: [], packages: [] }
  try {
    scan = scanOf(profileDirOf(ctxRef?.ctx ?? null), settings)
  } catch {}
  const split = applyConflictIgnore(scan.conflicts, settings)
  return {
    settings,
    overrides: readOverrides(),
    // 「关于 aupdate」显示用；随 package.json 自动更新，无需手改前端。
    version: pluginVersion,
    // 这台宿主真正在跑的 DSH 版本：兼容性预检就是按它比的，界面也要能看见它。
    dshVersion: dshVersion(),
    // 生效的安装源（'' = 跟随 pnpm）。
    registry: settings.registry,
    // 运行中的进度：没在跑时为 null，设置页据此决定要不要显示进度条。
    progress: progress === null ? null : { ...progress },
    switching: switching !== null,
    running: running !== null,
    cancelRequested: running !== null && cancelRequested === true,
    // 只有检查/安装阶段能取消；生效阶段子进程已退出，界面据此隐藏取消按钮。
    cancellable: running !== null && progress !== null && (progress.phase === 'checking' || progress.phase === 'installing'),
    lastRun: lastRun === null ? null : {
      status: lastRun.status,
      reason: renderReason(lastRun.reason, lang),
      at: lastRun.at,
      checked: lastRun.checked,
      updates: lastRun.updates,
      installed: lastRun.installed,
      lagged: Array.isArray(lastRun.lagged) ? lastRun.lagged : [],
      blocked: Array.isArray(lastRun.blocked) ? lastRun.blocked : [],
      deferred: Array.isArray(lastRun.deferred) ? lastRun.deferred : [],
      reload: lastRun.reload,
      reloadInactive: lastRun.reloadInactive ?? null,
      snapshot: lastRun.snapshot ?? '',
    },
    // 设置页把已装插件列成勾选框，用户勾就行，不用照着手抄包名。
    // 每项带上已装版本，勾的时候能看见自己勾的是哪个版本。
    packages: scan.packages,
    path: settingsPath(),
    history: readHistory().slice(0, 40),
    historyPath: historyPath(),
    // 下一轮什么时候跑：设置页把它直接显示出来，用户不用自己推算。
    // 调度器已经把「这一轮真实等多久」记在 pendingMinutes 上，优先用它；
    // 取不到（比如定时器还没排上）才退回按当前规则现算。
    nextInMinutes: typeof ctxRef?.pendingMinutes === 'number'
      ? ctxRef.pendingMinutes
      : nextDelayMinutes(settings, new Date()),
    // 被抑制的 pkg@版本：让人看得见「为什么这个包不更新了」。
    failures: readFailures().slice(0, 20).map((row) => {
      const at = Date.parse(String(row.at ?? ''))
      const until = Number.isFinite(at) && settings.suppressHours > 0
        ? new Date(at + settings.suppressHours * 3600_000).toISOString()
        : null
      return { key: row.key, at: row.at, until: until !== null && Date.parse(until) > Date.now() ? until : null }
    }),
    failurePath: failurePath(),
    // 动手前留的现场：设置页把它显示出来，出问题时有地方可查。
    snapshotPath: snapshotRoot(),
    // 三个实际落盘目录：界面直接显示，用户不用去猜「到底存哪儿了」。
    paths: {
      backups: backupRoot(),
      versionSnapshots: versionSnapshotRoot(),
      snapshots: snapshotRoot(),
      exports: exportsRoot(),
      // 插件数据所在目录（不跟 backupRoot 走），界面上用来说明数据从哪来。
      data: dataHome(),
    },
    // 按包备份：界面要能列出「这个包还留过哪几份」，恢复按钮就从这里出。
    backups: scan.backups,
    // 整包版本快照：只有清单（id/时间/包数），不含包体，几十字节一条。
    versionSnapshots: listVersionSnapshots(),
    // 体检与冲突：确定性的事实直接展示，启发式的项明确标成「提示」。
    health: scan.health,
    // 只返回未被忽略的：忽略的意思是「别再出现在我眼前」。
    // dropped 单独给出去，界面上只在有忽略项时显示一句「已忽略 N 条 · 全部恢复」，
    // 这样既能确认忽略生效了，又留了一个反悔的入口。
    conflicts: split.kept,
    conflictsIgnored: split.dropped,
    // 兼容修复的轻量状态；完整计划由 GET /repair 按需读取，避免 /state 轮询触发全盘扫描或网络请求。
    repair: repairLiteSnapshot(lang),
    // 宿主的插件管理服务：只探测、不调用。这里把本机实际拿到的方法列出来，
    // 用来判断后续能不能用它替代市场自己的安装方案。
    // 保留期限也放在 state 里：设置页显示当前选择，并且按它算出「下次会清掉什么」。
    retention: {
      historyDays: settings.historyRetentionDays,
      logDays: settings.logRetentionDays,
      backupDays: settings.backupRetentionDays,
    },
    // 为什么这一轮没动手：设置页把这两个直接显示出来，用户不用翻日志猜。
    // 尤其 sessionIdleMinutes —— 它太短会挡住大半夜的更新，太长又不该挡，
    // 得让人一眼看到「现在到底算不算闲」。
    gate: (() => {
      try {
        const profileDir = profileDirOf(ctxRef?.ctx ?? null)
        const lockFile = profileLockPath(profileDir)
        const held = existsSync(lockFile)
        return {
          idleOnly: settings.idleOnly,
          sessionIdleMinutes: settings.sessionIdleMinutes,
          maxPerCycle: settings.maxPerCycle,
          sessionAgeMinutes: (() => {
            const age = sessionAgeMinutes(new Date())
            return age === null ? null : Math.round(age * 10) / 10
          })(),
          lock: held ? lockHolder(lockFile) : '',
        }
      } catch {
        return null
      }
    })(),
  }
}

function registerRoutes(scope, ctxRef) {
  const webServer = serviceOf(scope, 'webServer')
  if (webServer === null || typeof webServer.register !== 'function') return false
  // DSH 0.2.2 起 WebServer 在调用路由前完成准入，并把 Peer 作为第三个参数传进来
  // （匿名路由上它可能是 undefined，所以用 arguments 个数判断，而不是 truthy）。
  // 0.3 的 connection.admit() 内部要读 connection.authentication；从动态 inject
  // 作用域取到的连接服务没有注入这个子服务，再调一次会抛 without inject，被
  // admitRequest 的 catch 变成 503，整个设置页读到「后端路由没起来」。
  // 因此宿主已经把关时直接相信它；老宿主不传第三个参数，仍走下面的兜底。
  const handler = async (req, res, ...admittedByHost) => {
    try {
      // 先过宿主准入，再碰任何设置或文件。读接口也过：/state 里有全量设置，
      // /logs 会读磁盘上的日志文件，都不该由任意网页拿到。
      if (admittedByHost.length === 0 && admitRequest(scope, req, res)) return
      const url = new URL(req.url ?? '/', 'http://localhost')
      const suffix = url.pathname.slice(ROUTE_PREFIX.length)
      const method = req.method ?? 'GET'
      if (method === 'GET' || method === 'HEAD') {
        if (suffix === '/state') {
          sendJson(res, 200, settingsSnapshot(ctxRef.config, ctxRef, url.searchParams.get('lang')))
          return
        }
        if (suffix === '/repair') {
          const lang = url.searchParams.get('lang') ?? settingsOf(ctxRef.config).lang
          const state = await getRepairState(ctxRef, lang, url.searchParams.get('fresh') === '1')
          sendJson(res, 200, state)
          return
        }
        if (suffix === '/logs') {
          sendJson(res, 200, readLogTail(url.searchParams.get('lines'), url.searchParams.get('lang')))
          return
        }
        if (suffix === '/notes') {
          // 某一版的更新说明。按需触发：只有用户在版本列表里点开某一版才会请求。
          // 取不到就返回空 body，界面显示「没有找到说明」，绝不让列表本身报错。
          const target = url.searchParams.get('name') ?? ''
          const version = url.searchParams.get('version') ?? ''
          if (target === '' || version === '') {
            sendJson(res, 400, { error: 'missing name or version' })
            return
          }
          try {
            const notes = await releaseNotesOf(profileDirOf(ctxRef.ctx), target, version)
            sendJson(res, 200, notes ?? { body: '', source: '', url: '' })
          } catch (error) {
            writeLog('notesFailed', [target, version, oneLine(error?.message ?? error, 160)])
            sendJson(res, 200, { body: '', source: '', url: '' })
          }
          return
        }
        if (suffix === '/versions') {
          // 一次只看一个包的版本列表：整页一次拉一排包，镜像上会很慢。
          const target = url.searchParams.get('name') ?? ''
          if (target === '') {
            sendJson(res, 400, { error: 'missing name' })
            return
          }
          try {
            const live = settingsOf(ctxRef.config)
            const profileDir = profileDirOf(ctxRef.ctx)
            const fresh = url.searchParams.get('fresh') === '1'
            // 手动点「版本列表」是显式查看，即使没开自动 GitHub 检查也把 GitHub 版本列出来供切换。
            const ghSource = githubSourceForPackage(profileDir, target, { ...live, githubReleaseCheck: true }, null)
            let listed
            try {
              // fresh=1 绕过 5 分钟缓存：刚发了新版时，等缓存过期才看见没有道理。
              listed = await publishedVersions(target, live.registry, fresh)
            } catch (npmError) {
              // 本地 file: tgz 包可能根本没发到 npm：只要它有 GitHub Release 来源，
              // 就不让 npm 的 404 把版本列表整个拖垮，改用 GitHub Release 列表。
              if (ghSource === null) throw npmError
              listed = { name: target, latest: '', tag: 'github', tagVersion: '', total: 0, versions: [], source: 'github' }
            }
            if (ghSource !== null) {
              try {
                const releases = await githubReleases(ghSource.repo, fresh)
                const byVersion = new Map(listed.versions.map((row) => [row.version, row]))
                for (const release of releases) {
                  const ver = normalizeVersionLabel(release?.tag_name)
                  if (ver === null) continue
                  if (byVersion.has(ver)) {
                    byVersion.get(ver).source = byVersion.get(ver).source ?? 'npm'
                    continue
                  }
                  byVersion.set(ver, { version: ver, need: '', ok: null, source: 'github' })
                }
                const merged = [...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version))
                listed = { ...listed, versions: merged.slice(0, 100), githubRepo: ghSource.repo }
              } catch (error) {
                writeLog('githubVersionsFailed', [target, oneLine(error?.message ?? error, 120)])
              }
            }
            // 带上「这台宿主上加载失败过」的版本，界面直接把那些行标出来、按钮禁用。
            // 用 badVersionOf 而不是直接读文件：它会过滤掉「在别的 DSH 版本上炸的」记录，
            // 换了宿主之后那条结论就过时了，不该继续把版本标红。
            const bad = readFailures()
              .filter((row) => typeof row.key === 'string' && row.key.startsWith('load!' + target + '@'))
              .map((row) => ({ version: row.key.slice(('load!' + target + '@').length), detail: oneLine(row.detail ?? '', 160), dsh: row.dsh ?? '' }))
              .filter((row) => badVersionOf(target, row.version) !== null)
            sendJson(res, 200, { ...listed, installed: installedVersion(profileDir, target, null), bad })
          } catch (error) {
            sendJson(res, 502, { error: oneLine(error?.message ?? error, 200) })
          }
          return
        }
        sendJson(res, 404, { error: 'unknown endpoint' })
        return
      }
      if (method === 'POST') {
        if (suffix === '/state') {
          const body = await readBody(req)
          if (body === null) {
            sendJson(res, 400, { error: 'bad json' })
            return
          }
          const result = writeOverrides(body)
          if (!result.ok) {
            sendJson(res, 500, { error: result.error })
            return
          }
          writeLog('settingsChanged', [Object.keys(body)])
          // 改完立刻按新设置重排，否则要等下一次触发才换节奏。
          try {
            if (typeof ctxRef.reschedule === 'function') ctxRef.reschedule()
          } catch (error) {
            writeLog('rescheduleFailed', [oneLine(error?.message ?? error, 200)])
          }
          sendJson(res, 200, settingsSnapshot(ctxRef.config, ctxRef, url.searchParams.get('lang')))
          return
        }
        if (suffix === '/registry/test') {
          const body = await readBody(req)
          const target = typeof body?.url === 'string' ? body.url.trim().replace(/\/+$/u, '') : ''
          if (!/^https?:\/\/[^\s]+$/iu.test(target)) {
            sendJson(res, 400, { ok: false, url: target, ms: 0, detail: 'not http(s)' })
            return
          }
          // 两支一起发、谁先答应用谁：/-/ping 在大陆镜像上有时要 15 秒，根地址只要 0.3 秒，
          // 串行探测会把能用的镜像报成连不上。整次 5 秒封顶。
          const probe = async (url) => {
            const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
            return response.ok
          }
          const started = Date.now()
          const [ping, root] = await Promise.allSettled([probe(target + '/-/ping'), probe(target + '/')])
          const ok = (ping.status === 'fulfilled' && ping.value === true) || (root.status === 'fulfilled' && root.value === true)
          sendJson(res, 200, { ok, url: target, ms: Date.now() - started })
          return
        }
        if (suffix === '/versions/clear') {
          // 把「这一版加载不起来」的记录清掉，让用户能重试一次。
          // 没有这个入口，一条误判就会把那个版本永久钉死。
          const body = await readBody(req)
          const target = typeof body?.name === 'string' ? body.name : ''
          const version = typeof body?.version === 'string' ? body.version : ''
          if (target === '' || version === '') {
            sendJson(res, 400, { error: 'missing name or version' })
            return
          }
          clearBadVersion(target, version)
          versionsCache.clear()
          writeLog('badVersionCleared', [target, version])
          sendJson(res, 200, { ok: true, name: target, version })
          return
        }
        if (suffix === '/conflicts/ignore') {
          // 忽略一条冲突结论。忽略的是这条结论，不是那个包：
          // 同一个包在别的检查里出问题仍然会报出来。
          const body = await readBody(req)
          // key 可以是单个字符串，也可以是数组（「全部恢复」一次传多条）。
          const keys = (Array.isArray(body?.keys) ? body.keys : [body?.key])
            .filter((item) => typeof item === 'string' && item !== '')
          const undo = body?.undo === true
          if (keys.length === 0) {
            sendJson(res, 400, { error: 'missing key' })
            return
          }
          const key = keys.join(',')
          const live = settingsOf(ctxRef.config)
          const drop = new Set(keys)
          const current = live.conflictIgnore.filter((item) => !drop.has(item))
          const next = undo ? current : [...current, ...keys.filter((item) => !live.conflictIgnore.includes(item))]
          const result = writeOverrides({ conflictIgnore: next })
          if (!result.ok) {
            sendJson(res, 500, { error: result.error })
            return
          }
          writeLog('conflictIgnored', [key, undo ? 'undo' : 'ignore'])
          sendJson(res, 200, { ok: true, key, ignored: !undo, settings: settingsSnapshot(ctxRef.config, ctxRef, url.searchParams.get('lang')) })
          return
        }
        if (suffix === '/snapshots') {
          // 拍一张版本快照：把当前所有已装插件的版本记下来。
          const body = await readBody(req)
          const outcome = createVersionSnapshot(ctxRef, typeof body?.note === 'string' ? body.note : '')
          writeLog('snapshotCreateRequest', [outcome.ok === true, outcome.id ?? (outcome.reason?.code ?? '')])
          sendJson(res, outcome.ok ? 200 : 409, {
            ...outcome,
            snapshots: listVersionSnapshots(),
          })
          return
        }
        if (suffix === '/snapshots/export-to') {
          // 导出到磁盘（备份目录下的 aupdate-exports/），不是浏览器下载。
          const body = await readBody(req)
          const id = typeof body?.id === 'string' ? body.id : ''
          const outcome = exportVersionSnapshot(id)
          sendJson(res, outcome.ok ? 200 : 409, {
            ...outcome,
            reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')),
            exportsPath: exportsRoot(),
          })
          return
        }
        if (suffix === '/snapshots/delete') {
          const body = await readBody(req)
          const id = typeof body?.id === 'string' ? body.id : ''
          const outcome = deleteVersionSnapshot(id)
          sendJson(res, outcome.ok ? 200 : 409, {
            ...outcome,
            reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')),
            snapshots: listVersionSnapshots(),
          })
          return
        }
        if (suffix === '/backups/delete') {
          const body = await readBody(req)
          const outcome = deletePackageBackup(body?.name, body?.version)
          if (outcome.ok === true) invalidateScanCache()
          sendJson(res, outcome.ok ? 200 : 409, {
            ...outcome,
            reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')),
          })
          return
        }
        if (suffix === '/snapshots/import') {
          // 从文件导入：把别处导出的 JSON 收进来，之后在列表里点恢复。
          // 只落盘、不立即执行——「导入」不该顺手改动当前环境。
          const body = await readBody(req, 64 * 1024 * 1024)
          if (body === null) {
            sendJson(res, 400, { error: 'bad json or too large' })
            return
          }
          const imported = importVersionSnapshot(body?.snapshot ?? body)
          if (imported.ok !== true) {
            sendJson(res, 409, { ...imported, snapshots: listVersionSnapshots() })
            return
          }
          writeLog('snapshotImport', [imported.id, imported.count, imported.configBytes, imported.data])
          sendJson(res, 200, { ...imported, snapshots: listVersionSnapshots() })
          return
        }
        if (suffix === '/snapshots/restore') {
          // 按某张快照恢复：只装与目标不一致的包，一致的完全不动。
          const body = await readBody(req)
          const id = typeof body?.id === 'string' ? body.id : ''
          if (id === '') {
            sendJson(res, 400, { error: 'missing id' })
            return
          }
          try {
            const outcome = await restoreVersionSnapshot(ctxRef, id, body)
            sendJson(res, outcome.ok ? 200 : 409, {
              ...outcome,
              reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')),
              snapshots: listVersionSnapshots(),
            })
          } catch (error) {
            writeLog('snapshotRestoreFailed', [id, oneLine(error?.message ?? error, 200)])
            sendJson(res, 500, { error: 'internal' })
          }
          return
        }
        if (suffix === '/restore') {
          // 从按包备份里把某个版本目录原样搬回 node_modules。
          // 不重新跑 pnpm、不碰网络，比回滚那次安装快得多。
          const body = await readBody(req)
          const target = typeof body?.name === 'string' ? body.name : ''
          const version = typeof body?.version === 'string' ? body.version : ''
          if (target === '' || version === '') {
            sendJson(res, 400, { error: 'missing name or version' })
            return
          }
          const outcome = await restoreBackup(ctxRef, target, version)
          writeLog('restoreRequest', [target, version, outcome.ok === true, outcome.reason?.code ?? ''])
          sendJson(res, outcome.ok ? 200 : 409, { ...outcome, reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')) })
          return
        }
        if (suffix === '/uninstall') {
          // 最小场景：用户在版本页明确点删除。确认在前端做，这里只执行。
          const body = await readBody(req)
          const target = typeof body?.name === 'string' ? body.name : ''
          if (target === '') {
            sendJson(res, 400, { error: 'missing name' })
            return
          }
          const live = settingsOf(ctxRef.config)
          const outcome = await uninstallOne(ctxRef, target, live.registry)
          writeLog('uninstallRequest', [target, outcome.ok === true, outcome.reason?.code ?? ''])
          sendJson(res, outcome.ok ? 200 : 409, { ...outcome, reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')) })
          return
        }
        if (suffix === '/switch') {
          const body = await readBody(req)
          const target = typeof body?.name === 'string' ? body.name : ''
          const version = typeof body?.version === 'string' ? body.version : ''
          if (target === '' || version === '') {
            sendJson(res, 400, { error: 'missing name or version' })
            return
          }
          const outcome = await switchVersion(ctxRef, target, version, { manual: true })
          sendJson(res, outcome.ok ? 200 : 409, {
            ...outcome,
            reason: outcome.reason === undefined ? '' : renderReason(outcome.reason, url.searchParams.get('lang')),
          })
          return
        }
        if (suffix === '/rollback') {
          const body = await readBody(req)
          const target = typeof body?.name === 'string' ? body.name : ''
          if (target === '') {
            sendJson(res, 400, { error: 'missing name' })
            return
          }
          const outcome = await rollbackOne(ctxRef, target)
          writeLog('rollbackRequest', [target, outcome.ok === true, outcome.reason ?? ''])
          sendJson(res, outcome.ok ? 200 : 409, { ...outcome, reason: renderReason(outcome.reason, url.searchParams.get('lang')) })
          return
        }
        if (suffix === '/cleanup') {
          // 用户手动点「立即清理」：用当前设置跑一遍，回报删了多少条。
          const live = settingsOf(ctxRef.config)
          const now = new Date()
          const removedHistory = pruneHistory(live.historyRetentionDays, now)
          const removedLog = pruneLog(live.logRetentionDays, now)
          const removedBackups = pruneBackupsByAge(live.backupRetentionDays, now)
          if (removedHistory > 0) writeLog('cleaned', ['更新记录', removedHistory, live.historyRetentionDays])
          if (removedLog > 0) writeLog('cleaned', ['运行日志', removedLog, live.logRetentionDays])
          if (removedBackups > 0) writeLog('cleaned', ['按包备份', removedBackups, live.backupRetentionDays])
          const lang = logLangOf(url.searchParams.get('lang'))
          sendJson(res, 200, {
            history: removedHistory,
            log: removedLog,
            backups: removedBackups,
            days: { history: live.historyRetentionDays, log: live.logRetentionDays, backup: live.backupRetentionDays },
            message: removedHistory === 0 && removedLog === 0
              ? LOG_TEMPLATES[lang].cleanSkipped('更新记录 / 运行日志')
              : LOG_TEMPLATES[lang].cleaned(removedHistory + removedLog > 0 ? '记录与日志' : '', removedHistory + removedLog, Math.max(live.historyRetentionDays, live.logRetentionDays)),
          })
          return
        }
        if (suffix === '/run/cancel') {
          const cancelled = cancelActiveRun()
          if (cancelled) writeLog('runCancelRequested', [])
          sendJson(res, 200, { ok: true, cancelled })
          return
        }
        if (suffix === '/repair') {
          const body = await readBody(req, 4096)
          if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(res, 400, { error: 'bad json' })
            return
          }
          const lang = url.searchParams.get('lang') ?? settingsOf(ctxRef.config).lang
          const started = beginRepair(ctxRef, { lang, fresh: body.fresh === true })
          sendJson(res, 200, started)
          return
        }
        if (suffix === '/repair/rollback') {
          const body = await readBody(req, 4096)
          if (body === null || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(res, 400, { error: 'bad json' })
            return
          }
          const lang = url.searchParams.get('lang') ?? settingsOf(ctxRef.config).lang
          const outcome = await rollbackRepair(ctxRef, typeof body.id === 'string' ? body.id : '', lang)
          const state = await getRepairState(ctxRef, lang, true)
          sendJson(res, outcome.ok === true ? 200 : 409, { ...outcome, repair: state })
          return
        }
        if (suffix === '/run') {
          const body = await readBody(req)
          const mode = body?.mode === 'check' ? 'check' : 'update'
          // 不等整轮跑完再回话：一轮里装 N 个包，最坏要 N × 420 秒，
          // 把 HTTP 请求挂在那里几分钟，连接先超时，前端反而拿不到结果。
          // 这里只确认「已经开跑」，结果由客户端轮询 /state 里的 lastRun 拿到。
          const promise = beginningRun(mode, ctxRef, {
            names: Array.isArray(body?.names) ? body.names : [],
            fresh: body?.fresh === true,
            force: body?.force === true,
          })
          if (promise === null) {
            sendJson(res, 200, { started: false, reason: renderReason({ code: 'alreadyRunning' }, url.searchParams.get('lang')) })
            return
          }
          // 兜住异步失败：没人 await 这个 promise，未处理的拒绝会让宿主报错。
          promise.catch((error) => {
            writeLog('runRejected', [oneLine(error?.message ?? error, 300)])
          })
          sendJson(res, 200, { started: true })
          return
        }
        sendJson(res, 404, { error: 'unknown endpoint' })
        return
      }
      sendJson(res, 405, { error: 'method not allowed' })
    } catch (error) {
      writeLog('routeFailed', [oneLine(error?.message ?? error, 300)])
      try { sendJson(res, 500, { error: 'internal' }) } catch {}
    }
  }
  try {
    const effect = propOf(scope, 'effect')
    const register = () => webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler })
    if (typeof effect === 'function') {
      effect.call(scope, register, 'dsh-aupdate: settings routes')
      writeLog('routeReady', [ROUTE_PREFIX])
      return true
    }
    register()
    writeLog('routeReadyNoScope', [ROUTE_PREFIX])
    return true
  } catch (error) {
    writeLog('routeRegisterFailed', [oneLine(error?.message ?? error, 300)])
    return false
  }
}

export { snapshotPackageRows, collectDataFiles, dataOwnerOf, dataHome, cleanBackupRoot, versionSnapshotRoot, backupRoot, exportsRoot, exportVersionSnapshot, deleteVersionSnapshot, deletePackageBackup, importVersionSnapshot, createVersionSnapshot, listVersionSnapshots, restoreVersionSnapshot, versionSnapshotFile, dataNameKeys, dataFilesOf, aupdateHome, restoreManifests, splitAnswers, policyRejectionOf, installBatch, installOne, compareVersions, satisfiesRange, dshRequirementOf, dshRequirementOk, upgradeVerdict, pickRollbackTarget, readHistory, historyPath, distTagFor, cliRunner, dependencyList, installedVersion, registryTags, hotApply, runCycle, settingsOf, readOverrides, writeOverrides, takeProfileLock, releaseProfileLock, sessionAgeMinutes, activityReasons, settingsSnapshot, snapshotProfile, snapshotRoot, pruneSnapshots, nextDelayMinutes, readLogTail, logPath, pruneAll, pruneHistory, pruneLog, conflictsOf, conflictKey, applyConflictIgnore, healthOf, backupPackage, listBackups, pidAlive, looksLikeManager, toolNamesOf, pruneBackupsByAge, repositoryOf, extractVersionNotes, releaseNotesOf, admitRequest, activationFailureOf, fastFetchEnv, buildApprovalOf, cancelActiveRun, runOnce, planManifestRepair, scanLegacyRemote, buildRepairPlan, getRepairState, repairAll, beginRepair, rollbackRepair, verifyRepairActivation, repairSerializeManifest, repairRoot, repairStatusText, repairOutcomeText, parseVersion }

export function apply(ctx, config) {
  const ctxRef = { ctx, config }
  const settings = settingsOf(config)
  const timers = []

  // 工具放在动态 inject 作用域里注册：热重载时 tools 服务可能还没就绪，
  // 一次性注册会静默失败且永不重试；作用域会在服务重新出现时重放。
  let toolService = null
  const offerTool = (scope) => {
    try {
      const tools = serviceOf(scope, 'tools')
      if (tools === null || typeof tools.register !== 'function') {
        writeLog('toolRegistered', [false])
        return
      }
      if (toolService === tools) return
      toolService = tools
      const ok = registerTool(scope, config)
      writeLog('toolRegistered', [ok === true])
    } catch (error) {
      writeLog('toolRegisterThrew', [oneLine(error?.message ?? error, 300)])
    }
  }
  // 路由和工具是同一类问题：apply 执行时 webServer 可能还没就绪，
  // 一次性取服务会静默失败且永不重试。同样放进动态 inject 作用域里重放。
  let routeService = null
  // 注册成功过就再也不注册：宿主对同一个 prefix 第二次注册会抛
  // "duplicate prefix route"，而那正是热重载后两个实例并存时发生的事。
  let routeDone = false
  const offerRoutes = (scope) => {
    if (routeDone) return
    try {
      const webServer = serviceOf(scope, 'webServer')
      if (webServer === null || typeof webServer.register !== 'function') {
        writeLog('webServerMissing', [])
        return
      }
      if (routeService === webServer) return
      const ok = registerRoutes(scope, ctxRef)
      if (ok) {
        routeService = webServer
        routeDone = true
      }
    } catch (error) {
      // 已经有人挂上了同一个 prefix（多半是上一个实例还没卸干净）：这不是故障，
      // 复用那条路由即可，别再往日志里写一条看起来像错误的行。
      const text = oneLine(error?.message ?? error, 300)
      if (/duplicate prefix route/iu.test(text)) {
        routeDone = true
        writeLog('routeAlreadyMounted', [ROUTE_PREFIX])
        return
      }
      writeLog('routeRegisterThrew', [text])
    }
  }
  const inject = propOf(ctx, 'inject')
  if (typeof inject === 'function') {
    // 兜底：inject 的作用域回调只在依赖齐备时重放，若是宿主不认 webServer
    // 这个依赖名，回调可能永远不来。所以先就地抢一次，拿不到再等重放。
    offerRoutes(ctx)
    try {
      const fiber = inject.call(ctx, ['tools', 'webServer'], (scope) => {
        offerTool(scope)
        offerRoutes(scope)
      })
      Promise.resolve(fiber).catch((error) => {
        writeLog('toolScopeEnded', [oneLine(error?.message ?? error, 300)])
      })
    } catch (error) {
      writeLog('toolUnavailable', [oneLine(error?.message ?? error, 300)])
      offerTool(ctx)
      offerRoutes(ctx)
    }
  } else {
    offerTool(ctx)
    offerRoutes(ctx)
  }

  const runSafely = (mode) => {
    const go = async () => {
      try {
        const report = await beginningRun(mode, ctxRef)
        if (report !== null) writeLog('cycle', [mode, report.status, report.reason])
      } catch (error) {
        writeLog('cycleThrew', [oneLine(error?.message ?? error, 300)])
      }
    }
    void go()
  }

  /**
   * 定期清理。
   *
   * 放在每次定时器触发前，而不是另起一个定时器：调度器本来就按当前设置走，
   * 清理跟着它走就不会出现「两个节奏各跑各的、改了设置只有一个生效」。
   * 启动时也跑一次（见下面的 pruneAll(settings, new Date())），保证长时间不开
   * DSH 的用户一进来就看不到过期记录。
   */
  const runCleanup = () => {
    try {
      pruneAll(settingsOf(ctxRef.config), new Date())
    } catch (error) {
      writeLog('routeFailed', [oneLine(error?.message ?? error, 200)])
    }
  }
  runCleanup()

  /**
   * 定时器改成「每次重排」，而不是一次性 setInterval。
   *
   * setInterval 把间隔焊死在注册那一刻：用户在设置页把间隔从 1440 分钟改成 60，
   * 旧定时器还会按 1440 走，等于设置没生效。现在每次触发后按当前设置重新排，
   * 设置页改完顺手重排一次，改完立刻按新节奏走。
   *
   * 这里不因为启动时 enabled=false 就提前 return：那样 ctxRef.reschedule 永远不会赋值，
   * 用户在设置页重新打开定时检查后没有任何东西能把它启动起来。调度器一律建好，
   * 由 scheduleNext 自己看 enabled 决定排不排。
   */
  let scheduled = null
  let stopped = false
  let firstPending = true

  const clearScheduled = () => {
    ctxRef.pendingMinutes = null
    if (scheduled === null) return
    try {
      clearTimeout(scheduled)
    } catch {}
    scheduled = null
  }

  const scheduleNext = () => {
    if (stopped) return
    clearScheduled()
    const live = settingsOf(ctxRef.config)
    if (!live.enabled) {
      writeLog('disabledBySettings', [])
      return
    }
    // 启动后第一次仍然只看 firstDelayMinutes，之后按当前调度模式算。
    const minutes = firstPending && live.checkOnStart ? live.firstDelayMinutes : nextDelayMinutes(live, new Date())
    firstPending = false
    // 记下这一轮真实的等待时长，设置页按它显示「下一轮」。
    // 直接拿 nextDelayMinutes 算会漏掉启动后那次短期检查：明明 5 分钟后就要跑，
    // 面板却显示 1440 分钟，看的人只会以为「启动后根本不查」，于是手动点一次。
    ctxRef.pendingMinutes = minutes
    const handle = setTimeout(() => {
      scheduled = null
      runCleanup()
      runSafely('update')
      scheduleNext()
    }, Math.max(minutes, 0) * 60000)
    handle.unref?.()
    scheduled = handle
  }

  /** 设置页保存后调用：立即按新设置重排。 */
  const reschedule = () => {
    firstPending = false
    scheduleNext()
  }
  ctxRef.reschedule = reschedule

  scheduleNext()
  timers.push(() => {
    stopped = true
    clearScheduled()
  })

  // 设置页要能读到运行状态并改设置，所以路由最后注册、且与 enabled 无关：
  // 关掉定时检查之后，用户仍然要能看到这一页并把它重新打开。
  if (!settings.enabled) writeLog('disabledByConfig', [])

  const stop = () => {
    for (const off of timers.splice(0)) {
      try {
        off()
      } catch {}
    }
  }
  const on = propOf(ctx, 'on')
  if (typeof on === 'function') {
    try {
      on.call(ctx, 'dispose', stop)
    } catch {}
  }

  writeLog('ready', [settings.intervalMinutes, settings.autoApply === true, settings.hotReload === true])
}
