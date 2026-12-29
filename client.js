window.__ModuleLoader__.load({
  id: 'dsh-aupdate',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const NS = 'dsh-aupdate'
    const API = 'api/dsh-aupdate'

    /**
     * 「关于 aupdate」用到的项目链接集中一处。
     *
     * 外链一律 target=_blank + rel=noopener noreferrer：设置页可能跑在受限
     * webview 里，noopener 防止新页反向控制本页。
     */
    /**
     * 状态词本地化。
     *
     * 后端存的是数据（done / failed / blocked…），不该直接显示在界面上。
     * 只有拿不到已渲染的 reason 时的兜底路径会用到它，所以表不用很大。
     */
    const STATUS_LABELS = {
      zh: {
        done: '完成', failed: '失败', blocked: '已让开', partial: '部分完成', busy: '正在跑',
        skipped: '已跳过', none: '无', ok: '成功', cancelled: '已取消', restart: '需重启',
        applying: '生效中', unavailable: '不可用',
      },
      en: {
        done: 'done', failed: 'failed', blocked: 'held off', partial: 'partly done', busy: 'busy',
        skipped: 'skipped', none: 'none', ok: 'ok', cancelled: 'cancelled', restart: 'restart needed',
        applying: 'applying', unavailable: 'unavailable',
      },
    }

    function statusLabel(value) {
      const table = STATUS_LABELS[LANG] ?? STATUS_LABELS.zh
      return table[String(value ?? '')] ?? String(value ?? '')
    }

    /**
     * 状态徽标配色。
     *
     * 后端存的是机器词（done/failed/blocked…），直接铺成一行文字看不出轻重；
     * 这点颜色区分让「装完了」「失败了」「让开了」一眼能分开，文字本身仍走
     * statusLabel 本地化。
     */
    const BADGE_TONE = {
      ok: 'ok', done: 'ok',
      partial: 'warn', skipped: 'warn', blocked: 'warn', restart: 'warn',
      failed: 'err', error: 'err',
      busy: 'run', applying: 'run',
    }

    function badgeClass(status) {
      const tone = BADGE_TONE[String(status ?? '')]
      return tone ? S.badge + ' ' + tone : S.badge
    }

    const REPO_URL = 'https://github.com/CalmSun/dsh-aupdate'
    const CHANGELOG_URL = REPO_URL + '/releases'
    const ISSUES_URL = REPO_URL + '/issues/new'
    const STARS_URL = REPO_URL + '/stargazers'

    const COPY = {
      zh: {
        title: '插件自动更新',
        subtitle: '定时检查 registry，发现新版本就装好并就地生效',
        secGeneral: '基本设置',
        secSchedule: '调度与范围',
        lastChecked: '上次检查',
        lastUpdates: '可更新',
        lastUpdated: '已更新',
        unavailable: '读不到设置：后端路由没起来（插件仍会按默认设置自动更新）',
        retry: '重试',
        save: '保存',
        saving: '保存中…',
        saved: '已保存',
        savedHint: '新设置立即生效，不用重启',
        saveIgnored: '这些没存下来：{keys}（后端没有对应处理）',
        failed: '保存失败',
        runNow: '立刻检查',
        running: '正在检查…',
        progressCheck: '正在检查更新…',
        progressInstall: '正在安装第 {n}/{m} 个：{name}',
        progressApply: '正在就地生效…',
        runDone: '检查完成',
        runFailed: '检查没能完成',
        off: '已关闭',
        lastRun: '上一次',
        never: '还没跑过',
        checked: '检查了',
        packages: '个包',
        updates: '个可更新',
        updatedUnit: '个已更新',
        updatedHint: '个插件',
        upToDate: '全部都是最新的',
        enabled: '启用定时检查',
        enabledHint: '关掉之后不再自动跑，设置页仍然可用',
        autoApply: '自动安装新版本',
        autoApplyHint: '关闭则只检查、不安装',
        hotReload: '装完就地生效',
        hotReloadHint: '关闭则需要手动重启才用上新版本',
        checkOnStart: '启动后先查一次',
        idleOnly: '有子任务时不换代码',
        idleOnlyHint: '避免在别的任务跑到一半时替换模块',
        interval: '检查间隔',
        intervalHint: '分钟，10 到 10080（一周）',
        schedule: '调度方式',
        scheduleHint: '选一种节奏；各模式参数互相独立，切换不丢值',
        modeMinutes: '每 N 分钟',
        modeHours: '每 N 小时',
        modeDays: '每 N 天',
        modeDaily: '每天固定时刻',
        dailyAt: '每天几点',
        dailyAtHint: '24 小时制 HH:MM，按本机时区',
        everyHours: '间隔小时数',
        everyHoursHint: '1 到 168（一周）',
        everyDays: '间隔天数',
        everyDaysHint: '1 到 30',
        nextRun: '下一轮',
        suppress: '失败后暂停重试',
        suppressHint: '小时；同一版本装失败后这段时间不再试，0 表示每轮都试',
        suppressOn: '抑制中',
        firstDelay: '启动后延迟',
        firstDelayHint: '分钟，0 表示立刻',
        exclude: '不自动更新的包',
        excludeHint: '每行一个包名',
        allowHint: '每行一个包名；留空表示全部包都参与',
        allowMajor: '允许跨大版本',
        allowMajorHint: '关闭后只在同一主版本内升级（0.x 插件多半会因此长期不动）',
        registry: '安装源',
        registryHint: '查版本和装包都走这个源。默认跟随 pnpm 自己的配置，一个字节都不改。',
        regPnpm: '跟随 pnpm',
        regNpmjs: '官方源',
        regMirror: '大陆镜像',
        regCustom: '自定义',
        regUrl: '自定义源地址',
        regUrlHint: 'http(s)://…；填的不是 http(s) 就退回「跟随 pnpm」',
        compatCheck: '装前检查 DSH 兼容性',
        compatCheckHint: '宿主是等插件卸下之后才拒绝装不上的版本的；提前拦下，快照不会白拍、也不会留下半装的样子',
        fastFetch: '收紧 pnpm 网络等待',
        fastFetchHint: '只对本插件拉起的 pnpm 子进程生效（重试 1 次、单次超时 20 秒、并发 4），不改你的 .npmrc；网络慢时镜像等待更短，默认关',
        progressCancel: '取消本轮',
        progressCancelling: '正在取消…',
        progressElapsed: '已用时 {s} 秒',
        progressLineLabel: 'pnpm 最新输出',
        versionIgnore: '不自动升级此版',
        versionUnignore: '恢复自动升级此版',
        versionIgnored: '已忽略此版本',
        versionIgnoredNote: '此版本被标记为不自动升级，手动仍可切换',
        versionUnignoredNote: '已恢复这一版的自动升级检查',
        needRestart: '需重启 DSH',
        needRestartHint: '新版本已装到磁盘，但个别插件条目在热生效时未恢复运行；请完全退出并重新打开 DSH。',
        cancelHint: '已取消，安装子进程已停止；已落盘的包会留在结果里',
        cancelRequested: '已发送取消请求，等待子进程退出…',
        dshVersion: 'DSH 版本',
        lagTitle: '镜像落后',
        lagNote: '{n} 个插件的镜像还没同步，官方源已经有新版本',
        blockedNote: '{n} 个版本在这台 DSH 上装不了',
        vanishedNote: '包被卸掉了（装前有、装后没了）；已自动恢复到原版本',
        vanishedBroken: '包被卸掉了且没能恢复，需要手动重装',
        versionsTab: '版本管理',
        starPrompt: '顺手留颗 Star，作者能高兴一整天',
        starCta: '行，给你一颗 Star',
        versionsTitle: '版本管理',
        versionsSubtitle: '每个已装插件的全部已发布版本，点一下就切过去',
        versionsSearch: '搜索插件名',
        versionsCount: '{n} 个插件',
        versionsShow: '版本',
        versionsHide: '收起',
        versionsSwitch: '切到这一版',
        versionsCurrent: '当前',
        versionsLatest: '最新',
        versionsInstalled: '已装',
        versionsBlocked: '这台 DSH 装不了',
        versionsDeprecated: '已废弃',
        versionsNeed: '要求 DSH {r}',
        versionsLoading: '读取版本…',
        versionsFailed: '读不到版本列表',
        versionsEmpty: '没有匹配的插件',
        versionsDone: '已切到 {v}',
        versionsNoop: '已经是这一版',
        versionsFail: '切换失败',
        versionsReverted: '这一版加载不起来，已退回原版本',
        versionsBad: '加载失败过',
        versionsBadHint: '这一版在这台 DSH 上加载不起来，已禁止切换',
        versionsTotal: '共 {n} 个版本',
        versionsTruncated: '共 {n} 个版本，这里列最近 {m} 个',
        versionsBadClear: '清除记录',
        notesTitle: '更新说明',
        notesLoading: '正在取说明…',
        notesFailed: '取不到说明',
        notesEmpty: '这一版没有找到说明',
        notesRateLimited: 'GitHub 请求额度用完了，稍后再试',
        notesRetry: '重试',
        notesSource: '查看原文',
        notesMore: '展开其余 {n} 段',
        notesLess: '收起',
        versionsRefresh: '刷新',
        conflictUpdated: '已更新',
        backupTitle: '离线包副本（按包）',
        backupHint: '每次安装或恢复前，把这个包的整个目录留一份副本；装坏了可以离线救回单个包，不联网。想连配置和数据一起备份，用下面的「整机快照」。',
        backupEmpty: '还没有备份',
        backupOf: '备份 {n} 份',
        backupRestore: '恢复这一版',
        backupRestoreConfirm: '确认恢复？',
        backupRestoreDone: '已从备份恢复到 {v}',
        backupRestoreFail: '恢复失败',
        snapshotTitle: '整机快照（版本 + 配置 + 数据）',
        snapshotHint: '记下所有已装插件的版本、cordis.patch.yml 的整份配置、以及宿主数据目录（~/.dsh）下的插件数据文件；可导出、可导入，用于换机器或批量试新版本。只救单个包请用上面的「离线包副本」。',
        snapshotCreate: '备份当前的版本与配置',
        snapshotEmpty: '还没有快照',
        snapshotOf: '{n} 个插件 · 配置 {c} · 数据 {d} 个文件',
        snapshotCreated: '已备份 {n} 个插件（配置 {c}、数据 {d} 个文件）',
        snapshotConfigYes: '已含 {k}KB',
        snapshotConfigNo: '无配置',
        snapshotCreateFail: '备份失败',
        snapshotRestore: '恢复到这套快照',
        snapshotRestoreConfirm: '确认恢复？会覆盖版本、配置与数据',
        snapshotRestoreDone: '版本恢复 {ok} 个（失败 {bad}），配置 {c} 条，数据 {d} 个文件',
        snapshotLocalSkipped: '本地插件不走 npm，未重装：{names}',
        snapshotRestoreNoop: '当前状态已与这份快照一致，没有需要恢复的',
        snapshotRestoreFail: '恢复失败',
        snapshotLegacy: '旧快照：只有版本清单',
        deleteLabel: '删除',
        snapshotExport: '保存到指定文件夹',
        snapshotExportHint: '把快照写成 json 直接存进「导出目录」——想放进指定文件夹就用这个',
        exportsDirLabel: '导出目录',
        exportsDirHint: '留空用 <备份目录>/aupdate-exports。想直接存进某个文件夹就填它（留空即可回到默认）',
        snapshotExported: '已导出到 {p}',
        snapshotExportFail: '导出失败',
        snapshotDeleted: '快照已删除',
        snapshotDeleteFail: '删除失败',
        snapshotDeleteConfirm: '确认删除？',
        snapshotDeleteHint: '只删这张快照，不影响已装插件',
        backupDeleted: '已删除备份 {v}',
        backupDeleteFail: '删除失败',
        backupDeleteConfirm: '确认删除？',
        backupDeleteHint: '只删这份备份副本，不影响正在用的包',
        snapshotImport: '导入快照',
        snapshotPaths: '快照：{v} · 导出：{e}',
        backupRootLabel: '备份目录',
        backupRootHint: '留空用默认的 ~/.dsh。填绝对路径（如 D:\\dsh-backup）会把按包备份、版本快照与 manifest 快照都改存到那里；已有的旧文件不会自动搬过去',
        snapshotImported: '已导入 {n} 个插件（配置 {c}、数据 {d} 个文件），可在列表里点恢复',
        snapshotImportFail: '导入失败',
        snapshotImportBad: '不是有效的快照文件',
        backupNoCli: '找不到 dsh 命令行入口',
        healthTitle: '插件体检',
        healthHint: '检查已装插件的 DSH 兼容性、目录是否在盘上、历史加载状态',
        healthOk: '正常',
        healthMissing: '目录缺失',
        healthLoadFailed: '加载失败过',
        healthIncompatible: 'DSH 不兼容',
        healthSummary: '{n} 个插件，{bad} 个需要处理',
        conflictsTitle: '冲突提示',
        conflictsHint: '下列项目由包声明与源码扫描推断，属于提示，不是宿主确认的冲突',
        conflictsNone: '没有发现重叠',
        conflictIgnore: '忽略这条',
        conflictRestore: '恢复这条',
        conflictRestoreAll: '全部恢复',
        conflictIgnoredCount: '已忽略 {n} 条',
        conflictMultipleManagers: '装了多个更新/市场类插件',
        conflictDuplicatePatch: '多个包声明了同一个 bundle 补丁',
        conflictDuplicateTool: '多个包注册了同一个工具名',
        conflictMissingPackage: 'profile 声明了但目录不在盘上',
        uninstallTitle: '卸载',
        uninstallAction: '卸载这个插件',
        uninstallConfirm: '确认卸载？',
        uninstallDone: '已卸载 {n}',
        uninstallFail: '卸载失败',
        uninstallSelf: '不卸载自己',
        managerTitle: '宿主插件管理服务',
        managerAvailable: '可用，探测到 {n} 个方法',
        managerUnavailable: '宿主没有暴露这个服务，安装仍走 dsh plugin 通道',
        versionsBadClearDone: '已清除记录，可以重试这一版',
        versionsDeferred: '本轮限量，还有 {n} 个排到下一轮',
        versionsCheckInstall: '检查并安装',
        versionsCheckOnly: '只检查',
        versionsUpgradeAll: '一键升级',
        versionsUpgradePicked: '升级选中 {n}',
        versionsSources: '注册表',
        versionsSettings: '设置',
        versionsHideSettings: '收起设置',
        versionsTest: '测试',
        versionsTesting: '测试中…',
        versionsTestOk: '能连上（{ms} ms）',
        versionsTestFail: '连不上',
        versionsUse: '切到这个源',
        versionsCurrentSource: '当前',
        versionsAttention: '需处理',
        versionsUpgradable: '可升级',
        versionsInstalledCount: '已装',
        versionsCopied: '诊断信息已复制',
        versionsCopyFail: '复制失败',
        versionsDiagnostics: '复制诊断',
        versionsCustomSource: '自定义源',
        movedTitle: '设置页搬到插件页了',
        movedBadge: '已搬家',
        movedBody: '「设置 → 插件更新」不再单独占一页：设置就在插件页那张卡里；也可以在插件页顶栏「版本管理」里点「设置」。',
      maxPerCycle: '一轮最多装几个',
      maxPerCycleHint: '0 表示不限。装包会一直占着 pnpm 锁，限一个数就把单次占用封顶，剩下的下一轮接着装',
      sessionIdle: '会话静默（分钟）',
      sessionIdleHint: '会话文件这么多分钟没写入才算闲。0 表示只看有没有子任务在跑',
      gateUnknown: '看不到会话目录，只按子任务判断',
      gateSessionAge: '最近一次会话写入在 {n} 分钟前',
      gateLocked: '另一个进程正在装：{who}',
        allowPrerelease: '允许预发布版本',
        allowPrereleaseHint: '关闭时只装正式版；走 next 标签的 DSH 本体不受影响',
        prereleaseNextTag: '检查 next 标签',
        prereleaseNextTagHint: '开启预发布后，额外看各包 npm next 标签指向的版本（需高于当前版）',
        prereleaseAll: '扫描全部预发布版本',
        prereleaseAllHint: '开启预发布后，连没挂在标签上的预发布版也一起扫；候选更多，按需打开',
        githubReleaseCheck: 'GitHub Release 更新源',
        githubReleaseCheckHint: '对 file: tgz 本地包（如 dsh-ops）读取其 package.json 声明的 GitHub 仓库，检查 Release 新版本；下载后核对 SHA256（若上游提供摘要）与 engines.dsh，通过宿主 plugin add 安装',
        githubSources: 'GitHub 仓库映射（可选）',
        githubSourcesHint: '每行一条「包名 = owner/repo」，也可粘贴仓库链接。配了映射的包总是启用 GitHub 源（即使发在 npm），且优先于自动识别；留空行或无效行不会保存',
        versionsGithubTag: 'GitHub',
        upPreBadge: '预发布',
        upPreTitle: '预发布版本（alpha / beta / rc 等），稳定性低于正式版',
        upPreTitleNext: '预发布版本 · 来自 npm next 标签，稳定性低于正式版',
        logs: '运行日志',
        logsHint: '插件最近写了什么。装完包、查到新版本、失败原因都在这里',
        logsEmpty: '还没有日志；这个 profile 下这次启动还没跑过检查',
        logsMissing: '日志文件不存在（还没跑过，或被删了）',
        logsLines: '显示行数',
        logsRefresh: '刷新',
        logsAuto: '自动刷新',
        logsAutoHint: '每 5 秒拉一次，正在排查时开着',
        logsRotated: '日志已超过 1MB，旧内容在 .old 里',
        logsTotal: '共 {n} 行',
        logsNewest: '最新的在最上面',
        notify: '发现更新时提醒我',
        notifyHint: '在界面右下角弹一条提醒，列出可更新的插件和「当前 → 新」版本；同一批更新只提醒一次',
        pkgsExclude: '不自动更新的包',
        pkgsExcludeHint: '勾上的插件永远不自动更新；一个都不勾表示全部参与自动更新',
        pkgsSearch: '搜索插件名',
        pkgsAll: '全选',
        pkgsNone: '清空',
        pkgsEmpty: '这个 profile 里没有可自动更新的插件',
        pkgsCount: '已勾选 {n} 个',
        pkgsNotInstalled: '未安装',
        pkgsNoMatch: '没有匹配的插件',
        pageLabel: '插件更新',
        language: '显示语言',
        languageHint: '只换这个设置页和提醒的文案，不改插件的更新行为',
        langAuto: '跟随系统',
        langZh: '中文',
        langEn: 'English',
        toastTitle: '{n} 个插件已更新',
        toastTitleFound: '{n} 个插件可更新',
        toastBadge: '已更新',
        toastBadgeFound: '可更新',
        toastBody: '装好就地生效，不用重启；下面是这一轮换掉的版本。',
        toastBodyFound: '下面是能升级到的新版本；自动安装关掉时只会检查，不会动手。',
        toastMore: '还有 {n} 个',
        toastDismiss: '知道了',
        keepTitle: '保留期限',
        keepHint: '到期自动清掉旧的更新记录、运行日志与按包备份；0 表示一直保留。回滚记录会和对应更新一起保留',
        keepHistory: '更新记录保留',
        keepBackup: '按包备份保留',
        keepLog: '运行日志保留',
        keepDay: '天',
        keepForever: '永久保留',
        cleanNow: '立即清理',
        cleaning: '清理中…',
        cleanDone: '已清理 {n} 条',
        cleanNothing: '没有需要清理的',
        cleanFail: '清理失败',
        history: '更新记录',
        historyEmpty: '还没有安装过任何更新',
        rollback: '回滚',
        rollingBack: '回滚中…',
        rollbackDone: '已回滚',
        rollbackFailed: '回滚失败',
        rolledBack: '已回滚',
        policy: '更新策略',
        minutes: '分钟',
        min: '分钟',
        scope: '这些设置只影响本机这个 profile',
        about: '关于 aupdate',
        aboutVersion: '版本',
        aboutChangelog: '更新日志',
        aboutChangelogLink: '查看更新日志',
        aboutRepo: '源码仓库',
        aboutFeedback: '反馈问题',
        aboutFeedbackLink: '提交问题',
        aboutShare: '分享',
        aboutShareHint: '复制项目地址，分享给朋友',
        aboutShareDone: '项目地址已复制',
        aboutShareFail: '复制失败，请手动复制项目地址',
        aboutProject: '项目地址',
        repairTitle: '一键修复版本不兼容插件',
        repairHint: '检查已装插件对当前 DSH 的兼容性；能安全改写的项可直接修复，其余项会说明原因并给出建议。',
        repairHostLabel: '当前宿主 DSH 版本',
        repairRefresh: '刷新计划',
        repairRefreshing: '刷新中…',
        repairRun: '一键修复兼容问题',
        repairWorking: '正在修复…',
        repairRollback: '回滚上次修复',
        repairRollingBack: '正在回滚…',
        repairRollbackConfirm: '确定回滚上次修复吗？这会恢复本次修复前的文件。',
        repairRollbackYes: '确认回滚',
        repairRollbackNo: '取消',
        repairRollbackDone: '已回滚上次修复',
        repairRollbackFail: '回滚失败',
        repairStartFail: '启动修复失败',
        repairLoadFailed: '读不到修复计划，请重试',
        repairPlanMissing: '暂时读不到修复计划，请重试',
        repairEmpty: '已兼容，无需修复',
        repairEmptyHint: '当前已装插件没有需要处理的 DSH 兼容问题。',
        repairSummaryTotal: '候选总数',
        repairSummaryAuto: '可一键修复',
        repairSummaryManual: '需手动/上游修复',
        repairSummaryIncompatible: '不兼容',
        repairInstalled: '已装版本',
        repairAuto: '可一键修复',
        repairManual: '需手动/上游修复',
        repairLocalityLocal: '本地插件',
        repairLocalityRegistry: 'registry',
        repairLocalityOther: '其他来源',
        repairBeforeRange: '修复前声明',
        repairAfterRange: '修复后声明',
        repairTargetVersion: '目标版本',
        repairSpec: '修复规格',
        repairLegacy: '旧版兼容写法',
        repairAdvice: '建议',
        repairNotes: '说明',
        repairCommands: '参考命令',
        repairCopy: '复制',
        repairCopyOk: '已复制',
        repairCopyFail: '复制失败，请手动复制',
        repairProgressTitle: '正在修复兼容问题…',
        repairProgressChecking: '修复已在后台启动，正在确认进度…',
        repairProgressPhase: '阶段：{phase}',
        repairProgressStep: '进度：{index}/{total}',
        repairProgressCurrent: '当前：{current}',
        repairProgressLine: '最新输出',
        repairProgressStarted: '开始时间：{time}',
        repairLastTitle: '上次修复结果',
        repairStatusRepaired: '已修复并生效',
        repairStatusRestart: '已修复但需重启',
        repairStatusPartial: '部分修复',
        repairStatusFailed: '失败',
        repairStatusRolledBack: '已回滚',
        repairStatusNoop: '无需修复',
        repairRepairedNames: '已修复',
        repairUnrepairedNames: '未修复',
        repairOutcome: '结果',
        repairItemRepaired: '已修复',
        repairItemRepairedUnverified: '已修复，等待验证',
        repairItemRestart: '已修复，重启后生效',
        repairItemRolledBack: '已回滚',
        repairItemFailed: '失败',
        repairItemManual: '需手动/上游修复',
        repairItemSkipped: '已跳过',
        repairItemUnknown: '结果未知',
        repairItemVerified: '已验证激活',
        repairFallbackNotice: '最新修复计划尚未取到，以下仅为最近一次状态。',
        repairSource: '来源',
        repairCandidatesTitle: '待处理插件',
        repairLoading: '正在读取修复计划…',
        repairResultHost: '修复时宿主版本',
      },
      en: {
        title: 'Plugin auto-update',
        subtitle: 'Checks the registry on a timer and applies new versions in place',
        secGeneral: 'Basics',
        secSchedule: 'Schedule and scope',
        lastChecked: 'Last check',
        lastUpdates: 'Updates',
        lastUpdated: 'Updated',
        unavailable: 'Cannot read settings: the backend route is not up (defaults still apply)',
        retry: 'Retry',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved',
        savedHint: 'Takes effect immediately, no restart',
        saveIgnored: 'Not stored: {keys} (no backend handling)',
        failed: 'Save failed',
        runNow: 'Check now',
        running: 'Checking…',
        progressCheck: 'Checking for updates…',
        progressInstall: 'Installing {n}/{m}: {name}',
        progressApply: 'Applying in place…',
        runDone: 'Check finished',
        runFailed: 'Check could not finish',
        off: 'off',
        lastRun: 'Last run',
        never: 'never',
        checked: 'checked',
        packages: 'packages',
        updates: 'updates',
        updatedUnit: 'updated',
        updatedHint: 'plugins',
        upToDate: 'everything is current',
        enabled: 'Scheduled checks',
        enabledHint: 'Turn off to stop automatic runs; this page keeps working',
        autoApply: 'Install new versions',
        autoApplyHint: 'Off means check only, never install',
        hotReload: 'Apply in place',
        hotReloadHint: 'Off needs a manual restart to use new versions',
        checkOnStart: 'Check shortly after start',
        idleOnly: 'Skip while subagents run',
        idleOnlyHint: 'Avoids swapping modules mid-task',
        interval: 'Interval',
        intervalHint: 'minutes, 10 to 10080 (one week)',
        schedule: 'Schedule',
        scheduleHint: 'Pick one rhythm; each mode keeps its own value',
        modeMinutes: 'Every N minutes',
        modeHours: 'Every N hours',
        modeDays: 'Every N days',
        modeDaily: 'Daily at a fixed time',
        dailyAt: 'Time of day',
        dailyAtHint: '24-hour HH:MM in local time',
        everyHours: 'Hours between runs',
        everyHoursHint: '1 to 168 (one week)',
        everyDays: 'Days between runs',
        everyDaysHint: '1 to 30',
        nextRun: 'Next run',
        suppress: 'Pause retries after a failure',
        suppressHint: 'hours; a failed version is skipped this long, 0 retries every cycle',
        suppressOn: 'suppressed',
        firstDelay: 'First delay',
        firstDelayHint: 'minutes, 0 means immediately',
        exclude: 'Never auto-update',
        excludeHint: 'one package name per line',
        allowHint: 'one package name per line; empty means every package',
        allowMajor: 'Allow major upgrades',
        allowMajorHint: 'Off keeps upgrades inside one major; 0.x plugins would rarely move',
        registry: 'Registry',
        registryHint: 'Version lookups and installs both use this source. The default follows pnpm own config and changes nothing.',
        regPnpm: 'Follow pnpm',
        regNpmjs: 'Official',
        regMirror: 'China mirror',
        regCustom: 'Custom',
        regUrl: 'Custom registry URL',
        regUrlHint: 'http(s)://…; anything else falls back to Follow pnpm',
        compatCheck: 'Check DSH compatibility first',
        fastFetch: 'Tighten pnpm network waits',
        fastFetchHint: 'Applies only to pnpm child processes started by this plugin (1 retry, 20s timeout, concurrency 4); does not touch your .npmrc. Default off.',
        progressCancel: 'Cancel this cycle',
        progressCancelling: 'Cancelling…',
        progressElapsed: '{s}s elapsed',
        progressLineLabel: 'Latest pnpm output',
        versionIgnore: 'Do not auto-upgrade',
        versionUnignore: 'Auto-upgrade this again',
        versionIgnored: 'Ignored version',
        versionIgnoredNote: 'Marked to skip in automatic updates; you can still switch manually',
        versionUnignoredNote: 'Automatic updates will consider this version again',
        needRestart: 'Restart DSH needed',
        needRestartHint: 'The new package is on disk, but some plugin entries did not come back after hot apply; fully quit and reopen DSH.',
        cancelHint: 'Cancelled: the install child process was stopped; packages already written stay in the result',
        cancelRequested: 'Cancel requested; waiting for the child process to exit…',
        compatCheckHint: 'The host refuses unusable versions only after the bundle is gone; stopping earlier keeps the snapshot and the profile clean',
        dshVersion: 'DSH version',
        lagTitle: 'Mirror behind',
        lagNote: '{n} plugin(s) not synced to the mirror yet; upstream already has newer',
        blockedNote: '{n} version(s) cannot be installed on this DSH',
        vanishedNote: 'A package vanished (present before, gone after); restored to the previous version',
        vanishedBroken: 'A package vanished and could not be restored; reinstall it manually',
        versionsTab: 'Versions',
        starPrompt: 'Leave a star — the author will beam all day',
        starCta: 'Give a star',
        versionsTitle: 'Version manager',
        versionsSubtitle: 'Every published version of every installed plugin; click one to switch',
        versionsSearch: 'Search plugin names',
        versionsCount: '{n} plugins',
        versionsShow: 'Versions',
        versionsHide: 'Hide',
        versionsSwitch: 'Switch to this',
        versionsCurrent: 'current',
        versionsLatest: 'latest',
        versionsInstalled: 'installed',
        versionsBlocked: 'not installable on this DSH',
        versionsDeprecated: 'deprecated',
        versionsNeed: 'needs DSH {r}',
        versionsLoading: 'Loading versions…',
        versionsFailed: 'Could not read the version list',
        versionsEmpty: 'Nothing matches',
        versionsDone: 'Switched to {v}',
        versionsNoop: 'Already on this version',
        versionsFail: 'Switch failed',
        versionsReverted: 'This version would not load; reverted to the previous one',
        versionsBad: 'failed to load',
        versionsBadHint: 'This version would not load on this DSH; switching is blocked',
        versionsTotal: '{n} versions',
        versionsTruncated: '{n} versions in total; showing the newest {m}',
        versionsBadClear: 'Clear record',
        notesTitle: 'Release notes',
        notesLoading: 'Loading notes…',
        notesFailed: 'Could not load notes',
        notesEmpty: 'No notes found for this version',
        notesRateLimited: 'GitHub rate limit reached; try later',
        notesRetry: 'Retry',
        notesSource: 'Open source',
        notesMore: 'Show {n} more',
        notesLess: 'Collapse',
        versionsRefresh: 'Refresh',
        conflictUpdated: 'Updated',
        backupTitle: 'Offline package copy (per package)',
        backupHint: 'Before every install or restore, keeps a full copy of this package directory, so a broken package can be rescued offline without network. To back up config and data too, use Full machine snapshot below.',
        backupEmpty: 'No backups yet',
        backupOf: '{n} backup(s)',
        backupRestore: 'Restore this version',
        backupRestoreConfirm: 'Restore?',
        backupRestoreDone: 'Restored {v} from backup',
        backupRestoreFail: 'Restore failed',
        snapshotTitle: 'Full machine snapshot (versions + config + data)',
        snapshotHint: 'Records every installed plugin version, the whole cordis.patch.yml, and the plugin data files under the host data directory (~/.dsh). Can be exported and imported for moving machines or trying new versions in bulk. To rescue a single package, use Offline package copy above.',
        snapshotCreate: 'Back up versions and config',
        snapshotEmpty: 'No snapshots yet',
        snapshotOf: '{n} plugins · config {c} · {d} data files',
        snapshotCreated: 'Recorded {n} plugins (config {c}, {d} data files)',
        snapshotConfigYes: '{k}KB included',
        snapshotConfigNo: 'none',
        snapshotCreateFail: 'Backup failed',
        snapshotRestore: 'Restore this snapshot',
        snapshotRestoreConfirm: 'Restore? This overwrites versions, config and data',
        snapshotRestoreDone: 'Versions {ok} (failed {bad}), {c} config entries, {d} data files',
        snapshotLocalSkipped: 'Local plugins are not reinstalled via npm: {names}',
        snapshotRestoreNoop: 'Everything already matches this snapshot',
        snapshotRestoreFail: 'Restore failed',
        snapshotLegacy: 'Older snapshot: versions only',
        deleteLabel: 'Delete',
        snapshotExport: 'Save to chosen folder',
        snapshotExportHint: 'Writes the snapshot as json straight into the export folder - use this for a chosen location',
        exportsDirLabel: 'Export folder',
        exportsDirHint: 'Leave empty for <backup folder>/aupdate-exports. Fill an absolute path to save straight into that folder',
        snapshotExported: 'Exported to {p}',
        snapshotExportFail: 'Export failed',
        snapshotDeleted: 'Snapshot deleted',
        snapshotDeleteFail: 'Delete failed',
        snapshotDeleteConfirm: 'Delete?',
        snapshotDeleteHint: 'Deletes only this snapshot; installed plugins are untouched',
        backupDeleted: 'Deleted backup {v}',
        backupDeleteFail: 'Delete failed',
        backupDeleteConfirm: 'Delete?',
        backupDeleteHint: 'Deletes only this backup copy; the package in use is untouched',
        snapshotImport: 'Import snapshot',
        snapshotPaths: 'Snapshots: {v} · Exports: {e}',
        backupRootLabel: 'Backup directory',
        backupRootHint: 'Leave empty for ~/.dsh. An absolute path (e.g. D:\\dsh-backup) moves package backups, version snapshots and manifest snapshots there; existing files are not moved automatically',
        snapshotImported: 'Imported {n} plugins (config {c}, {d} data files); restore it from the list',
        snapshotImportFail: 'Import failed',
        snapshotImportBad: 'Not a valid snapshot file',
        backupNoCli: 'dsh CLI entry not found',
        healthTitle: 'Plugin health',
        healthHint: 'Checks DSH compatibility, whether the directory is on disk, and past load failures',
        healthOk: 'OK',
        healthMissing: 'Missing',
        healthLoadFailed: 'Failed to load',
        healthIncompatible: 'Incompatible with DSH',
        healthSummary: '{n} plugins, {bad} need attention',
        conflictsTitle: 'Conflict hints',
        conflictsHint: 'These are inferred from package declarations and a source scan: hints, not host-confirmed conflicts',
        conflictsNone: 'Nothing overlapping found',
        conflictIgnore: 'Ignore this',
        conflictRestore: 'Restore this',
        conflictRestoreAll: 'Restore all',
        conflictIgnoredCount: '{n} ignored',
        conflictMultipleManagers: 'More than one update or market plugin is installed',
        conflictDuplicatePatch: 'Several packages declare the same bundle patch',
        conflictDuplicateTool: 'Several packages register the same tool name',
        conflictMissingPackage: 'Declared in the profile but missing on disk',
        uninstallTitle: 'Uninstall',
        uninstallAction: 'Uninstall this plugin',
        uninstallConfirm: 'Uninstall?',
        uninstallDone: 'Uninstalled {n}',
        uninstallFail: 'Uninstall failed',
        uninstallSelf: 'Not uninstalling itself',
        managerTitle: 'Host plugin manager service',
        managerAvailable: 'Available; {n} methods found',
        managerUnavailable: 'The host does not expose this service; installing still uses the dsh plugin channel',
        versionsBadClearDone: 'Record cleared; this version can be retried',
        versionsDeferred: 'Capped this cycle; {n} left for the next round',
        versionsCheckInstall: 'Check and install',
        versionsCheckOnly: 'Check only',
        versionsUpgradeAll: 'Upgrade all',
        versionsUpgradePicked: 'Upgrade {n}',
        versionsSources: 'Registries',
        versionsSettings: 'Settings',
        versionsHideSettings: 'Hide settings',
        versionsTest: 'Test',
        versionsTesting: 'Testing…',
        versionsTestOk: 'Reachable ({ms} ms)',
        versionsTestFail: 'Unreachable',
        versionsUse: 'Use this',
        versionsCurrentSource: 'current',
        versionsAttention: 'Needs attention',
        versionsUpgradable: 'Upgradable',
        versionsInstalledCount: 'Installed',
        versionsCopied: 'Diagnostics copied',
        versionsCopyFail: 'Could not copy',
        versionsDiagnostics: 'Copy diagnostics',
        versionsCustomSource: 'Custom registry',
        movedTitle: 'Settings moved into the plugins page',
        movedBadge: 'Moved',
        movedBody: '"Settings → Plugin updates" is no longer a page of its own: the same controls live in the plugins-page card, and under Versions → Settings.',
      maxPerCycle: 'Installs per cycle',
      maxPerCycleHint: '0 means no limit. pnpm holds a lock for the whole install, so a cap bounds how long the profile stays busy; the rest wait for the next cycle',
      sessionIdle: 'Session quiet window (minutes)',
      sessionIdleHint: 'Session files must be untouched this long to count as idle. 0 judges by running subagents only',
      gateUnknown: 'session directory not readable; judging by subagents only',
      gateSessionAge: 'last session write {n} min ago',
      gateLocked: 'another process is installing: {who}',
        allowPrerelease: 'Allow prereleases',
        allowPrereleaseHint: 'Off installs stable only; DSH itself on the next tag is unaffected',
        prereleaseNextTag: 'Check next tag',
        prereleaseNextTagHint: 'With prereleases on, also check npm next tags when newer than installed',
        prereleaseAll: 'Scan all prerelease versions',
        prereleaseAllHint: 'With prereleases on, also scan untagged prereleases; more candidates, enable as needed',
        githubReleaseCheck: 'GitHub Release update source',
        githubReleaseCheckHint: 'For local file: tgz packages (e.g. dsh-ops), check GitHub Releases from package.json repository. Downloads verify SHA256 (when provided) and engines.dsh before installing via host plugin add',
        githubSources: 'GitHub repository mapping (optional)',
        githubSourcesHint: 'One per line: "pkg = owner/repo" (repository URLs also accepted). Mapped packages always use GitHub Releases (even npm packages) and take priority over auto-detection; invalid lines are not saved',
        versionsGithubTag: 'GitHub',
        upPreBadge: 'Prerelease',
        upPreTitle: 'Prerelease version (alpha / beta / rc etc.); less stable than a release',
        upPreTitleNext: 'Prerelease version · from the npm next tag; less stable than a release',
        logs: 'Run log',
        logsHint: 'What the plugin has been doing: installs, new versions found, failure reasons',
        logsEmpty: 'No log lines yet; no check has run in this profile since it started',
        logsMissing: 'Log file does not exist (never ran, or it was deleted)',
        logsLines: 'Lines',
        logsRefresh: 'Refresh',
        logsAuto: 'Auto refresh',
        logsAutoHint: 'Polls every 5s; turn it on while debugging',
        logsRotated: 'Log passed 1MB; older content is in .old',
        logsTotal: '{n} lines',
        logsNewest: 'newest first',
        notify: 'Tell me when updates are found',
        notifyHint: 'Pops a notice in the bottom-right corner listing the plugins that can update and their current → new versions; each batch is announced once',
        pkgsExclude: 'Never auto-update',
        pkgsExcludeHint: 'Checked plugins are never updated automatically; nothing checked means everything takes part',
        pkgsSearch: 'Search plugin names',
        pkgsAll: 'All',
        pkgsNone: 'None',
        pkgsEmpty: 'This profile has no plugins that can auto-update',
        pkgsCount: '{n} selected',
        pkgsNotInstalled: 'not installed',
        pkgsNoMatch: 'Nothing matches',
        pageLabel: 'Plugin updates',
        language: 'Display language',
        languageHint: 'Changes the wording of this page and its notices, not what the plugin updates',
        langAuto: 'Follow the system',
        langZh: '中文',
        langEn: 'English',
        toastTitle: '{n} plugin(s) updated',
        toastTitleFound: '{n} plugin(s) can update',
        toastBadge: 'Updated',
        toastBadgeFound: 'Update available',
        toastBody: 'Applied in place, no restart needed. Here is what changed this round.',
        toastBodyFound: 'Newer versions are available. With auto-install off this only checks; nothing is installed.',
        toastMore: 'and {n} more',
        toastDismiss: 'Got it',
        keepTitle: 'Retention',
        keepHint: 'Older update records and log lines are removed automatically; 0 means keep forever. A rollback is kept together with the update it reverses',
        keepHistory: 'History retention',
        keepBackup: 'Backup retention',
        keepLog: 'Log retention',
        keepDay: 'days',
        keepForever: 'Keep forever',
        cleanNow: 'Clean now',
        cleaning: 'Cleaning…',
        cleanDone: 'Removed {n} entries',
        cleanNothing: 'Nothing to clean',
        cleanFail: 'Cleanup failed',
        history: 'Update history',
        historyEmpty: 'No update has been installed yet',
        rollback: 'Roll back',
        rollingBack: 'Rolling back…',
        rollbackDone: 'Rolled back',
        rollbackFailed: 'Rollback failed',
        rolledBack: 'rolled back',
        policy: 'Update policy',
        minutes: 'minutes',
        min: 'min',
        scope: 'These settings apply to this profile only',
        about: 'About aupdate',
        aboutVersion: 'Version',
        aboutChangelog: 'Changelog',
        aboutChangelogLink: 'View changelog',
        aboutRepo: 'Source code',
        aboutFeedback: 'Report an issue',
        aboutFeedbackLink: 'Open an issue',
        aboutShare: 'Share',
        aboutShareHint: 'Copy the project link to share',
        aboutShareDone: 'Project link copied',
        aboutShareFail: 'Could not copy; please copy the link manually',
        aboutProject: 'Project URL',
        repairTitle: 'Repair incompatible plugins',
        repairHint: 'Checks installed plugins against the current DSH host. Safe rewrites can be repaired in one click; other items explain why and what to do.',
        repairHostLabel: 'Current DSH host version',
        repairRefresh: 'Refresh plan',
        repairRefreshing: 'Refreshing…',
        repairRun: 'Repair compatibility issues',
        repairWorking: 'Repairing…',
        repairRollback: 'Roll back last repair',
        repairRollingBack: 'Rolling back…',
        repairRollbackConfirm: 'Roll back the last repair? This restores the files from before that repair.',
        repairRollbackYes: 'Confirm rollback',
        repairRollbackNo: 'Cancel',
        repairRollbackDone: 'Last repair rolled back',
        repairRollbackFail: 'Rollback failed',
        repairStartFail: 'Could not start the repair',
        repairLoadFailed: 'Could not load the repair plan. Please retry.',
        repairPlanMissing: 'The repair plan is not available yet. Please retry.',
        repairEmpty: 'Compatible — no repair needed',
        repairEmptyHint: 'No installed plugins currently have a DSH compatibility issue to handle.',
        repairSummaryTotal: 'Candidates',
        repairSummaryAuto: 'One-click repair',
        repairSummaryManual: 'Manual/upstream fix',
        repairSummaryIncompatible: 'Incompatible',
        repairInstalled: 'Installed',
        repairAuto: 'One-click repair available',
        repairManual: 'Needs manual/upstream fix',
        repairLocalityLocal: 'Local plugin',
        repairLocalityRegistry: 'registry',
        repairLocalityOther: 'Other source',
        repairBeforeRange: 'Declared before',
        repairAfterRange: 'Declared after',
        repairTargetVersion: 'Target version',
        repairSpec: 'Repair spec',
        repairLegacy: 'Legacy compatibility code',
        repairAdvice: 'Advice',
        repairNotes: 'Notes',
        repairCommands: 'Reference commands',
        repairCopy: 'Copy',
        repairCopyOk: 'Copied',
        repairCopyFail: 'Copy failed — please copy manually',
        repairProgressTitle: 'Repairing compatibility issues…',
        repairProgressChecking: 'Repair started in the background; checking progress…',
        repairProgressPhase: 'Phase: {phase}',
        repairProgressStep: 'Progress: {index}/{total}',
        repairProgressCurrent: 'Current: {current}',
        repairProgressLine: 'Latest output',
        repairProgressStarted: 'Started: {time}',
        repairLastTitle: 'Last repair result',
        repairStatusRepaired: 'Repaired and active',
        repairStatusRestart: 'Repaired — restart required',
        repairStatusPartial: 'Partially repaired',
        repairStatusFailed: 'Failed',
        repairStatusRolledBack: 'Rolled back',
        repairStatusNoop: 'No repair needed',
        repairRepairedNames: 'Repaired',
        repairUnrepairedNames: 'Not repaired',
        repairOutcome: 'Outcome',
        repairItemRepaired: 'Repaired',
        repairItemRepairedUnverified: 'Repaired; awaiting verification',
        repairItemRestart: 'Repaired; takes effect after restart',
        repairItemRolledBack: 'Rolled back',
        repairItemFailed: 'Failed',
        repairItemManual: 'Needs manual/upstream fix',
        repairItemSkipped: 'Skipped',
        repairItemUnknown: 'Unknown result',
        repairItemVerified: 'Verified active',
        repairFallbackNotice: 'The latest repair plan is not available yet; showing the last known status only.',
        repairSource: 'Source',
        repairCandidatesTitle: 'Plugins to handle',
        repairLoading: 'Loading repair plan…',
        repairResultHost: 'Host version at repair',
      },
    }

    function detectZh() {
      try {
        const lang = window.navigator?.language || ''
        if (/^zh/iu.test(lang)) return true
        const html = document.documentElement?.lang || ''
        return /^zh/iu.test(html)
      } catch {
        return true
      }
    }

    /**
     * 显示语言。
     *
     * 原来在模块加载时算一次就定死了：中文系统永远中文、英文系统永远英文，用户在
     * 设置页里改不了。现在语言是可变状态——applyLang 换掉 T 并通知所有订阅者重渲染，
     * 选择本身存进设置覆盖层（settings.lang），换个浏览器打开也还是这个选择。
     */
    const AUTOLANG = detectZh() ? 'zh' : 'en'
    const LANG_CHOICES = ['auto', 'zh', 'en']
    let LANG = AUTOLANG
    let LOCALE = LANG === 'zh' ? 'zh-CN' : 'en-US'
    let T = COPY[LANG]
    const langListeners = new Set()

    /** 把 auto / zh / en 落成实际语言；认不出的值一律当 auto。 */
    function resolveLang(choice) {
      return choice === 'zh' || choice === 'en' ? choice : AUTOLANG
    }

    function applyLang(choice) {
      const next = resolveLang(choice)
      if (next === LANG) return
      LANG = next
      LOCALE = LANG === 'zh' ? 'zh-CN' : 'en-US'
      T = COPY[LANG]
      for (const listener of langListeners) {
        try { listener() } catch {}
      }
    }

    /**
     * 订阅语言变化。
     *
     * 每个直接渲染 T 的组件都要调一次：否则切换时只有拿到新状态的组件更新，其余部分
     * 停在旧语言上——一页里中英混排，比不支持切换更难看。
     */
    function useLang() {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => force((n) => n + 1)
        langListeners.add(listener)
        return () => { langListeners.delete(listener) }
      }, [])
    }

    /**
     * 时间必须先转成浏览器本地时区再显示。
     *
     * 后端存的是 ISO UTC（…Z）。之前直接 replace('T',' ').slice(0,19) 拿到的是 UTC 字面量，
     * 在东八区就整整差了 8 小时——用户看到的「14:30」其实是本地 22:30。
     * 用 Intl 按本地时区格式化，跨时区都不会错。
     */
    function formatWhen(iso) {
      if (typeof iso !== 'string' || iso === '') return ''
      const when = new Date(iso)
      if (Number.isNaN(when.getTime())) return iso
      // 26/11/26 12:38：两位年/月/日 + 时:分，秒不显示。
      // 「上一次检查」这类时间看到分就够，秒只会把统计卡挤窄；
      // 走本地时区取值，不用 Intl 的日期顺序（中文环境会排成 2026/11/26）。
      const pad = (n) => String(n).padStart(2, '0')
      return pad(when.getFullYear() % 100) + '/' + pad(when.getMonth() + 1) + '/' + pad(when.getDate()) +
        ' ' + pad(when.getHours()) + ':' + pad(when.getMinutes())
    }

    /**
     * 日志行的时间只到 月-日 时:分:秒。
     *
     * 整条「2026-11-24 09:14:13」占掉一行近四分之一宽度，而日志的重点是内容，
     * 年份在同一个文件里几乎不可能变。缩成短格式后一行能放进更多正文。
     */
    function formatLogWhen(iso) {
      const when = new Date(iso)
      if (Number.isNaN(when.getTime())) return String(iso ?? '')
      const pad = (n) => String(n).padStart(2, '0')
      return pad(when.getMonth() + 1) + '-' + pad(when.getDate()) +
        ' ' + pad(when.getHours()) + ':' + pad(when.getMinutes()) + ':' + pad(when.getSeconds())
    }

    /** 「上一次」的光看绝对时间不好判断新鲜度，补一句相对时间。 */
    function relativeWhen(iso) {
      const when = new Date(iso)
      if (Number.isNaN(when.getTime())) return ''
      const minutes = Math.floor((Date.now() - when.getTime()) / 60000)
      if (minutes < 1) return LANG === 'zh' ? '刚刚' : 'just now'
      if (minutes < 60) return LANG === 'zh' ? minutes + ' 分钟前' : minutes + ' min ago'
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return LANG === 'zh' ? hours + ' 小时前' : hours + ' h ago'
      const days = Math.floor(hours / 24)
      return LANG === 'zh' ? days + ' 天前' : days + ' d ago'
    }

    function endpoint(name) {
      try {
        return new URL(API + '/' + name, document.baseURI).toString()
      } catch {
        return '/' + API + '/' + name
      }
    }

    /** 后端按这个参数渲染原因文本（lastRun.reason 等），所以每个请求都要带上。 */
    function langQuery() {
      return '?lang=' + (LANG === 'en' ? 'en' : 'zh')
    }

    async function getState(lang) {
      const wanted = lang === 'en' ? 'en' : 'zh'
      const response = await fetch(endpoint('state') + '?lang=' + wanted, {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('state ' + response.status)
      return response.json()
    }

    async function getLogs(lines, lang) {
      // 日志在磁盘上存的是 code + 参数，正文由后端按这里要的语言渲染。
      const wanted = lang === 'en' ? 'en' : 'zh'
      const response = await fetch(endpoint('logs') + '?lines=' + encodeURIComponent(String(lines)) + '&lang=' + wanted, {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('logs ' + response.status)
      return response.json()
    }

    async function saveState(patch) {
      const response = await fetch(endpoint('state') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw new Error('save ' + response.status)
      return response.json()
    }

    /** 手动清理：服务端按当前保留期限删，回报删了多少。 */
    async function cleanup() {
      const response = await fetch(endpoint('cleanup') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: '{}',
      })
      if (!response.ok) throw new Error('cleanup ' + response.status)
      return response.json()
    }

    async function rollback(name) {
      const response = await fetch(endpoint('rollback') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ name }),
      })
      const payload = await response.json().catch(() => null)
      return { ok: response.ok, payload }
    }

    async function cancelRun() {
      const response = await fetch(endpoint('run/cancel') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: '{}',
      })
      const payload = await response.json().catch(() => null)
      return response.ok && payload?.ok === true ? true : false
    }

    async function runNow(mode) {
      const response = await fetch(endpoint('run') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ mode }),
      })
      if (!response.ok) throw new Error('run ' + response.status)
      return response.json()
    }

    /* ── styles ─────────────────────────────────────────────────────────
     *
     * 视觉风格对齐 dsh-cost-meter 的设置页：分区卡片、小号分区标题、次级说明
     * 文字、主/次两级小按钮、右下角通知卡；颜色一律走 --dsw-alias-* 主题变量
     * 并带字面量回退，取不到变量也不会变成看不见的字。
     *
     * 原来每个节点都挂一坨内联 style，代价有三：
     * - hover / focus-visible / 动画做不了（内联样式没有伪类）；
     * - 每次渲染重建几十个样式对象，输入框每敲一个字符就重建一次；
     * - 颜色写死 rgba，亮色/暗色主题只能靠碰运气。
     *
     * 所以改成「一张只注入一次的样式表 + 类名」。选择器全部带 dsh-au- 前缀，
     * 只作用于本插件自己的节点，不碰宿主和其它插件的样式。
     */
    const CSS_ID = 'dsh-aupdate-styles'

    const CSS_TEXT = `
/* ── dsh-aupdate 0.9.1：仿 dsh-open-market 的观感 ──
   奶白纸面、墨色描边、硬偏移投影、马卡龙底色、实心胶囊徽标。
   颜色一律走宿主的 --dsw-alias-*，并带字面兜底，亮暗都能对上；
   变量只声明在 .dsh-au-wrap 上，不会污染宿主和别的插件。
   投影全部用 box-shadow，不改变盒子尺寸，避免布局跳动。 */
.dsh-au-wrap{display:flex;flex-direction:column;gap:16px;padding:2px 0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#14284b);
  --au-paper:var(--dsw-alias-bg-layer-1,#fff);
  --au-surface:var(--dsw-alias-bg-module-platform,#f6eedd);
  --au-ink:var(--dsw-alias-label-primary,#14284b);
  --au-slate:var(--dsw-alias-label-secondary,#4f6282);
  --au-caption:var(--dsw-alias-label-caption,#717f99);
  --au-blue:var(--dsw-alias-button-info-fill,#2f6bff);
  --au-accent:#2f6bff;
  --au-line:var(--dsw-alias-border-l2,#14284b2e);
  --au-line-2:var(--dsw-alias-border-l3,#14284b3d);
  --au-line-3:var(--dsw-alias-border-l4,#14284b5c);
  --au-success:var(--dsw-alias-state-success-primary,#19a974);
  --au-warn:var(--dsw-alias-state-warn-primary,#e59a00);
  --au-err:var(--dsw-alias-state-error-primary,#f0507a);
  --au-hover:var(--dsw-alias-interactive-bg-hover,#2f6bff14);
  --au-active:var(--dsw-alias-interactive-bg-active,#2f6bff26);
  --au-radius-sm:var(--dsw-radius-sm,6px);
  --au-radius-md:var(--dsw-radius-md,10px)}
.dsh-au-wrap *,.dsh-au-wrap *::before,.dsh-au-wrap *::after{box-sizing:border-box}
.dsh-au-head{display:flex;flex-direction:column;gap:3px}
.dsh-au-title{margin:0;font-size:16px;font-weight:600;color:var(--au-ink)}
.dsh-au-sub{margin:0;font-size:12px;color:var(--au-caption)}

/* 区块卡片：纸面 + 描边 + 硬投影 + 一抹马卡龙底色 */
.dsh-au-section{display:flex;flex-direction:column;gap:10px;padding:14px 15px;border-radius:14px;
  border:1px solid var(--au-line);box-shadow:0 1px 0 var(--au-line-2);
  background:linear-gradient(160deg,color-mix(in srgb,var(--au-accent) 7%,transparent),transparent 55%),var(--au-paper)}
/* 小节标题带一枚带色圆角方块，和市场的带色小图标对齐 */
.dsh-au-h{margin:0;font-size:12px;font-weight:600;letter-spacing:.01em;color:var(--au-slate);
  display:flex;align-items:center;gap:6px}
.dsh-au-h::before{content:"";flex:0 0 auto;width:18px;height:18px;border-radius:6px;
  background:color-mix(in srgb,var(--au-accent) 26%,transparent);
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--au-accent) 60%,transparent)}
.dsh-au-note{margin:0;font-size:12px;color:var(--au-caption)}
.dsh-au-err{margin:0;font-size:12px;color:var(--au-err)}

.dsh-au-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.dsh-au-col{display:flex;flex-direction:column;gap:6px}
.dsh-au-line{display:flex;align-items:baseline;gap:8px}
.dsh-au-labelbox{display:flex;flex-direction:column;gap:1px;min-width:0}
.dsh-au-label{font-weight:500}
.dsh-au-hint{font-size:11.5px;color:var(--au-caption)}
.dsh-au-status{font-size:12px;color:var(--au-slate)}
.dsh-au-meta{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--au-caption)}
.dsh-au-num{font-variant-numeric:tabular-nums;color:var(--au-slate)}

/* 现状四格：每格带一点马卡龙底色，数字加粗、等宽 */
.dsh-au-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(152px,1fr));gap:10px}
.dsh-au-stat{display:flex;flex-direction:column;gap:2px;padding:11px 13px;border-radius:12px;
  border:1px solid var(--au-line);background:var(--au-surface);box-shadow:0 1px 0 var(--au-line-2);
  transition:border-color .15s}
.dsh-au-stat:hover{border-color:var(--au-line-2)}
.dsh-au-stat-k{font-size:11.5px;color:var(--au-caption)}
.dsh-au-stat-v{font-size:19px;font-weight:700;letter-spacing:-.01em;color:var(--au-ink);
  font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* 徽标：实心胶囊，和市场的 chip 一致；颜色决定语义 */
.dsh-au-badge{display:inline-flex;align-items:center;align-self:flex-start;gap:4px;padding:1px 9px;border-radius:999px;
  font-size:11px;font-weight:600;line-height:1.7;white-space:nowrap;
  border:1px solid var(--au-line-2);color:var(--au-slate);background:var(--au-surface)}
/* 语义色文字一律和 ink 混：亮色下压暗、暗色下提亮，两种主题都能读到，
   不写死某个色值——写死了暗色主题就只剩一团看不清的深字。 */
.dsh-au-badge.ok{color:color-mix(in srgb,var(--au-success) 72%,var(--au-ink));border-color:color-mix(in srgb,var(--au-success) 55%,transparent);background:color-mix(in srgb,var(--au-success) 16%,transparent)}
.dsh-au-badge.warn{color:color-mix(in srgb,var(--au-warn) 62%,var(--au-ink));border-color:color-mix(in srgb,var(--au-warn) 55%,transparent);background:color-mix(in srgb,var(--au-warn) 18%,transparent)}
.dsh-au-pretag{font-size:11.5px;line-height:1.55;padding:0 7px;cursor:default}
.dsh-au-badge.err{color:color-mix(in srgb,var(--au-err) 72%,var(--au-ink));border-color:color-mix(in srgb,var(--au-err) 55%,transparent);background:color-mix(in srgb,var(--au-err) 16%,transparent)}
.dsh-au-badge.run{color:color-mix(in srgb,var(--au-blue) 72%,var(--au-ink));border-color:color-mix(in srgb,var(--au-blue) 55%,transparent);background:color-mix(in srgb,var(--au-blue) 16%,transparent)}

/* 输入类：纸面 + 描边；聚焦时描边加深并加一圈光晕 */
.dsh-au-input,.dsh-au-select,.dsh-au-url,.dsh-au-search{font:inherit;color:var(--au-ink);
  border:1px solid var(--au-line-2);border-radius:var(--au-radius-sm);
  background:var(--au-paper);transition:border-color .15s,box-shadow .15s}
.dsh-au-input{width:96px;padding:4px 8px;font-size:13px;text-align:right}
.dsh-au-select{padding:4px 8px;font-size:13px;min-width:132px}
.dsh-au-url{width:240px;max-width:100%;padding:4px 8px;font-size:12.5px}
.dsh-au-search{padding:5px 9px;font-size:12.5px}
.dsh-au-input:focus,.dsh-au-select:focus,.dsh-au-search:focus,.dsh-au-url:focus{outline:none;
  border-color:var(--au-line-3);box-shadow:0 0 0 3px color-mix(in srgb,var(--au-blue) 18%,transparent)}
.dsh-au-input:disabled,.dsh-au-select:disabled{opacity:.55}

/* 按钮：次按钮是「带底色 + 描边」的胶囊，主按钮实心墨色——市场就是这么分的 */
.dsh-au-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0 6px}
.dsh-au-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;
  min-height:28px;padding:4px 12px;border-radius:999px;border:1px solid var(--au-line-2);
  background:color-mix(in srgb,var(--au-blue) 7%,var(--au-paper));color:var(--au-ink);
  font:inherit;font-size:12.5px;font-weight:500;line-height:1.4;cursor:pointer;white-space:nowrap;
  box-shadow:0 1px 2px color-mix(in srgb,#000 8%,transparent);
  transition:background .15s,border-color .15s,opacity .15s}
.dsh-au-btn:hover:not(:disabled){background:color-mix(in srgb,var(--au-blue) 13%,var(--au-paper));border-color:var(--au-line-3)}
.dsh-au-btn:active:not(:disabled){background:color-mix(in srgb,var(--au-blue) 20%,var(--au-paper))}
.dsh-au-btn:focus-visible{outline:2px solid var(--au-blue);outline-offset:2px}
.dsh-au-btn:disabled{opacity:.5;cursor:default;box-shadow:none}
.dsh-au-primary{background:var(--au-ink);border-color:transparent;font-weight:600;
  /* 前景取「纸面」而不是宿主的 label-primary-foreground：ink 与 paper 永远是反极性的两枚，
   亮色是深底白字、暗色是浅底深字，不依赖宿主有没有定义 foreground 那个 token。 */
  color:var(--dsw-alias-bg-layer-1,#fff)}
.dsh-au-primary:hover:not(:disabled),.dsh-au-primary:active:not(:disabled){opacity:.88;background:var(--au-ink)}

.dsh-au-check{flex:0 0 auto;width:16px;height:16px;margin:2px 0 0;cursor:pointer;accent-color:var(--au-blue)}
.dsh-au-check:disabled{cursor:default;opacity:.5}

.dsh-au-scroll{display:flex;flex-direction:column;gap:6px;max-height:264px;overflow-y:auto;padding-right:4px}
.dsh-au-pkglist{display:flex;flex-direction:column;gap:1px;max-height:240px;overflow:auto;
  border:1px solid var(--au-line);border-radius:var(--au-radius-md);padding:4px;background:var(--au-paper)}
.dsh-au-pkgrow{display:flex;align-items:center;gap:8px;padding:4px 7px;border-radius:var(--au-radius-sm);cursor:pointer;transition:background .15s}
.dsh-au-pkgrow:hover{background:var(--au-hover)}
.dsh-au-pkgname{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-au-pkgver{flex:0 0 auto;margin-left:auto;font-size:11px;color:var(--au-caption);font-variant-numeric:tabular-nums}
.dsh-au-log{margin:0;padding:9px 11px;border-radius:var(--au-radius-md);border:1px solid var(--au-line);
  background:var(--au-surface);color:var(--au-ink);
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:1.6;
  max-height:200px;overflow:auto;white-space:pre-wrap;word-break:break-word}
.dsh-au-logtime{color:var(--au-caption);font-variant-numeric:tabular-nums}
.dsh-au-logtext{color:inherit}

/* 版本管理：一行版本 = 版本号 + 标记 + 右侧动作。 */
.dsh-au-vhead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsh-au-vlist{display:flex;flex-direction:column;gap:2px;max-height:300px;overflow:auto;
  border:1px solid var(--au-line);border-radius:var(--au-radius-md);padding:4px;margin-top:2px;background:var(--au-paper)}
.dsh-au-vrow{display:flex;align-items:center;gap:8px;padding:4px 7px;border-radius:var(--au-radius-sm);min-width:0;transition:background .15s}
.dsh-au-vrow:hover{background:var(--au-hover)}
.dsh-au-vnum{flex:0 0 auto;min-width:92px;font-variant-numeric:tabular-nums;font-size:12.5px;font-weight:600;color:var(--au-ink)}
.dsh-au-vact{flex:0 0 auto;margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
  row-gap:6px}
/* 一个版本 = 恢复 + 删除两个按钮，成组排；组内间距比组间小，读起来才是一对 */
.dsh-au-btngroup{display:inline-flex;align-items:center;gap:6px}
.dsh-au-btn.dsh-au-danger{color:color-mix(in srgb,var(--au-err) 78%,var(--au-ink));
  border-color:color-mix(in srgb,var(--au-err) 40%,var(--au-line-2));
  background:color-mix(in srgb,var(--au-err) 7%,var(--au-paper))}
.dsh-au-btn.dsh-au-danger:hover:not(:disabled){background:color-mix(in srgb,var(--au-err) 14%,var(--au-paper));
  border-color:color-mix(in srgb,var(--au-err) 60%,var(--au-line-2))}
.dsh-au-dim{color:var(--au-caption);font-size:11.5px}
/* 更新说明折叠块：贴着版本行下方，缩进对齐版本号。 */
.dsh-au-notes{margin:0 0 2px 8px;padding-left:8px;border-left:1px solid var(--au-line)}
.dsh-au-notessum{cursor:pointer;font-size:11.5px;color:var(--au-caption);list-style:none;padding:1px 0;user-select:none}
.dsh-au-notessum::-webkit-details-marker{display:none}
.dsh-au-notessum::before{content:"▸ ";color:var(--au-caption)}
.dsh-au-notes[open]>.dsh-au-notessum::before{content:"▾ "}
.dsh-au-notessum:hover{color:var(--au-slate)}
.dsh-au-notesbody{margin:4px 0 0;padding:8px 10px;border-radius:var(--au-radius-sm);
  background:var(--au-surface);border:1px solid var(--au-line);
  font-size:12px;line-height:1.55;max-height:220px;overflow:auto;
  color:var(--au-ink);word-break:break-word}
.dsh-au-notesH{margin:6px 0 2px;font-size:11.5px;font-weight:700;color:var(--au-slate);
  letter-spacing:.01em}
.dsh-au-notesH:first-child{margin-top:0}
.dsh-au-notesP{margin:2px 0;color:var(--au-ink)}
.dsh-au-notesLi{position:relative;margin:1px 0;padding-left:12px;color:var(--au-ink)}
.dsh-au-notesLi::before{content:"·";position:absolute;left:2px;color:var(--au-caption)}
.dsh-au-notesB{font-weight:600;color:var(--au-slate)}
.dsh-au-notesC{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;
  padding:0 3px;border-radius:3px;background:var(--au-hover)}
.dsh-au-notesmore{margin:6px 0 0;padding:0;border:0;background:none;cursor:pointer;
  font:inherit;font-size:11.5px;color:var(--au-blue);text-decoration:underline;text-underline-offset:2px}
.dsh-au-notesmore:hover{color:var(--au-slate)}
.dsh-au-bad{color:color-mix(in srgb,var(--au-err) 72%,var(--au-ink));font-size:11.5px;font-weight:600}
.dsh-au-pivot{flex:0 0 auto;font-size:11px;font-weight:600;line-height:1.7;padding:0 8px;border-radius:999px;
  border:1px solid var(--au-line-2);color:var(--au-slate);background:var(--au-surface)}
.dsh-au-link{color:inherit;text-decoration:none;border-bottom:1px solid var(--au-line-2);padding-bottom:1px;transition:color .15s,border-color .15s}
.dsh-au-link:hover{color:var(--au-blue);border-color:currentColor}
.dsh-au-linkext{margin-left:3px;opacity:.5}

/* 通知卡：照 dsh-cost-meter 的「峰/谷切换提醒」做，色调换成市场那套。 */
.dsh-au-star{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 13px;border-radius:12px;
  border:1px solid color-mix(in srgb,var(--au-warn) 45%,var(--au-line));
  background:color-mix(in srgb,var(--au-warn) 12%,var(--au-paper));color:inherit;text-decoration:none;
  font-size:12.5px;line-height:1.4;transition:background .15s,border-color .15s}
.dsh-au-star:hover{background:color-mix(in srgb,var(--au-warn) 22%,var(--au-paper));border-color:color-mix(in srgb,var(--au-warn) 65%,transparent)}
.dsh-au-star:focus-visible{outline:2px solid var(--au-blue);outline-offset:2px}
.dsh-au-starIcon{font-size:15px;line-height:1}
.dsh-au-starCta{margin-left:auto;color:#7a5200;font-weight:700;white-space:nowrap}
@media (prefers-color-scheme:dark){.dsh-au-starCta{color:#ffd166}}
/* ── 关于：两列键值 + 一条分隔线 + 贯穿整行的项目地址 ── */
.dsh-au-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 22px}
.dsh-au-kv{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0;font-size:12.5px;padding:3px 0}
.dsh-au-kv>span:first-child{color:var(--au-slate);flex:0 0 auto}
.dsh-au-kv>span:last-child,.dsh-au-kv>a{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-au-rule{height:1px;background:var(--au-line);margin:4px 0}
/* ── 列表：行更紧、悬停底色；记录单行 ── */
.dsh-au-plist{display:flex;flex-direction:column;max-height:340px;overflow:auto}
.dsh-au-plist>.dsh-au-row{padding:8px 3px;border-radius:var(--au-radius-sm);transition:background .15s;align-items:center}
.dsh-au-plist>.dsh-au-row:hover{background:var(--au-hover)}
.dsh-au-rec{display:flex;flex-direction:column;max-height:200px;overflow:auto;gap:2px}
.dsh-au-rec>.dsh-au-row{padding:8px 3px;border-radius:var(--au-radius-sm);transition:background .15s;align-items:center}
.dsh-au-rec>.dsh-au-row:hover{background:var(--au-hover)}

.dsh-au-toast{--au-toast-accent:var(--au-blue,#2f6bff);position:fixed;right:16px;bottom:16px;z-index:2147483000;display:flex;flex-direction:column;gap:9px;box-sizing:border-box;width:340px;max-width:calc(100vw - 32px);padding:14px 16px;border-radius:16px;
  /* 和市场卡片同一套语言：纸面 + 描边 + 硬偏移投影；这里的变量不依赖 .dsh-au-wrap，浮层不在它的子树里 */
  border:1px solid var(--dsw-alias-border-l3,rgba(20,40,75,.24));
  background:var(--dsw-alias-bg-layer-1,#fff);
  color:var(--dsw-alias-label-primary,#14284b);
  box-shadow:0 4px 0 var(--dsw-alias-border-l2,rgba(20,40,75,.18)),0 16px 36px #00000024;
  font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;animation:dsh-au-in .22s cubic-bezier(.2,.8,.2,1)}
.dsh-au-toast-badge{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;letter-spacing:.4px;text-transform:uppercase;color:var(--au-toast-accent)}
.dsh-au-toast-badge:before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor;box-shadow:0 0 0 4px color-mix(in srgb,currentColor 16%,transparent);flex:0 0 auto}
.dsh-au-toast-head{display:flex;align-items:flex-start;gap:8px}
.dsh-au-toast-title{flex:1 1 auto;min-width:0;font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328);line-height:1.4}
.dsh-au-toast-x{flex:0 0 auto;width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:-2px -4px 0 0;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:16px;line-height:1;opacity:.6;cursor:pointer;transition:background .15s,opacity .15s}
.dsh-au-toast-x:hover{opacity:1;background:var(--dsw-alias-bg-mask-2,rgba(128,128,128,.14))}
.dsh-au-toast-body{color:var(--dsw-alias-label-secondary,rgba(128,128,128,1));line-height:1.55;font-size:12.5px}
.dsh-au-toast-list{display:flex;flex-direction:column;gap:2px;max-height:190px;overflow:auto;margin:0 -4px}
.dsh-au-toast-item{display:flex;align-items:baseline;gap:8px;padding:3px 6px;border-radius:6px;background:var(--dsw-alias-bg-mask-1,rgba(128,128,128,.08))}
.dsh-au-toast-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary,inherit)}
.dsh-au-toast-ver{flex:0 0 auto;font-size:11.5px;color:var(--dsw-alias-label-tertiary,rgba(128,128,128,.95));font-variant-numeric:tabular-nums}
.dsh-au-toast-more{font-size:11.5px;color:var(--dsw-alias-label-caption,rgba(128,128,128,.85))}
.dsh-au-toast-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding-top:2px}
/* ── 1.0.5：动效与加载态 ───────────────────────────────────────────────
   原则：动效只改 transform / opacity / 颜色，不触发布局；时长走 100–400ms 的
   微交互区间；所有动画都放在 prefers-reduced-motion 的兜底规则内可被关掉。 */
@keyframes dsh-au-rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes dsh-au-out{to{opacity:0;transform:translateY(8px) scale(.97)}}
@keyframes dsh-au-shimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
@keyframes dsh-au-indeterminate{0%{transform:translateX(-110%)}100%{transform:translateX(260%)}}
@keyframes dsh-au-pulse{0%,100%{opacity:1}50%{opacity:.45}}
@keyframes dsh-au-toast-in{from{opacity:0;transform:translateY(16px) scale(.96)}to{opacity:1;transform:none}}
@keyframes dsh-au-toast-life{from{transform:scaleX(1)}to{transform:scaleX(0)}}
@keyframes dsh-au-unfold{from{opacity:0;transform:translateY(-5px)}to{opacity:1;transform:none}}
@keyframes dsh-au-indicator{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
.dsh-au-wrap{--au-ease:cubic-bezier(.22,.8,.24,1);--au-spring:cubic-bezier(.34,1.35,.64,1)}

/* 入场：标题与卡片依次轻微上浮，只做一次（重新渲染不会重播）。 */
.dsh-au-head{animation:dsh-au-rise .36s var(--au-ease) both}
.dsh-au-wrap>.dsh-au-section{animation:dsh-au-rise .42s var(--au-ease) both}
.dsh-au-wrap>.dsh-au-section:nth-child(2){animation-delay:.035s}
.dsh-au-wrap>.dsh-au-section:nth-child(3){animation-delay:.07s}
.dsh-au-wrap>.dsh-au-section:nth-child(4){animation-delay:.105s}
.dsh-au-wrap>.dsh-au-section:nth-child(5){animation-delay:.14s}
.dsh-au-wrap>.dsh-au-section:nth-child(6){animation-delay:.175s}

/* 标题左侧一枚渐变竖条，和卡片里的圆角小方块呼应。 */
.dsh-au-title{position:relative;padding-left:14px;letter-spacing:-.01em}
.dsh-au-title::before{content:"";position:absolute;left:0;top:2px;bottom:2px;width:4px;border-radius:4px;
  background:linear-gradient(180deg,var(--au-accent),color-mix(in srgb,var(--au-accent) 35%,var(--au-warn)));
  box-shadow:0 0 12px color-mix(in srgb,var(--au-accent) 35%,transparent)}

/* 卡片悬停：边框加深 + 一层很轻的浮起投影（不改变盒子尺寸）。 */
.dsh-au-section{position:relative;transition:border-color .28s var(--au-ease),box-shadow .28s var(--au-ease)}
.dsh-au-section:hover{border-color:var(--au-line-2);
  box-shadow:0 1px 0 var(--au-line-2),0 12px 30px -20px color-mix(in srgb,var(--au-ink) 50%,transparent)}

/* 统计格：悬停轻微上浮，数字保持等宽避免抖动。 */
.dsh-au-stat{transition:transform .26s var(--au-ease),border-color .22s var(--au-ease),box-shadow .26s var(--au-ease)}
.dsh-au-stat:hover{transform:translateY(-2px);border-color:var(--au-line-3);
  box-shadow:0 10px 22px -16px color-mix(in srgb,var(--au-accent) 60%,transparent)}
.dsh-au-stat-v{letter-spacing:-.02em}

/* 按钮：悬停上浮 1px，按下回弹并微缩；投影只增减不占位。 */
.dsh-au-btn{transition:transform .2s var(--au-spring),background .18s var(--au-ease),border-color .18s var(--au-ease),box-shadow .22s var(--au-ease),opacity .15s var(--au-ease)}
.dsh-au-btn:hover:not(:disabled){transform:translateY(-1px);
  box-shadow:0 6px 16px -10px color-mix(in srgb,var(--au-blue) 65%,transparent)}
.dsh-au-btn:active:not(:disabled){transform:translateY(0) scale(.965);transition-duration:.08s}
.dsh-au-primary{box-shadow:0 4px 14px -9px color-mix(in srgb,var(--au-ink) 70%,transparent)}
.dsh-au-primary:hover:not(:disabled){transform:translateY(-1px);
  box-shadow:0 9px 22px -10px color-mix(in srgb,var(--au-ink) 65%,transparent)}

/* 输入类：悬停时描边略深，聚焦时已有光晕，这里补上平滑过渡。 */
.dsh-au-input,.dsh-au-select,.dsh-au-url,.dsh-au-search{transition:border-color .2s var(--au-ease),box-shadow .25s var(--au-ease),background .2s var(--au-ease)}
.dsh-au-input:hover:not(:disabled),.dsh-au-select:hover:not(:disabled),.dsh-au-url:hover,.dsh-au-search:hover{border-color:var(--au-line-3)}
.dsh-au-select{cursor:pointer}

/* 开关：原生 checkbox 藏成透明的可访问性载体，滑块走 spring 曲线。 */
.dsh-au-switch{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;margin-top:2px;cursor:pointer}
.dsh-au-switch-input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;z-index:1}
.dsh-au-switch-input:disabled{cursor:default}
.dsh-au-switch-track{position:relative;display:block;width:38px;height:22px;border-radius:999px;
  border:1px solid var(--au-line-2);background:color-mix(in srgb,var(--au-slate) 20%,var(--au-paper));
  transition:background .24s var(--au-ease),border-color .24s var(--au-ease),box-shadow .24s var(--au-ease)}
.dsh-au-switch-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;
  background:var(--au-paper);box-shadow:0 1px 3px color-mix(in srgb,#000 30%,transparent),0 0 0 .5px var(--au-line-2);
  transition:transform .3s var(--au-spring),background .24s var(--au-ease)}
.dsh-au-switch:hover .dsh-au-switch-track{border-color:var(--au-line-3)}
.dsh-au-switch-input:checked+.dsh-au-switch-track{background:var(--au-accent);border-color:transparent;
  box-shadow:0 2px 10px -4px color-mix(in srgb,var(--au-accent) 70%,transparent)}
.dsh-au-switch-input:checked+.dsh-au-switch-track .dsh-au-switch-knob{transform:translateX(16px);background:#fff}
.dsh-au-switch-input:focus-visible+.dsh-au-switch-track{outline:2px solid var(--au-blue);outline-offset:2px}
.dsh-au-switch-input:disabled+.dsh-au-switch-track{opacity:.45}

/* 加载骨架：和真实内容同高同节奏的闪光条，加载完不跳动。 */
.dsh-au-skel{display:flex;flex-direction:column;gap:9px;padding:7px 2px}
.dsh-au-skel-line{display:block;height:11px;border-radius:999px;
  background:linear-gradient(90deg,color-mix(in srgb,var(--au-slate) 9%,transparent) 20%,color-mix(in srgb,var(--au-slate) 21%,transparent) 40%,color-mix(in srgb,var(--au-slate) 9%,transparent) 60%);
  background-size:200% 100%;animation:dsh-au-shimmer 1.5s linear infinite}

/* 运行进度：确定进度用宽度过渡，不确定阶段（正在生效）用滑条来回扫。 */
.dsh-au-progressbox{display:flex;flex-direction:column;gap:7px}
.dsh-au-progress{position:relative;height:6px;border-radius:999px;overflow:hidden;
  background:color-mix(in srgb,var(--au-accent) 14%,var(--au-surface));box-shadow:inset 0 0 0 1px var(--au-line)}
.dsh-au-progressfill{position:absolute;left:0;top:0;bottom:0;min-width:6px;border-radius:999px;
  background:linear-gradient(90deg,var(--au-accent),color-mix(in srgb,var(--au-accent) 55%,var(--au-success)));
  transition:width .45s var(--au-ease);overflow:hidden}
.dsh-au-progressfill::after{content:"";position:absolute;inset:0;
  background:linear-gradient(90deg,transparent,color-mix(in srgb,#fff 50%,transparent),transparent);
  background-size:200% 100%;animation:dsh-au-shimmer 1.3s linear infinite}
.dsh-au-progress.indeterminate .dsh-au-progressfill{width:38%;animation:dsh-au-indeterminate 1.25s var(--au-ease) infinite}
.dsh-au-progress.indeterminate .dsh-au-progressfill::after{display:none}
.dsh-au-progress+.dsh-au-badge{animation:dsh-au-indicator .24s var(--au-spring) both}
.dsh-au-progressmeta{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-au-progresscancel{margin-left:auto;min-height:24px;padding:2px 10px;font-size:11.5px}
.dsh-au-progressline{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:11.5px;color:var(--au-caption);line-height:1.45}
.dsh-au-progresslinelabel{flex:0 0 auto;font-weight:600;color:var(--au-slate)}
.dsh-au-progresslinetext{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--au-slate)}
.dsh-au-callout{display:flex;flex-direction:column;gap:3px;padding:9px 12px;border-radius:var(--au-radius-md);font-size:12px;line-height:1.5;border:1px solid var(--au-line-2);background:var(--au-surface)}
.dsh-au-callout.warn{border-color:color-mix(in srgb,var(--au-warn) 45%,var(--au-line));background:color-mix(in srgb,var(--au-warn) 9%,var(--au-paper))}
.dsh-au-callout.warn strong{color:color-mix(in srgb,var(--au-warn) 72%,var(--au-ink));font-weight:700}

/* 版本列表：展开/收起的版本表轻微下落；当前版本一行带淡绿底与左侧标线。 */
.dsh-au-vlist{animation:dsh-au-unfold .24s var(--au-ease)}
.dsh-au-notesbody{animation:dsh-au-unfold .22s var(--au-ease)}
.dsh-au-vrow{transition:background .18s var(--au-ease),box-shadow .18s var(--au-ease)}
.dsh-au-vrow.current{background:color-mix(in srgb,var(--au-success) 11%,transparent);
  box-shadow:inset 2px 0 0 color-mix(in srgb,var(--au-success) 70%,transparent)}
.dsh-au-vrow.current:hover{background:color-mix(in srgb,var(--au-success) 16%,transparent)}
.dsh-au-pkgrow{transition:background .16s var(--au-ease),transform .18s var(--au-ease)}
.dsh-au-pkgrow:hover{background:var(--au-hover)}
.dsh-au-notes[open]>.dsh-au-notessum{color:var(--au-slate)}

/* 滚动条：细轨道，滑到边缘不突兀；只在插件自己的包装内生效。 */
.dsh-au-wrap ::-webkit-scrollbar{width:8px;height:8px}
.dsh-au-wrap ::-webkit-scrollbar-track{background:transparent}
.dsh-au-wrap ::-webkit-scrollbar-thumb{border-radius:999px;border:2px solid transparent;background-clip:padding-box;
  background-color:color-mix(in srgb,var(--au-slate) 26%,transparent)}
.dsh-au-wrap ::-webkit-scrollbar-thumb:hover{background-color:color-mix(in srgb,var(--au-slate) 42%,transparent)}
.dsh-au-scroll,.dsh-au-pkglist,.dsh-au-vlist,.dsh-au-plist,.dsh-au-rec,.dsh-au-log,.dsh-au-notesbody,.dsh-au-toast-list{scrollbar-width:thin}

/* 通知卡：入场带一点回弹；底部一条倒计时进度线，退场先淡出再移除。 */
.dsh-au-toast{overflow:hidden;animation:dsh-au-toast-in .34s var(--au-spring)}
.dsh-au-toast.leaving{animation:dsh-au-out .18s var(--au-ease) forwards;pointer-events:none}
.dsh-au-toast-progress{position:absolute;left:0;right:0;bottom:0;height:2px;transform-origin:left center;
  background:linear-gradient(90deg,var(--au-toast-accent,var(--dsw-alias-button-info-fill,#2f6bff)),color-mix(in srgb,var(--au-toast-accent,#2f6bff) 45%,transparent));
  animation:dsh-au-toast-life linear forwards}
.dsh-au-toast-badge:before{animation:dsh-au-pulse 1.9s ease-in-out infinite}

/* 减少动态效果：所有位移动画、过渡与骨架闪光全部关闭，进度条退化为静态条。 */
@media (prefers-reduced-motion:reduce){
  .dsh-au-wrap *,.dsh-au-wrap *::before,.dsh-au-wrap *::after,
  .dsh-au-toast,.dsh-au-toast *,.dsh-au-toast *::before{animation:none!important;transition:none!important}
  .dsh-au-progress.indeterminate .dsh-au-progressfill{width:60%}
  .dsh-au-btn:hover:not(:disabled),.dsh-au-stat:hover{transform:none}
}
/* ── 1.0.9：一键修复兼容问题 ─────────────────────────────────────────
   修复卡片沿用纸面、描边与硬投影；状态色同时给出字面兜底，暗色主题也可读。 */
.dsh-au-repair-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dsh-au-repair-host{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;
  border:1px solid var(--au-line-2,#14284b3d);background:var(--au-surface,#f6eedd);font-size:11.5px;color:var(--au-slate,#4f6282)}
.dsh-au-repair-host-k{color:var(--au-caption,#717f99)}
.dsh-au-repair-host-v{font-weight:700;color:var(--au-ink,#14284b);font-variant-numeric:tabular-nums}
.dsh-au-repair-planmeta{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;font-size:11.5px;color:var(--au-caption,#717f99)}
.dsh-au-repair-planmeta>span{display:inline-flex;align-items:center;gap:5px}
.dsh-au-repair-planmeta b{font-weight:700;color:var(--au-slate,#4f6282);font-variant-numeric:tabular-nums}
.dsh-au-repair-list{display:flex;flex-direction:column;gap:8px}
.dsh-au-repair-item{display:flex;flex-direction:column;gap:8px;padding:11px 12px;border-radius:12px;
  border:1px solid var(--au-line,#14284b2e);background:var(--au-paper,#fff);box-shadow:0 1px 0 var(--au-line-2,#14284b3d);min-width:0}
.dsh-au-repair-item.dsh-au-repair-manual{border-left:3px solid var(--au-warn,#e59a00);background:color-mix(in srgb,var(--au-warn,#e59a00) 6%,var(--au-paper,#fff))}
.dsh-au-repair-itemhead{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dsh-au-repair-name{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.dsh-au-repair-name strong{font-size:13px;font-weight:700;color:var(--au-ink,#14284b);word-break:break-word}
.dsh-au-repair-version{font-size:11.5px;color:var(--au-caption,#717f99);font-variant-numeric:tabular-nums}
.dsh-au-repair-tags{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dsh-au-repair-tags .dsh-au-repair-tag{display:inline-flex;align-items:center;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;
  border:1px solid var(--au-line-2,#14284b3d);background:var(--au-surface,#f6eedd);color:var(--au-slate,#4f6282);white-space:nowrap}
.dsh-au-repair-tags .dsh-au-repair-tag.dsh-au-repair-auto{color:#0f6b4c;border-color:#19a97466;background:#19a97418}
.dsh-au-repair-tags .dsh-au-repair-tag.dsh-au-repair-manual{color:#7a5200;border-color:#e59a0066;background:#e59a001c}
.dsh-au-repair-body{display:flex;flex-direction:column;gap:5px;min-width:0}
.dsh-au-repair-kv{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:12px;line-height:1.55}
.dsh-au-repair-k{flex:0 0 auto;color:var(--au-caption,#717f99);min-width:72px}
.dsh-au-repair-v{flex:1 1 auto;min-width:0;color:var(--au-ink,#14284b);word-break:break-word;white-space:pre-wrap}
.dsh-au-repair-reason{margin:2px 0 0;padding:8px 10px;border-radius:var(--au-radius-sm,6px);font-size:12px;line-height:1.55;
  color:var(--au-ink,#14284b);background:var(--au-surface,#f6eedd);border:1px solid var(--au-line,#14284b2e);white-space:pre-wrap;word-break:break-word}
.dsh-au-repair-advice{margin:0;font-size:12px;line-height:1.55;color:#7a5200;word-break:break-word}
.dsh-au-repair-notes{margin:0;padding-left:16px;font-size:11.5px;line-height:1.6;color:var(--au-slate,#4f6282)}
.dsh-au-repair-legacy{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:var(--au-radius-sm,6px);
  border:1px dashed var(--au-line-2,#14284b3d);background:var(--au-paper,#fff)}
.dsh-au-repair-legacyrow{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline;font-size:11.5px;color:var(--au-slate,#4f6282)}
.dsh-au-repair-code{padding:1px 5px;border-radius:4px;background:var(--au-hover,#2f6bff14);color:var(--au-ink,#14284b);
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;word-break:break-word}
.dsh-au-repair-cmd{display:flex;align-items:flex-start;gap:8px;padding:7px 9px;border-radius:var(--au-radius-sm,6px);
  border:1px solid var(--au-line,#14284b2e);background:var(--au-surface,#f6eedd)}
.dsh-au-repair-cmdtext{flex:1 1 auto;min-width:0;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:11.5px;line-height:1.6;color:var(--au-ink,#14284b);white-space:pre-wrap;word-break:break-word}
.dsh-au-repair-copy{flex:0 0 auto;min-height:24px;padding:2px 9px;font-size:11.5px}
.dsh-au-repair-progress{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:var(--au-radius-md,10px);
  border:1px solid #2f6bff55;background:color-mix(in srgb,var(--au-blue,#2f6bff) 8%,var(--au-paper,#fff))}
.dsh-au-repair-progressmeta{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;font-size:12px;color:var(--au-slate,#4f6282)}
.dsh-au-repair-progressmeta strong{color:var(--au-ink,#14284b);font-weight:700}
.dsh-au-repair-progressline{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;
  line-height:1.55;color:var(--au-slate,#4f6282);white-space:pre-wrap;word-break:break-word}
.dsh-au-repair-result{display:flex;flex-direction:column;gap:8px;padding:11px 12px;border-radius:12px;
  border:1px solid var(--au-line-2,#14284b3d);background:var(--au-surface,#f6eedd)}
.dsh-au-repair-result.dsh-au-repair-tone-repaired,.dsh-au-repair-result.dsh-au-repair-tone-noop{border-color:#19a97466;background:#19a97412}
.dsh-au-repair-result.dsh-au-repair-tone-restart{border-color:#e59a0066;background:#e59a0018}
.dsh-au-repair-result.dsh-au-repair-tone-partial{border-color:#e59a0066;background:#e59a0014}
.dsh-au-repair-result.dsh-au-repair-tone-failed{border-color:#f0507a77;background:#f0507a14}
.dsh-au-repair-result.dsh-au-repair-tone-rolled-back{border-color:#2f6bff55;background:#2f6bff0e}
.dsh-au-repair-resulthead{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-au-repair-resulthead strong{font-size:13px;font-weight:700;color:var(--au-ink,#14284b)}
.dsh-au-repair-resultmeta{display:flex;align-items:center;gap:6px 12px;flex-wrap:wrap;font-size:11.5px;color:var(--au-caption,#717f99)}
.dsh-au-repair-items{display:flex;flex-direction:column;gap:6px}
.dsh-au-repair-resultitem{display:flex;flex-direction:column;gap:3px;padding:8px 10px;border-radius:var(--au-radius-sm,6px);
  border:1px solid var(--au-line,#14284b2e);background:var(--au-paper,#fff);font-size:12px;line-height:1.55;min-width:0}
.dsh-au-repair-resultmain{display:flex;align-items:center;gap:6px 8px;flex-wrap:wrap}
.dsh-au-repair-resultmain strong{font-weight:700;color:var(--au-ink,#14284b);word-break:break-word}
.dsh-au-repair-resultmeta{min-width:0}
.dsh-au-repair-resultitem .dsh-au-repair-detail{margin:0;color:var(--au-slate,#4f6282);font-size:11.5px;white-space:pre-wrap;word-break:break-word}
.dsh-au-repair-empty{display:flex;flex-direction:column;gap:3px;padding:11px 12px;border-radius:12px;
  border:1px solid #19a97466;background:#19a97412}
.dsh-au-repair-empty strong{font-size:13px;font-weight:700;color:#0f6b4c}
.dsh-au-repair-empty span{font-size:12px;color:var(--au-slate,#4f6282)}
.dsh-au-repair-notice{margin:0;font-size:12px;line-height:1.55;color:var(--au-slate,#4f6282)}
.dsh-au-repair-notice.dsh-au-repair-err{color:#b4234d}
.dsh-au-repair-notice.dsh-au-repair-ok{color:#0f6b4c}
.dsh-au-repair-confirm{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--au-radius-md,10px);
  border:1px solid #f0507a66;background:#f0507a10}
.dsh-au-repair-confirmtext{margin:0;font-size:12px;line-height:1.55;color:var(--au-ink,#14284b)}
.dsh-au-repair-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
@media (prefers-color-scheme:dark){
  .dsh-au-repair-tags .dsh-au-repair-tag.dsh-au-repair-auto,.dsh-au-repair-empty strong,.dsh-au-repair-notice.dsh-au-repair-ok{color:#66e0b3}
  .dsh-au-repair-tags .dsh-au-repair-tag.dsh-au-repair-manual,.dsh-au-repair-advice{color:#ffd166}
  .dsh-au-repair-notice.dsh-au-repair-err{color:#ff8aa8}
}

/* ── 1.1.0：细节与动效收口 ─────────────────────────────────────────
   修复卡片入场与状态切换用轻过渡；键盘焦点环统一，减少动态效果下全部关闭。 */
@keyframes dsh-au-card-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.dsh-au-repair-result,.dsh-au-repair-progress{animation:dsh-au-card-in .22s var(--au-ease) both;transition:border-color .2s var(--au-ease),background-color .2s var(--au-ease)}
.dsh-au-repair-item{transition:border-color .16s var(--au-ease),background-color .16s var(--au-ease)}
.dsh-au-wrap :is(button,input,summary,a):focus-visible{outline:2px solid var(--au-blue,#2f6bff);outline-offset:2px}
@media (prefers-reduced-motion:reduce){
  .dsh-au-repair-result,.dsh-au-repair-progress,.dsh-au-repair-item{animation:none!important;transition:none!important}
}

`

    /** 只注入一次：id 存在就跳过，重复挂载/热更新都不会叠出第二份样式表。 */
    function installStyles() {
      try {
        const doc = typeof document === 'undefined' ? null : document
        if (doc === null || doc.head === null) return
        if (doc.getElementById(CSS_ID) !== null) return
        const tag = doc.createElement('style')
        tag.id = CSS_ID
        tag.setAttribute('data-dsh-aupdate', 'styles')
        tag.textContent = CSS_TEXT
        doc.head.appendChild(tag)
      } catch {}
    }

    /* 类名映射：组件里写 S.card 就等于挂上 dsh-au-section。 */
    const S = {
      wrap: 'dsh-au-wrap',
      head: 'dsh-au-head',
      title: 'dsh-au-title',
      sub: 'dsh-au-sub',
      card: 'dsh-au-section',
      h: 'dsh-au-h',
      note: 'dsh-au-note',
      row: 'dsh-au-row',
      labelBox: 'dsh-au-labelbox',
      label: 'dsh-au-label',
      hint: 'dsh-au-hint',
      input: 'dsh-au-input',
      select: 'dsh-au-select',
      search: 'dsh-au-search',
      url: 'dsh-au-url',
      vhead: 'dsh-au-vhead',
      vlist: 'dsh-au-vlist',
      vrow: 'dsh-au-vrow',
      vnum: 'dsh-au-vnum',
      vact: 'dsh-au-vact',
      dim: 'dsh-au-dim',
      bad: 'dsh-au-bad',
      pivot: 'dsh-au-pivot',
      actions: 'dsh-au-actions',
      btn: 'dsh-au-btn',
      btnPrimary: 'dsh-au-btn dsh-au-primary',
      btnDanger: 'dsh-au-btn dsh-au-danger',
      status: 'dsh-au-status',
      err: 'dsh-au-err',
      meta: 'dsh-au-meta',
      cards: 'dsh-au-cards',
      stat: 'dsh-au-stat',
      statK: 'dsh-au-stat-k',
      statV: 'dsh-au-stat-v',
      check: 'dsh-au-check',
      logBox: 'dsh-au-log',
      logTime: 'dsh-au-logtime',
      logText: 'dsh-au-logtext',
      scrollList: 'dsh-au-scroll',
      pkgList: 'dsh-au-pkglist',
      pkgRow: 'dsh-au-pkgrow',
      pkgName: 'dsh-au-pkgname',
      pkgVer: 'dsh-au-pkgver',
      link: 'dsh-au-link',
      linkExt: 'dsh-au-linkext',
      num: 'dsh-au-num',
    }
    function Toggle(props) {
      const { checked, onChange, disabled } = props
      return h('input', {
        type: 'checkbox',
        checked: checked === true,
        disabled: disabled === true,
        onChange: (event) => onChange(event.target.checked),
        className: S.check,
      })
    }

    /**
     * 拨动开关：原生 checkbox 只做透明的可访问性载体（Tab / 空格 / 读屏语义不变），
     * 视觉由旁边的 track + knob 承担，滑块用 spring 曲线平移。
     */
    function Switch(props) {
      const { checked, onChange, disabled } = props
      return h('label', { className: 'dsh-au-switch' },
        h('input', {
          type: 'checkbox',
          className: 'dsh-au-switch-input',
          checked: checked === true,
          disabled: disabled === true,
          onChange: (event) => onChange(event.target.checked),
        }),
        h('span', { className: 'dsh-au-switch-track', 'aria-hidden': 'true' },
          h('span', { className: 'dsh-au-switch-knob' }),
        ),
      )
    }

    /** 加载骨架：比一个省略号更能表达「内容马上就来」，也避免加载完再撑开高度。 */
    function Skeleton(props) {
      const lines = Math.max(1, Number(props?.lines ?? 3))
      return h('div', { className: 'dsh-au-skel', 'aria-hidden': 'true' },
        Array.from({ length: lines }, (_, index) => h('span', {
          key: index,
          className: 'dsh-au-skel-line',
          style: { width: index === lines - 1 ? '58%' : `${94 - index * 7}%` },
        })),
      )
    }

    function SwitchRow(props) {
      const { label, hint, value, onChange, disabled } = props
      return h('div', { className: S.row },
        h('div', { className: S.labelBox },
          h('span', { className: S.label }, label),
          hint ? h('span', { className: S.hint }, hint) : null,
        ),
        h(Switch, { checked: value, onChange, disabled }),
      )
    }

    function NumberRow(props) {
      const { label, hint, value, onChange, min, max, disabled } = props
      return h('div', { className: S.row },
        h('div', { className: S.labelBox },
          h('span', { className: S.label }, label),
          hint ? h('span', { className: S.hint }, hint) : null,
        ),
        h('input', {
          type: 'number',
          value: value === undefined || value === null ? '' : String(value),
          min: String(min ?? 0),
          max: String(max ?? 100000),
          disabled: disabled === true,
          onChange: (event) => {
            const next = Number(event.target.value)
            if (Number.isFinite(next)) onChange(next)
          },
          className: S.input,
        }),
      )
    }

    /**
     * HH:MM 输入。用 type="time" 而不是文本框：交给浏览器保证格式，
     * 后端也仍然会校验一次（写坏的设置不该让「每天几点」永远不触发）。
     */
    function ClockRow(props) {
      const { label, hint, value, onChange, disabled } = props
      return h('div', { className: S.row },
        h('div', { className: S.labelBox },
          h('span', { className: S.label }, label),
          hint ? h('span', { className: S.hint }, hint) : null,
        ),
        h('input', {
          type: 'time',
          value: typeof value === 'string' ? value : '03:00',
          disabled: disabled === true,
          onChange: (event) => onChange(event.target.value),
          className: S.input,
        }),
      )
    }

    /**
     * 调度模式选择器。
     *
     * 用原生 select 而不是按钮组：设置页是没有构建步骤的裸客户端脚本，
     * select 在暗色/亮色主题下都由系统负责，比自己画的按钮组更不容易出错。
     */
    function SelectRow(props) {
      const { label, hint, value, options, onChange, disabled } = props
      return h('div', { className: S.row },
        h('div', { className: S.labelBox },
          h('span', { className: S.label }, label),
          hint ? h('span', { className: S.hint }, hint) : null,
        ),
        h('select', {
          value,
          disabled: disabled === true,
          onChange: (event) => onChange(event.target.value),
          className: S.select,
        }, options.map((option) => h('option', { key: option.value, value: option.value }, option.label))),
      )
    }

    /**
     * 「现在算不算闲」这一行。
     *
     * 光给两个数字（静默阈值、单轮上限）用户没法判断插件到底在等什么：
     * 明明没在开会话，为什么一直不更新？把服务端算出来的会话年龄和锁持有者
     * 直接摆出来，就不用去翻日志猜。读不到就整行不渲染，不占位置。
     */
    function gateLine(state) {
      const gate = state?.gate
      if (gate === null || gate === undefined) return null
      const parts = []
      if (gate.sessionAgeMinutes === null || gate.sessionAgeMinutes === undefined) {
        parts.push(T.gateUnknown)
      } else {
        parts.push(T.gateSessionAge.replace('{n}', String(gate.sessionAgeMinutes)))
      }
      if (typeof gate.lock === 'string' && gate.lock !== '') {
        parts.push(T.gateLocked.replace('{who}', gate.lock))
      }
      return h('div', { className: S.labelBox },
        h('span', { className: S.hint }, parts.join(' · ')),
      )
    }

    /**
     * 勾选清单。
     *
     * 原来是两个 textarea，让用户一行一个包名敲进去。难用在两处：包名得照着
     * node_modules 手抄，抄错一个字符这条规则就永远不生效、也不会报错；而且看不出
     * 自己填的到底是不是想排除的那个。改成从 /state 拿到的已装清单直接勾。
     */
    function PackagePicker(props) {
      useLang()
      const { packages, selected, onChange } = props
      const [query, setQuery] = useState('')
      const chosen = useMemo(() => new Set(Array.isArray(selected) ? selected : []), [selected])
      const all = useMemo(() => (Array.isArray(packages) ? packages : []), [packages])
      const rows = useMemo(() => {
        const text = query.trim().toLowerCase()
        if (text === '') return all
        return all.filter((item) => String(item.name).toLowerCase().includes(text))
      }, [all, query])

      const commit = (next) => onChange(Array.from(next).sort())

      const toggle = (name) => {
        const next = new Set(chosen)
        if (next.has(name)) next.delete(name)
        else next.add(name)
        commit(next)
      }

      // 全选/清空只作用于当前筛选出来的行：搜索之后再点「全选」，
      // 用户的意思是「把搜到的都勾上」，不是把看不见的也一并改掉。
      const setVisible = (on) => {
        const next = new Set(chosen)
        for (const item of rows) {
          if (on) next.add(item.name)
          else next.delete(item.name)
        }
        commit(next)
      }

      if (all.length === 0) return h('span', { className: S.status }, T.pkgsEmpty)

      return h('div', { className: 'dsh-au-col' },
        h('div', { className: S.actions },
          h('input', {
            type: 'search',
            value: query,
            placeholder: T.pkgsSearch,
            onChange: (event) => setQuery(event.target.value),
            className: S.search,
            style: { flex: '1 1 160px' },
          }),
          h('button', { type: 'button', className: S.btn, onClick: () => setVisible(true) }, T.pkgsAll),
          h('button', { type: 'button', className: S.btn, onClick: () => setVisible(false) }, T.pkgsNone),
          h('span', { className: S.hint }, T.pkgsCount.replace('{n}', String(chosen.size))),
        ),
        h('div', { className: S.pkgList },
          rows.length === 0
            ? h('span', { className: S.status, style: { padding: '4px' } }, T.pkgsNoMatch)
            : rows.map((item) => h('label', { key: item.name, className: S.pkgRow, title: item.name },
                h(Toggle, { checked: chosen.has(item.name), onChange: () => toggle(item.name) }),
                h('span', { className: S.pkgName }, item.name),
                item.version === ''
                  ? h('span', { className: S.pkgVer }, T.pkgsNotInstalled)
                  : h('span', { className: S.pkgVer }, item.version),
              )),
        ),
      )
    }

    /**
     * GitHub 仓库映射输入框：「包名 = owner/repo」每行一条。
     * 必须保留本地文本 state：用户敲到一半的 `dsh-ops = ` 行在后端规范化后是空值，
     * 若每次 render 都从 props.value 拼字符串，输入框会把光标后面的内容吃掉。
     * 只有外部值与当前文本解析结果不一致时才回写文本。
     */
    function parseGithubSourcesText(text) {
      const out = {}
      for (const rawLine of String(text || '').split('\n')) {
        const line = rawLine.replace(/#.*$/u, '').trim()
        if (line === '') continue
        const at = line.indexOf('=')
        if (at <= 0) continue
        const pkg = line.slice(0, at).trim()
        const repoRaw = line.slice(at + 1).trim()
        if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/u.test(pkg)) continue
        const clean = repoRaw
          .replace(/^git\+/iu, '')
          .replace(/^github:/iu, '')
          .replace(/^(?:https?:\/\/|git:\/\/|ssh:\/\/)github\.com\//iu, '')
          .replace(/^git@github\.com:/iu, '')
        const parts = clean.split(/[/#?]/u).filter(Boolean)
        if (parts.length < 2) continue
        const owner = parts[0]
        const repo = parts[1].replace(/\.git$/iu, '')
        if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?$/u.test(owner)) continue
        if (!/^[A-Za-z0-9._-]{1,100}$/u.test(repo) || repo === '.' || repo === '..' || repo.startsWith('.')) continue
        out[pkg] = owner + '/' + repo
      }
      return out
    }

    function formatGithubSources(value) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return ''
      return Object.keys(value).sort().map((key) => key + ' = ' + value[key]).join('\n')
    }

    function GithubSourcesField(props) {
      useLang()
      const value = props.value !== null && typeof props.value === 'object' && !Array.isArray(props.value) ? props.value : {}
      const valueKey = JSON.stringify(value)
      const [text, setText] = useState(() => formatGithubSources(value))
      useEffect(() => {
        const current = parseGithubSourcesText(text)
        if (JSON.stringify(current) !== JSON.stringify(value)) {
          setText(formatGithubSources(value))
        }
      }, [valueKey])
      return h('textarea', {
        value: text,
        rows: 3,
        spellcheck: false,
        placeholder: 'dsh-ops = T-Auto/dsh-ops',
        className: S.url,
        style: {
          width: '100%',
          boxSizing: 'border-box',
          minHeight: '76px',
          resize: 'vertical',
          fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
          padding: '8px 10px',
          lineHeight: '1.5',
        },
        onChange: (event) => {
          const nextText = event.target.value
          setText(nextText)
          props.onChange(parseGithubSourcesText(nextText))
        },
      })
    }

    /**
     * 「关于 aupdate」信息组。
     *
     * 照 Bloom 设置页的「关于 Bloom」做：版本、更新日志、仓库、反馈四行纯信息，
     * 再加「点个星 / 分享」。版本从 /state 读（随 package.json 变），不写死。
     *
     * 分享用 clipboard 复制项目地址：navigator.share 在桌面 webview 里多半不可用，
     * 而「复制地址」在任何环境都能工作；失败就让用户手动复制，不静默吞掉。
     */
    function AboutCard(props) {
      useLang()
      const [shareHint, setShareHint] = useState('')
      const version = props.version || ''
      const dshVersion = props.dshVersion || ''

      const extLink = (href, label) => h('a', {
        href,
        target: '_blank',
        rel: 'noopener noreferrer',
        className: S.link,
      }, label, h('span', { className: S.linkExt, 'aria-hidden': 'true' }, '↗'))

      const share = async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(REPO_URL)
            setShareHint(T.aboutShareDone)
            return
          }
          setShareHint(T.aboutShareFail)
        } catch {
          setShareHint(T.aboutShareFail)
        }
      }

      // 两列键值：同类相邻（版本/DSH 版本、更新日志/源码仓库、反馈/分享）。
      // 「点个星」不在这里了——Star 条在整页最底下。
      const kv = (key, label, value) => h('div', { className: 'dsh-au-kv', key },
        h('span', null, label),
        value,
      )

      return h('div', { className: S.card },
        h('h3', { className: S.h }, T.about),
        h('div', { className: 'dsh-au-grid2' },
          kv('version', T.aboutVersion, h('span', { className: S.num }, version === '' ? '…' : 'v' + version)),
          kv('dsh', T.dshVersion, h('span', { className: S.num }, dshVersion === '' ? '—' : dshVersion)),
          kv('changelog', T.aboutChangelog, extLink(CHANGELOG_URL, T.aboutChangelogLink)),
          kv('repo', T.aboutRepo, extLink(REPO_URL, 'GitHub')),
          kv('feedback', T.aboutFeedback, extLink(ISSUES_URL, T.aboutFeedbackLink)),
          kv('share', T.aboutShare, h('button', { type: 'button', className: S.btn, onClick: () => void share() }, T.aboutShare)),
        ),
        h('div', { className: 'dsh-au-rule' }),
        kv('url', T.aboutProject, extLink(REPO_URL, REPO_URL.replace('https://', ''))),
        shareHint ? h('span', { className: S.status }, shareHint) : null,
      )
    }

    function AutoUpdateCard() {
      useLang()
      const [state, setState] = useState(null)
      const [draft, setDraft] = useState(null)
      const [phase, setPhase] = useState('loading') // loading | ready | error
      const [saveHint, setSaveHint] = useState('')
      const [cleaning, setCleaning] = useState(false)
      const [cleanHint, setCleanHint] = useState('')

      const load = useCallback(async () => {
        setPhase('loading')
        try {
          const next = await getState(LANG)
          // 语言先落地再渲染：否则第一屏会先按系统语言画一次，再跳成用户选的。
          applyLang(next?.settings?.lang)
          setState(next)
          setDraft(next.settings)
          setPhase('ready')
        } catch {
          setPhase('error')
        }
        // 这里故意不依赖 LANG。曾经把 LANG 放进依赖，结果是：切到 English 时 load 重跑，
        // 而服务端此刻还存着旧值 auto，于是 applyLang('auto') 把它改回跟随系统、
        // setDraft 又把下拉重置——用户看到的就是「选了 English 自己跳回去」。
      }, [])

      useEffect(() => { void load() }, [load])

      /**
       * 立即保存。
       *
       * 原来是「改一堆 → 点保存」：改完直接关掉页面，改动就全丢了；显示语言这种偏好
       * 尤其容易忘。现在每个改动就地落盘，没有保存按钮。
       *
       * 两件事必须处理对：
       * - 数字框每敲一个字符就触发一次改动，所以攒 350ms 合成一个请求；
       * - 请求还在飞的时候又来了新改动，就等它回来再补一次，绝不并发写——
       *   服务端是「读当前 + 合并 + 写」，两个请求同时进来会丢掉一个。
       */
      const pendingRef = useRef({})
      const timerRef = useRef(null)
      const inflightRef = useRef(false)

      const flush = useCallback(async () => {
        if (inflightRef.current) return
        const batch = pendingRef.current
        if (Object.keys(batch).length === 0) return
        pendingRef.current = {}
        inflightRef.current = true
        setSaveHint(T.saving)
        try {
          const next = await saveState(batch)
          // 只换 state（lastRun、history 这些由服务端算），不回灌草稿：
          // 草稿里可能已经有比这份响应更新的输入。
          setState(next)
          // 服务端对「不认识 / 校验不过」的键会静默丢掉，接口却仍然回 200。
          // 拿回来的快照和刚才提交的值比一下：没变的就是没存进去，别报「已保存」。
          // exclude 由服务端重排过，不比；它的顺序不影响语义。
          const ignored = Object.keys(batch).filter((key) => key !== 'exclude' &&
            JSON.stringify(next?.settings?.[key]) !== JSON.stringify(batch[key]))
          setSaveHint(ignored.length > 0
            ? T.saveIgnored.replace('{keys}', ignored.join(', '))
            : T.saved + ' · ' + T.savedHint)
        } catch {
          // 失败的键补回队列，下次改动会一起重试，不静默吞掉用户的设置。
          pendingRef.current = { ...batch, ...pendingRef.current }
          setSaveHint(T.failed)
        } finally {
          inflightRef.current = false
          if (Object.keys(pendingRef.current).length > 0 && timerRef.current === null) {
            timerRef.current = setTimeout(() => { timerRef.current = null; void flush() }, 350)
          }
        }
      }, [])

      const patch = useCallback((key, value) => {
        setDraft((prev) => (prev === null ? prev : { ...prev, [key]: value }))
        setSaveHint('')
        pendingRef.current[key] = value
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => { timerRef.current = null; void flush() }, 350)
      }, [flush])

      // 卸载时别把定时器留下，否则会对已经卸载的组件 setState。
      useEffect(() => () => {
        if (timerRef.current !== null) clearTimeout(timerRef.current)
      }, [])


      const doCleanup = useCallback(async () => {
        if (cleaning) return
        setCleaning(true)
        setCleanHint('')
        try {
          const result = await cleanup()
          const total = Number(result?.history ?? 0) + Number(result?.log ?? 0)
          setCleanHint(total > 0 ? T.cleanDone.replace('{n}', String(total)) : T.cleanNothing)
          try {
            const next = await getState(LANG)
            setState(next)
          } catch {}
        } catch {
          setCleanHint(T.cleanFail)
        } finally {
          setCleaning(false)
        }
      }, [cleaning])

      if (phase === 'error') {
        return h('div', { className: S.card },
          h('span', { className: S.err }, T.unavailable),
          h('div', { className: S.actions }, h('button', { type: 'button', className: S.btn, onClick: () => void load() }, T.retry)),
        )
      }

      if (phase === 'loading' || draft === null) {
        return h('div', { className: S.card },
          h('h3', { className: S.h }, T.secGeneral),
          h(Skeleton, { lines: 5 }),
        )
      }

      const last = state?.lastRun
      const applied = appliedCount(last)

      return h('div', { className: S.wrap },
        h('div', { className: S.head },
          h('h3', { className: S.title }, T.title),
          h('p', { className: S.sub }, T.subtitle),
        ),
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.secGeneral),
          h(SelectRow, {
            label: T.language,
            hint: T.languageHint,
            value: draft.lang ?? 'auto',
            // 先切文案再落盘：切换要立刻看得见，不能等保存往返。
            // 顺序很重要：applyLang 换完 LANG，后面的取数才会带新语言。
            onChange: (v) => {
              // 先切文案（applyLang 会立刻换 T 并重渲染），落盘交给自动保存队列。
              patch('lang', v)
              applyLang(v)
            },
            options: [
              { value: 'auto', label: T.langAuto },
              { value: 'zh', label: T.langZh },
              { value: 'en', label: T.langEn },
            ],
          }),
          h(SwitchRow, { label: T.enabled, hint: T.enabledHint, value: draft.enabled, onChange: (v) => patch('enabled', v) }),
          h(SwitchRow, { label: T.autoApply, hint: T.autoApplyHint, value: draft.autoApply, onChange: (v) => patch('autoApply', v), disabled: !draft.enabled }),
          h(SwitchRow, { label: T.hotReload, hint: T.hotReloadHint, value: draft.hotReload, onChange: (v) => patch('hotReload', v), disabled: !draft.enabled }),
          h(SwitchRow, { label: T.checkOnStart, value: draft.checkOnStart, onChange: (v) => patch('checkOnStart', v), disabled: !draft.enabled }),
          h(SwitchRow, { label: T.idleOnly, hint: T.idleOnlyHint, value: draft.idleOnly, onChange: (v) => patch('idleOnly', v), disabled: !draft.enabled }),
          h(SwitchRow, { label: T.notify, hint: T.notifyHint, value: draft.notify, onChange: (v) => patch('notify', v) }),
        ),
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.secSchedule),
          h(SelectRow, {
            label: T.schedule,
            hint: T.scheduleHint,
            value: draft.scheduleMode,
            disabled: !draft.enabled,
            onChange: (v) => patch('scheduleMode', v),
            options: [
              { value: 'minutes', label: T.modeMinutes },
              { value: 'hours', label: T.modeHours },
              { value: 'days', label: T.modeDays },
              { value: 'daily', label: T.modeDaily },
            ],
          }),
          // 只渲染当前模式对应的那个参数：四种都摆出来会让面板变成一排用不上的数字。
          draft.scheduleMode === 'minutes'
            ? h(NumberRow, { label: T.interval, hint: T.intervalHint, value: draft.intervalMinutes, min: 10, max: 10080, onChange: (v) => patch('intervalMinutes', v), disabled: !draft.enabled })
            : null,
          draft.scheduleMode === 'hours'
            ? h(NumberRow, { label: T.everyHours, hint: T.everyHoursHint, value: draft.everyHours, min: 1, max: 168, onChange: (v) => patch('everyHours', v), disabled: !draft.enabled })
            : null,
          draft.scheduleMode === 'days'
            ? h(NumberRow, { label: T.everyDays, hint: T.everyDaysHint, value: draft.everyDays, min: 1, max: 30, onChange: (v) => patch('everyDays', v), disabled: !draft.enabled })
            : null,
          draft.scheduleMode === 'daily'
            ? h(ClockRow, { label: T.dailyAt, hint: T.dailyAtHint, value: draft.dailyAt, onChange: (v) => patch('dailyAt', v), disabled: !draft.enabled })
            : null,
          h(NumberRow, { label: T.firstDelay, hint: T.firstDelayHint, value: draft.firstDelayMinutes, min: 0, max: 1440, onChange: (v) => patch('firstDelayMinutes', v), disabled: !draft.enabled }),
          h(NumberRow, { label: T.suppress, hint: T.suppressHint, value: draft.suppressHours, min: 0, max: 720, onChange: (v) => patch('suppressHours', v), disabled: !draft.enabled }),
          h(NumberRow, { label: T.maxPerCycle, hint: T.maxPerCycleHint, value: draft.maxPerCycle, min: 0, max: 50, onChange: (v) => patch('maxPerCycle', v), disabled: !draft.enabled }),
          h(NumberRow, { label: T.sessionIdle, hint: T.sessionIdleHint, value: draft.sessionIdleMinutes, min: 0, max: 120, onChange: (v) => patch('sessionIdleMinutes', v), disabled: !draft.enabled || !draft.idleOnly }),
          gateLine(state),
          h('div', { className: S.labelBox },
            h('span', { className: S.label }, T.pkgsExclude),
            h('span', { className: S.hint }, T.pkgsExcludeHint),
          ),
          h(PackagePicker, {
            packages: state?.packages,
            selected: draft.exclude,
            onChange: (list) => patch('exclude', list),
          }),
        ),
        // 策略：预发布 / 跨大版本，决定「什么算可以装」。
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.policy),
          h(SwitchRow, { label: T.allowMajor, hint: T.allowMajorHint, value: draft.allowMajor, onChange: (v) => patch('allowMajor', v) }),
          h(SwitchRow, { label: T.allowPrerelease, hint: T.allowPrereleaseHint, value: draft.allowPrerelease, onChange: (v) => patch('allowPrerelease', v) }),
          h(SwitchRow, { label: T.prereleaseNextTag, hint: T.prereleaseNextTagHint, value: draft.prereleaseNextTag !== false, onChange: (v) => patch('prereleaseNextTag', v), disabled: !draft.allowPrerelease }),
          h(SwitchRow, { label: T.prereleaseAll, hint: T.prereleaseAllHint, value: draft.prereleaseAll === true, onChange: (v) => patch('prereleaseAll', v), disabled: !draft.allowPrerelease }),
        ),
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.githubReleaseCheck),
          h(SwitchRow, { label: T.githubReleaseCheck, hint: T.githubReleaseCheckHint, value: draft.githubReleaseCheck !== false, onChange: (v) => patch('githubReleaseCheck', v) }),
          h('div', { className: S.labelBox },
            h('span', { className: S.label }, T.githubSources),
            h('span', { className: S.hint }, T.githubSourcesHint),
          ),
          h(GithubSourcesField, {
            value: draft.githubSources,
            onChange: (map) => patch('githubSources', map),
          }),
        ),
        // 安装源 + 兼容性预检（0.8.0 借自 dsh-plugin-upgrader，见 docs/BORROWED-FROM-UPGRADER.md）。
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.registry),
          h(SelectRow, {
            label: T.registry,
            hint: T.registryHint,
            value: draft.registryMode ?? 'pnpm',
            onChange: (v) => patch('registryMode', v),
            options: [
              { value: 'pnpm', label: T.regPnpm },
              { value: 'npmjs', label: T.regNpmjs },
              { value: 'mirror', label: T.regMirror },
              { value: 'custom', label: T.regCustom },
            ],
          }),
          (draft.registryMode ?? 'pnpm') === 'custom'
            ? h('div', { className: S.row },
                h('div', { className: S.labelBox },
                  h('span', { className: S.label }, T.regUrl),
                  h('span', { className: S.hint }, T.regUrlHint),
                ),
                h('input', {
                  type: 'url',
                  value: draft.registryUrl ?? '',
                  placeholder: 'https://registry.example.com',
                  onChange: (event) => patch('registryUrl', event.target.value),
                  className: S.url,
                }),
              )
            : null,
          h(SwitchRow, { label: T.compatCheck, hint: T.compatCheckHint, value: draft.compatCheck !== false, onChange: (v) => patch('compatCheck', v) }),
          h(SwitchRow, { label: T.fastFetch, hint: T.fastFetchHint, value: draft.fastFetch === true, onChange: (v) => patch('fastFetch', v) }),
          // 备份目录：留空就是默认的 ~/.dsh。改这里会同时移动按包备份、
          // 版本快照与 manifest 快照三类落盘（日志仍在 ~/.dsh/aupdate.log）。
          h('div', { className: S.row },
            h('div', { className: S.labelBox },
              h('span', { className: S.label }, T.backupRootLabel),
              h('span', { className: S.hint }, T.backupRootHint),
            ),
            h('input', {
              type: 'text',
              value: draft.backupRoot ?? '',
              placeholder: state?.paths?.backups ?? '',
              onChange: (event) => patch('backupRoot', event.target.value),
              className: S.url,
            }),
          ),
          // 导出目录：留空就是 <备份目录>/aupdate-exports。想直接存到某个文件夹就填它。
          h('div', { className: S.row },
            h('div', { className: S.labelBox },
              h('span', { className: S.label }, T.exportsDirLabel),
              h('span', { className: S.hint }, T.exportsDirHint),
            ),
            h('input', {
              type: 'text',
              value: draft.exportsDir ?? '',
              placeholder: state?.paths?.exports ?? '',
              onChange: (event) => patch('exportsDir', event.target.value),
              className: S.url,
            }),
          ),
          // 这两项是只读的现场信息：出问题时第一句话就是「你的 DSH 是哪个版本、走的哪个源」。
          h('div', { className: S.meta },
            h('span', null, T.dshVersion + ': ' + (state?.dshVersion ?? '—')),
            h('span', null, T.registry + ': ' + (state?.registry === '' || !state?.registry ? T.regPnpm : state.registry)),
          ),
        ),
        h('div', { className: S.card },
          h('h3', { className: S.h }, T.keepTitle),
          h('p', { className: S.note }, T.keepHint),
          h(SelectRow, {
            label: T.keepHistory,
            value: String(draft.historyRetentionDays ?? 3),
            onChange: (v) => patch('historyRetentionDays', Number(v)),
            options: [
              { value: '1', label: '1 ' + T.keepDay },
              { value: '3', label: '3 ' + T.keepDay },
              { value: '7', label: '7 ' + T.keepDay },
              { value: '30', label: '30 ' + T.keepDay },
              { value: '90', label: '90 ' + T.keepDay },
              { value: '0', label: T.keepForever },
            ],
          }),
          h(SelectRow, {
            label: T.keepLog,
            value: String(draft.logRetentionDays ?? 3),
            onChange: (v) => patch('logRetentionDays', Number(v)),
            options: [
              { value: '1', label: '1 ' + T.keepDay },
              { value: '3', label: '3 ' + T.keepDay },
              { value: '7', label: '7 ' + T.keepDay },
              { value: '30', label: '30 ' + T.keepDay },
              { value: '90', label: '90 ' + T.keepDay },
              { value: '0', label: T.keepForever },
            ],
          }),
          h(SelectRow, {
            label: T.keepBackup,
            value: String(draft.backupRetentionDays ?? 7),
            onChange: (v) => patch('backupRetentionDays', Number(v)),
            options: [
              { value: '1', label: '1 ' + T.keepDay },
              { value: '3', label: '3 ' + T.keepDay },
              { value: '7', label: '7 ' + T.keepDay },
              { value: '30', label: '30 ' + T.keepDay },
              { value: '90', label: '90 ' + T.keepDay },
              { value: '0', label: T.keepForever },
            ],
          }),
          h('div', { className: S.actions },
            h('button', { type: 'button', className: S.btn, disabled: cleaning, onClick: () => void doCleanup() }, cleaning ? T.cleaning : T.cleanNow),
            cleanHint ? h('span', { className: S.status }, cleanHint) : null,
          ),
        ),
        // 没有保存按钮：改动自己在 350ms 后落盘，这里只报它落没落成。
        saveHint ? h('span', { className: S.status }, saveHint) : null,
        h('span', { className: S.hint }, T.scope),

      )
    }

    /**
     * 日志卡片。
     *
     * 单独成一个组件，而不是塞进 AutoUpdateCard：日志要能在「自动刷新」开着时
     * 每 5 秒重渲染自己，不该把整张设置卡片连同输入框一起重渲染——那样光标会跳。
     */
    function LogCard() {
      useLang()
      const [lines, setLines] = useState(200)
      const [data, setData] = useState(null)
      const [phase, setPhase] = useState('loading') // loading | ready | missing
      const [auto, setAuto] = useState(false)
      const [tick, setTick] = useState(0)

      const refresh = useCallback(async () => {
        try {
          // LANG 进依赖：切换显示语言时这一栏要重新取，否则日志正文还是旧语言。
          const next = await getLogs(lines, LANG)
          setData(next)
          setPhase(next?.exists === false ? 'missing' : 'ready')
        } catch {
          setPhase('missing')
        }
      }, [lines, LANG])

      // lines 或语言变了要立刻重取；tick 是自动刷新用来触发同一段逻辑的。
      useEffect(() => { void refresh() }, [refresh, tick])

      useEffect(() => {
        if (!auto) return undefined
        // 窗口在后台时不轮询；回到前台立刻补一次，数据不会停在旧值。
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          setTick((n) => n + 1)
        }, 5000)
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') setTick((n) => n + 1)
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [auto])

      // 后端按追加顺序给（老的在前面），这里渲染时倒过来：最近发生的事在最上面，
      // 打开这一栏先看到的应该是刚才装了什么，而不是要滚到底才看见。
      const rows = (data?.rows ?? []).slice().reverse()
      const total = data?.total ?? 0

      return h('div', { className: S.card },
        h('div', { className: S.row },
          h('div', { className: S.labelBox },
            h('h3', { className: S.h }, T.logs),
            h('span', { className: S.hint }, T.logsHint + ' · ' + T.logsNewest),
          ),
          h('div', { className: S.actions },
            h('select', {
              value: String(lines),
              onChange: (event) => setLines(Number(event.target.value)),
              className: S.select,
            }, [100, 200, 500, 1000].map((n) => h('option', { key: n, value: String(n) }, n + ' ' + T.logsLines))),
            h('button', { type: 'button', className: S.btn, onClick: () => setTick((n) => n + 1) }, T.logsRefresh),
          ),
        ),
        h(SwitchRow, { label: T.logsAuto, hint: T.logsAutoHint, value: auto, onChange: setAuto }),
        phase === 'loading' && data === null
          ? h(Skeleton, { lines: 4 })
          : phase === 'missing' || (data !== null && data.exists === false)
            ? h('span', { className: S.status }, T.logsMissing)
            : rows.length === 0
              ? h('span', { className: S.status }, T.logsEmpty)
              : h('pre', { className: S.logBox, title: data?.path || '' },
                  rows.map((row, index) => h('div', { key: index },
                    row.at ? h('span', { className: S.logTime }, formatLogWhen(row.at) + '  ') : null,
                    h('span', { className: S.logText }, row.text),
                  )),
                ),
        data !== null && data.exists !== false
          ? h('div', { className: S.meta },
              h('span', { title: data.path || '' }, T.logsTotal.replace('{n}', String(total))),
              data.rotated === true ? h('span', null, T.logsRotated) : null,
            )
          : null,
      )
    }

    /**
     * 插件页里这一行有两个视图：收起时是 summary（一行摘要），展开后是整页。
     * summary 只报最关键的一件事——上次检查的结果，别把整页塞进一行。
     */
    function AutoUpdateSummary() {
      useLang()
      const [state, setState] = useState(null)
      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const next = await getState(LANG)
            if (alive) setState(next)
          } catch {}
        })()
        return () => { alive = false }
      }, [LANG])
      const last = state?.lastRun
      const text = state === null
        ? '…'
        : state.settings?.enabled === false
          ? (T.enabled + '：' + T.off)
          : last === null || last === undefined
            ? T.never
            : appliedCount(last) > 0
              ? appliedCount(last) + ' ' + T.updatedUnit
              : (last.updates?.length ?? 0) > 0
                ? (last.updates?.length ?? 0) + ' ' + T.updates
                : T.upToDate
        return h('span', { className: S.status }, text)
    }

    /* ── 更新提醒 ────────────────────────────────────────────────────────
     *
     * 定时更新最容易出的事，是它在后台悄悄装完，用户根本不知道装了什么。
     * 这里轮询 /state，发现 lastRun 里有可更新项就在右下角浮一条提醒。
     *
     * 用原生 DOM 而不是再注册一个槽位：提醒要能在任何页面出现（会话、插件页、
     * 设置页），而槽位只在宿主页挂载时才渲染。浮层还得幂等——同一批更新重复弹
     * 三次比不弹更烦，所以把「已提醒过的批次」签名记进 localStorage。
     */
    const NOTIFIED_KEY = 'dsh-aupdate:notified'

    function notifiedMark() {
      try { return window.localStorage.getItem(NOTIFIED_KEY) || '' } catch { return '' }
    }

    function markNotified(sig) {
      try { window.localStorage.setItem(NOTIFIED_KEY, sig) } catch {}
    }

    let toastOpen = false

    /**
     * 把一条「可更新」记录归一成 { name, versions }。
     *
     * 后端 0.6.8 起存 { name, from, to }；更早的版本存的是成品句子
     * 「名字 1.0 -> 1.1」。两种都要能显示——旧数据不该因为升级就变成
     * undefined。之前正是只按对象读，句子条目全是 undefined ? → ?。
     */
    /** 判断目标版本是否带预发布后缀（alpha/beta/rc 等），忽略 +build 元数据。 */
    function isPrereleaseVersion(version) {
      const raw = String(version ?? '').trim().replace(/^[v=]/iu, '').split('+')[0]
      return /^\d+\.\d+\.\d+-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/u.test(raw)
    }

    /** 预发布徽标：琥珀色胶囊，悬停说明含义；若来自 next 标签一并点出。 */
    function preBadge(version, tag) {
      if (!isPrereleaseVersion(version)) return null
      const title = tag === 'next' ? T.upPreTitleNext : T.upPreTitle
      return h('span', { className: 'dsh-au-badge warn dsh-au-pretag', title }, T.upPreBadge)
    }

    function describeUpdate(item) {
      if (typeof item === 'string') {
        const text = item.trim()
        if (text === '') return null
        const match = /^(.*) (\S+) -> (\S+)$/u.exec(text)
        if (match === null) return { name: text, versions: '', to: '' }
        return { name: match[1], versions: match[2] + ' → ' + match[3], to: match[3] }
      }
      if (item === null || typeof item !== 'object') return null
      const name = typeof item.name === 'string' ? item.name : ''
      if (name === '') return null
      const from = typeof item.from === 'string' && item.from !== '' ? item.from : '?'
      const to = typeof item.to === 'string' && item.to !== '' ? item.to : '?'
      return { name, versions: from + ' → ' + to, to }
    }

    /**
     * 这一轮「真的换掉了几个版本」。
     *
     * lastRun.updates 是「发现了哪些新版本」，安装被关掉、被让开、装失败时它照样有值。
     * 界面上说「已更新 N 个」就必须是装成了的，否则把「查到 4 个」写成「更新了 4 个」
     * 是在撒谎。installed 里失败的条目带 ' !failed'，要减掉。
     */
    function appliedCount(last) {
      if (last === null || last === undefined) return 0
      const rows = Array.isArray(last.installed) ? last.installed : []
      return rows.filter((row) => typeof row === 'string' && !row.endsWith('!failed')).length
    }

    function updateSignature(updates) {
      return (Array.isArray(updates) ? updates : [])
        .map((item) => describeUpdate(item))
        .filter((row) => row !== null)
        .map((row) => row.name + '@' + row.versions)
        .sort()
        .join('|')
    }

    /* ── 右下角通知卡 ─────────────────────────────────────────────────────
     *
     * 一张卡两种用途：更新提醒，和「设置页搬家」这类一次性告知。结构照
     * dsh-cost-meter 的峰/谷提醒：圆点徽标 → 标题行（带 ×）→ 一句正文 →
     * 可选清单 → 主按钮。
     *
     * 同一时刻只挂一张：两张叠在右下角会互相挡住，而这两种通知都不紧急。
     */
    function showNotice(options) {
      const doc = typeof document === 'undefined' ? null : document
      if (doc === null || doc.body === null) return false
      if (toastOpen) return false
      toastOpen = true
      // 提醒可能在任何页面弹出来，样式表没装就先补上（幂等）。
      installStyles()
      const box = doc.createElement('div')
      box.setAttribute('data-dsh-aupdate', 'toast')
      box.className = 'dsh-au-toast'
      box.setAttribute('role', 'status')
      box.setAttribute('aria-live', 'polite')

      if (options.badge) {
        const badge = doc.createElement('div')
        badge.className = 'dsh-au-toast-badge'
        badge.textContent = options.badge
        box.appendChild(badge)
      }

      const head = doc.createElement('div')
      head.className = 'dsh-au-toast-head'
      const title = doc.createElement('div')
      title.className = 'dsh-au-toast-title'
      title.textContent = options.title
      const xBtn = doc.createElement('button')
      xBtn.type = 'button'
      xBtn.className = 'dsh-au-toast-x'
      xBtn.textContent = '×'
      xBtn.setAttribute('aria-label', options.dismissLabel)
      head.appendChild(title)
      head.appendChild(xBtn)
      box.appendChild(head)

      if (options.body) {
        const body = doc.createElement('div')
        body.className = 'dsh-au-toast-body'
        body.textContent = options.body
        box.appendChild(body)
      }

      const rows = Array.isArray(options.rows) ? options.rows : []
      if (rows.length > 0) {
        const list = doc.createElement('div')
        list.className = 'dsh-au-toast-list'
        for (const row of rows) {
          const line = doc.createElement('div')
          line.className = 'dsh-au-toast-item'
          const nameEl = doc.createElement('span')
          nameEl.className = 'dsh-au-toast-name'
          nameEl.textContent = row.name
          line.appendChild(nameEl)
          if (row.versions !== '') {
            const verEl = doc.createElement('span')
            verEl.className = 'dsh-au-toast-ver'
            verEl.textContent = row.versions
            line.appendChild(verEl)
          }
          if (isPrereleaseVersion(row.to)) {
            const tagEl = doc.createElement('span')
            tagEl.className = 'dsh-au-badge warn dsh-au-pretag'
            tagEl.style.marginLeft = '6px'
            tagEl.textContent = T.upPreBadge
            tagEl.title = T.upPreTitle
            line.appendChild(tagEl)
          }
          list.appendChild(line)
        }
        box.appendChild(list)
      }
      if (options.more) {
        const more = doc.createElement('div')
        more.className = 'dsh-au-toast-more'
        more.textContent = options.more
        box.appendChild(more)
      }

      const foot = doc.createElement('div')
      foot.className = 'dsh-au-toast-foot'
      const close = doc.createElement('button')
      close.type = 'button'
      close.className = 'dsh-au-btn dsh-au-primary'
      close.textContent = options.dismissLabel
      foot.appendChild(close)
      box.appendChild(foot)

      let closed = false
      let timer = null
      const dismiss = () => {
        if (closed) return
        closed = true
        toastOpen = false
        if (timer !== null) { clearTimeout(timer); timer = null }
        try { doc.removeEventListener('keydown', onKey, true) } catch {}
        // 退场也给一小段淡出：直接 remove() 会「啪」地消失，和入场不对称。
        try {
          box.classList.add('leaving')
          setTimeout(() => { try { box.remove() } catch {} }, 190)
        } catch { try { box.remove() } catch {} }
      }
      // Esc 也能关：浮层挡住右下角时，键盘用户不该只能等它自己消失。
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          dismiss()
        }
      }
      close.addEventListener('click', dismiss)
      xBtn.addEventListener('click', dismiss)
      try { doc.addEventListener('keydown', onKey, true) } catch {}
      // 底部倒计时线：和自动关闭用同一个时长，看得见还剩多久。
      const life = doc.createElement('div')
      life.className = 'dsh-au-toast-progress'
      life.style.animationDuration = (options.ms ?? 15000) + 'ms'
      box.appendChild(life)
      doc.body.appendChild(box)
      // 不点也不会一直挂着：默认 15 秒，搬家的提示留长一点。
      timer = setTimeout(dismiss, options.ms ?? 15000)
      return true
    }

    /** 更新提醒：把这一轮发现的版本做成一张通知卡。 */
    function showUpdateToast(updates, applied) {
      const rows = (Array.isArray(updates) ? updates : []).map((item) => describeUpdate(item)).filter((row) => row !== null)
      if (rows.length === 0) return false
      return showNotice({
        badge: applied > 0 ? T.toastBadge : T.toastBadgeFound,
        // 真的装完了才说「已更新」；只查到、没动手时说「可更新」。
        title: (applied > 0 ? T.toastTitle : T.toastTitleFound).replace('{n}', String(rows.length)),
        body: applied > 0 ? T.toastBody : T.toastBodyFound,
        rows: rows.slice(0, 12),
        more: rows.length > 12 ? T.toastMore.replace('{n}', String(rows.length - 12)) : '',
        dismissLabel: T.toastDismiss,
        ms: 15000,
      })
    }

    /* 0.8.3 起「设置 → 插件更新」不再单独占一页：入口搬到插件页那张卡、插件配置页
     * 和版本管理页的「设置」。这里提示一次就够，记在 localStorage 里，不然每开一次
     * 页面都会弹。 */
    const MOVED_KEY = 'dsh-aupdate:settings-moved'

    function movedNoticePending() {
      try { return window.localStorage.getItem(MOVED_KEY) !== '1' } catch { return false }
    }

    function markMovedNotice() {
      try { window.localStorage.setItem(MOVED_KEY, '1') } catch {}
    }

    function showMovedNotice() {
      return showNotice({
        badge: T.movedBadge,
        title: T.movedTitle,
        body: T.movedBody,
        rows: [],
        dismissLabel: T.toastDismiss,
        ms: 22000,
      })
    }

    function startUpdateNotifier() {
      let stopped = false
      let timer = null
      let running = false
      const schedule = (ms) => {
        if (stopped) return
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(() => { timer = null; void tick() }, ms)
      }
      const tick = async () => {
        if (stopped || running) return
        // 窗口在后台时提醒也看不见：不拉 /state，等回到前台由 visibilitychange 立即补一次，
        // 免得每分钟白读一次状态（还会连带触发 30 秒缓存过期的扫描）。
        if (typeof document !== 'undefined' && document.hidden) { schedule(30000); return }
        running = true
        try {
          const state = await getState(LANG)
          if (state?.settings?.notify !== false) {
            // 搬家提示排在前面：它只说一次，而更新提醒下一轮还会再来。
            if (movedNoticePending() && !toastOpen) {
              markMovedNotice()
              showMovedNotice()
            } else {
              const updates = Array.isArray(state?.lastRun?.updates) ? state.lastRun.updates : []
              if (updates.length > 0) {
                // 签名算的是「包名+版本变化」，旧格式也能算出来，不会重复弹。
                const sig = updateSignature(updates)
                // 已经挂着一张卡时不标记：留到下一轮再弹，别把提醒吞掉。
                if (sig !== notifiedMark() && !toastOpen) {
                  markNotified(sig)
                  showUpdateToast(updates, appliedCount(state?.lastRun))
                }
              }
            }
          }
        } catch {
          // 读不到就等下一轮，提醒失败不该写日志也不该报错。
        } finally {
          running = false
        }
        schedule(60000)
      }
      const onVisible = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible' && !stopped && !running) {
          if (timer !== null) { clearTimeout(timer); timer = null }
          void tick()
        }
      }
      try { document.addEventListener('visibilitychange', onVisible) } catch {}
      void tick()
      return () => {
        stopped = true
        if (timer !== null) clearTimeout(timer)
        try { document.removeEventListener('visibilitychange', onVisible) } catch {}
      }
    }

    /**
     * 「版本管理」标签页。
     *
     * 复刻 dsh-plugin-upgrader 那个「版本」页的主干：一眼看清哪些能升、哪些有问题，
     * 一键升级 / 勾选升级，展开看全部已发布版本并切过去，装源开关与测源，复制诊断；
     * 再把 aupdate 自己的设置嵌进来，免得在两处之间来回跳。
     *
     * 和设置页的分工没变：设置页管「什么时候自动升」，这一页管「现在就要某一版」。
     */
    /**
     * 「现状」：上一次检查的结论 + 这一轮的数字。
     *
     * 刻意没有标题、也没有「立刻检查」按钮——工具条上已经有「检查并安装」，
     * 同一页里再放一个重复的按钮只会让人犹豫该点哪个。时间改成第一格统计，
     * 状态徽标跟在原因后面，四格数字就是全部要点。
     */
    function LastRunCard(props) {
      useLang()
      const last = props.state?.lastRun
      const applied = appliedCount(last)
      const updates = (Array.isArray(last?.updates) ? last.updates : [])
        .map((item) => describeUpdate(item))
        .filter((row) => row !== null)
      const attention = Array.isArray(props.attention) ? props.attention : []
      const progress = props.state?.progress
      const [cancelling, setCancelling] = useState(false)
      const [nowTick, setNowTick] = useState(0)
      const running = props.state?.running === true || props.state?.cancelRequested === true
      useEffect(() => {
        if (!progress) return undefined
        const timer = setInterval(() => setNowTick((n) => n + 1), 1000)
        return () => clearInterval(timer)
      }, [progress !== null])
      const doCancel = async () => {
        if (cancelling) return
        setCancelling(true)
        try { await cancelRun() } catch {}
        setTimeout(() => setCancelling(false), 6000)
      }
      const elapsedSec = progress && progress.startedAt
        ? Math.max(0, Math.round((Date.now() - progress.startedAt) / 1000))
        : null
      const runningText = (() => {
        if (!progress) return ''
        if (progress.phase === 'installing' && progress.total > 0) {
          return T.progressInstall
            .replace('{n}', String(progress.index))
            .replace('{m}', String(progress.total))
            .replace('{name}', String(progress.name || ''))
        }
        if (progress.phase === 'applying') return T.progressApply
        return T.running
      })()
      // 正在安装时按 index/total 算确定进度；正在生效（applying）阶段没有数字，用滑条来回扫。
      const progressPercent = progress && progress.phase === 'installing' && progress.total > 0
        ? Math.max(0, Math.min(100, Math.round((progress.index / progress.total) * 100)))
        : null
      const stat = (key, label, value, hint) => h('div', { className: S.stat, key },
        h('span', { className: S.statK }, label),
        h('span', { className: S.statV }, value),
        hint ? h('span', { className: S.hint }, hint) : null,
      )
      const status = statusLabel(last?.status)
      return h('div', { className: S.card },
        h('div', { className: S.cards },
          stat('at', T.lastChecked, formatWhen(last?.at) || '—',
            last === null || last === undefined ? T.never : relativeWhen(last?.at) || ''),
          stat('up', T.versionsUpgradable, String(updates.length),
            updates.length > 0 ? updates[0].name + (updates.length > 1 ? ' …' : '') : T.upToDate),
          stat('done', T.lastUpdated, String(applied), T.updatedHint),
          stat('bad', T.versionsAttention, String(attention.length), attention.length > 0 ? attention[0].name : ''),
        ),
        progress ? h('div', { className: 'dsh-au-progressbox' },
          h('div', {
            className: 'dsh-au-progress' + (progressPercent === null ? ' indeterminate' : ''),
            role: 'progressbar',
            'aria-label': runningText,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            ...(progressPercent !== null ? { 'aria-valuenow': progressPercent } : {}),
          },
            h('span', {
              className: 'dsh-au-progressfill',
              style: progressPercent !== null ? { width: progressPercent + '%' } : undefined,
            }),
          ),
          h('div', { className: 'dsh-au-progressmeta' },
            h('span', { className: 'dsh-au-badge run' }, runningText),
            elapsedSec !== null ? h('span', { className: S.hint }, T.progressElapsed.replace('{s}', String(elapsedSec))) : null,
            props.state?.running === true && props.state?.cancellable !== false
              ? h('button', {
                  type: 'button',
                  className: 'dsh-au-btn dsh-au-danger dsh-au-progresscancel',
                  disabled: cancelling || props.state?.cancelRequested === true,
                  onClick: () => void doCancel(),
                }, cancelling || props.state?.cancelRequested === true ? T.progressCancelling : T.progressCancel)
              : null,
          ),
          progress.line ? h('div', { className: 'dsh-au-progressline', title: progress.line, 'aria-live': 'polite' },
            h('span', { className: 'dsh-au-progresslinelabel' }, T.progressLineLabel),
            h('span', { className: 'dsh-au-progresslinetext' }, progress.line),
          ) : null,
        ) : null,

        last?.reloadInactive || (last?.reload === 'restart' && last?.status === 'partial')
          ? h('div', { className: 'dsh-au-callout warn', role: 'status' },
              h('strong', null, T.needRestart),
              h('span', null, T.needRestartHint + (last?.reloadInactive?.names ? '（' + last.reloadInactive.names + '）' : '')),
            )
          : null,
        (last?.reason || status !== '')
          ? h('div', { className: S.row },
              last?.reason ? h('p', { className: S.note }, last.reason) : h('span', null),
              status !== '' ? h('span', { className: badgeClass(last?.status) }, status) : null,
            )
          : null,
        // 「包被卸掉了」比普通失败严重：单独一句红字，说明是自动恢复了还是需要手动重装。
        (() => {
          const rows = Array.isArray(last?.blocked) ? last.blocked : []
          const vanished = rows.filter((row) => row.from === 'restored' || row.from === 'broken')
          if (vanished.length === 0) return null
          const broken = vanished.some((row) => row.from === 'broken')
          return h('p', { className: S.err },
            (broken ? T.vanishedBroken : T.vanishedNote) + ' · ' +
            vanished.map((row) => row.name + '@' + (row.target ?? '?')).join('，'),
          )
        })(),
        // 被 maxPerCycle 压到下一轮的那些：不说出来的话，用户会以为「可升级」
        // 的数字凭空少了几个，只能去翻日志。
        (Array.isArray(last?.deferred) && last.deferred.length > 0)
          ? h('p', { className: S.hint }, T.versionsDeferred.replace('{n}', String(last.deferred.length)))
          : null,
        updates.length > 0
          ? h('div', { className: S.scrollList },
              updates.map((row, index) => h('div', { key: row.name + ':' + index, className: 'dsh-au-line' },
                h('span', { className: S.pkgName, title: row.name }, row.name),
                row.versions === '' ? null : h('span', { className: S.pkgVer }, row.versions),
                preBadge(row.to),
              )),
            )
          : null,
      )
    }

    /**
     * 「更新记录」：单行一条——包名 + 旧→新、时间靠右、回滚在最右。
     *
     * 原来是两行一条（名字/版本、时间），四条就吃掉半屏。回滚仍要确认一次：
     * 第一次点只改文案，第二次才真的动手。
     */
    function HistoryCard(props) {
      useLang()
      const [rolling, setRolling] = useState('')
      const [confirming, setConfirming] = useState('')
      const [hint, setHint] = useState('')
      const rows = Array.isArray(props.state?.history) ? props.state.history : []

      const doRollback = async (name) => {
        if (rolling !== '' || props.busy === true) return
        if (confirming !== name) {
          setConfirming(name)
          setHint('')
          return
        }
        setConfirming('')
        setRolling(name)
        setHint(T.rollingBack)
        try {
          const response = await fetch(endpoint('rollback') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ name }),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok ? T.rollbackDone + ' · ' + name : T.rollbackFailed + ' · ' + (payload?.reason ?? ''))
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.rollbackFailed)
        } finally {
          setRolling('')
        }
      }

      return h('div', { className: S.card },
        h('h3', { className: S.h }, T.history),
        rows.length === 0
          ? h('span', { className: S.status }, T.historyEmpty)
          : h('div', { className: 'dsh-au-rec' },
              rows.map((row, index) => h('div', {
                key: row.name + '@' + row.at + ':' + index,
                className: S.row,
              },
                h('div', { className: S.pkgName, style: { flex: '1 1 auto' } },
                  h('span', null, row.name),
                  h('span', { className: S.num, style: { marginLeft: '6px' } }, (row.from ?? '?') + ' → ' + (row.to ?? '?')),
                ),
                h('span', { className: S.hint, style: { flex: '0 0 auto' }, title: row.at || '' }, formatWhen(row.at)),
                row.rolledBack === true || typeof row.from !== 'string' || row.from === ''
                  ? h('span', { className: S.hint, style: { minWidth: '54px', textAlign: 'right' } }, T.rolledBack)
                  : h('button', {
                      type: 'button',
                      className: confirming === row.name ? S.btnPrimary : S.btn,
                      disabled: rolling !== '' || props.busy === true,
                      onClick: () => void doRollback(row.name),
                    }, rolling === row.name ? T.rollingBack : confirming === row.name ? T.rollback + '?' : T.rollback),
              )),
            ),
        hint ? h('span', { className: S.status }, hint) : null,
      )
    }

    /**
     * 「按包备份」：每个包留过的版本目录，可以直接搬回去。
     *
     * 和「更新记录」的回滚不同：回滚是再装一次（走 pnpm、走网络），
     * 这里是把备份目录原样覆盖回去，更快也不依赖源。
     * 恢复仍要确认一次：它会替换磁盘上的包，不是只读操作。
     */
    function BackupCard(props) {
      useLang()
      const [restoring, setRestoring] = useState('')
      const [confirming, setConfirming] = useState('')
      const [hint, setHint] = useState('')
      const rows = Array.isArray(props.state?.backups) ? props.state.backups : []

      const doRestore = async (name, version) => {
        const key = name + '@' + version
        if (restoring !== '') return
        if (confirming !== key) { setConfirming(key); setHint(''); return }
        setConfirming('')
        setRestoring(key)
        setHint('')
        try {
          const response = await fetch(endpoint('restore') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ name, version }),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok ? T.backupRestoreDone.replace('{v}', version) : T.backupRestoreFail + ' · ' + (payload?.reason ?? ''))
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.backupRestoreFail)
        } finally {
          setRestoring('')
        }
      }

      // 删除一份按包备份：两次点击确认。只删备份副本，不动正在用的包。
      const [deleting, setDeleting] = useState('')
      const [confirmDelete, setConfirmDelete] = useState('')
      const doDelete = async (name, version) => {
        const key = name + '@' + version
        if (deleting !== '') return
        if (confirmDelete !== key) { setConfirmDelete(key); setHint(''); return }
        setConfirmDelete('')
        setDeleting(key)
        setHint('')
        try {
          const response = await fetch(endpoint('backups/delete') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ name, version }),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok ? T.backupDeleted.replace('{v}', version) : T.backupDeleteFail + (payload?.reason ? ' · ' + payload.reason : ''))
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.backupDeleteFail)
        } finally {
          setDeleting('')
        }
      }

      // 按包分组：同一个包的几份备份排在一起，名字只出现一次。
      const groups = []
      const index = new Map()
      for (const row of rows) {
        if (!index.has(row.name)) { index.set(row.name, { name: row.name, versions: [] }); groups.push(index.get(row.name)) }
        index.get(row.name).versions.push(row.version)
      }

      return h('div', { className: S.card },
        h('h3', { className: S.h }, T.backupTitle),
        h('p', { className: S.hint }, T.backupHint),
        groups.length === 0
          ? h('span', { className: S.status }, T.backupEmpty)
          : h('div', { className: S.rec },
              groups.map((group) => h('div', { key: group.name, className: S.row },
                h('div', { className: S.pkgName, style: { flex: '1 1 auto', minWidth: 0 } },
                  h('span', { title: group.name }, group.name),
                  h('span', { className: S.hint, style: { marginLeft: '6px' } }, T.backupOf.replace('{n}', String(group.versions.length))),
                ),
                h('div', { className: S.vact },
                  group.versions.map((version) => h('div', { key: version, className: 'dsh-au-btngroup' },
                    h('button', {
                      type: 'button',
                      className: confirming === group.name + '@' + version ? S.btnPrimary : S.btn,
                      disabled: restoring !== '' || deleting !== '',
                      onClick: () => void doRestore(group.name, version),
                    }, restoring === group.name + '@' + version ? T.running : (confirming === group.name + '@' + version ? T.backupRestoreConfirm : version)),
                    h('button', {
                      type: 'button',
                      className: confirmDelete === group.name + '@' + version ? S.btnDanger : S.btn,
                      disabled: restoring !== '' || deleting !== '',
                      title: T.backupDeleteHint,
                      onClick: () => void doDelete(group.name, version),
                    }, deleting === group.name + '@' + version ? T.running : (confirmDelete === group.name + '@' + version ? T.backupDeleteConfirm : T.deleteLabel)),
                  )),
                ),
              )),
            ),
        hint ? h('span', { className: S.status }, hint) : null,
      )
    }

    /**
     * 「整包版本快照」：一键记下所有已装插件的版本，一键把那套组合装回去。
     *
     * 和「按包备份」分工不同：那个存目录内容、救单个包；这个存版本清单、
     * 把整套版本组合搬回去。换机器、批量试新版本之前先拍一张。
     */
    function VersionSnapshotCard(props) {
      useLang()
      const [busy, setBusy] = useState('')
      const [confirming, setConfirming] = useState('')
      const [hint, setHint] = useState('')
      const [confirmDelete, setConfirmDelete] = useState('')
      const rows = Array.isArray(props.state?.versionSnapshots) ? props.state.versionSnapshots : []

      // 导出到磁盘：写进 <备份目录>/aupdate-exports/，然后把完整路径显示出来。
      // 网页自身没法指定浏览器的下载文件夹，所以这一步必须由服务端写文件。
      const exportTo = async (id) => {
        if (busy !== '') return
        setBusy('export:' + id)
        setHint('')
        try {
          const response = await fetch(endpoint('snapshots/export-to') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ id }),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok
            ? T.snapshotExported.replace('{p}', String(payload?.path ?? ''))
            : T.snapshotExportFail + (payload?.reason ? ' · ' + payload.reason : ''))
        } catch {
          setHint(T.snapshotExportFail)
        } finally {
          setBusy('')
        }
      }

      // 「下载到浏览器」已移除：它和「保存到指定文件夹」产出同一个文件，只是落点不同；
      // 而浏览器不允许页面选择文件夹，留着只会让人以为能指定目录。同一个动作只留一个入口。

      // 删除快照：两次点击确认。只删快照文件，不动已装插件。
      const remove = async (id) => {
        if (busy !== '') return
        if (confirmDelete !== id) { setConfirmDelete(id); setHint(''); return }
        setConfirmDelete('')
        setBusy('delete:' + id)
        setHint('')
        try {
          const response = await fetch(endpoint('snapshots/delete') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ id }),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok ? T.snapshotDeleted : T.snapshotDeleteFail + (payload?.reason ? ' · ' + payload.reason : ''))
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.snapshotDeleteFail)
        } finally {
          setBusy('')
        }
      }

      const create = async () => {
        if (busy !== '') return
        setBusy('create')
        setHint('')
        try {
          const response = await fetch(endpoint('snapshots') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({}),
          })
          const payload = await response.json().catch(() => null)
          setHint(response.ok
            ? T.snapshotCreated
                .replace('{n}', String(payload?.count ?? 0))
                .replace('{c}', (payload?.configBytes ?? 0) > 0
                  ? T.snapshotConfigYes.replace('{k}', String(Math.max(1, Math.round(payload.configBytes / 1024))))
                  : T.snapshotConfigNo)
                .replace('{d}', String(payload?.data ?? 0))
            : T.snapshotCreateFail + (payload?.reason?.code === 'snapshotEmpty' ? ' · ' + T.snapshotEmpty : ''))
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.snapshotCreateFail)
        } finally {
          setBusy('')
        }
      }

      const restore = async (id) => {
        if (busy !== '') return
        if (confirming !== id) { setConfirming(id); setHint(''); return }
        setConfirming('')
        setBusy(id)
        setHint('')
        try {
          const response = await fetch(endpoint('snapshots/restore') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ id }),
          })
          const payload = await response.json().catch(() => null)
          // 本地插件（link:/file:）不走 npm，宿主会在结果里列出跳过的名字。
          const localNote = Array.isArray(payload?.localSkipped) && payload.localSkipped.length > 0
            ? ' · ' + T.snapshotLocalSkipped.replace('{names}', payload.localSkipped.join('、'))
            : ''
          if (!response.ok) {
            setHint(T.snapshotRestoreFail + (payload?.reason ? ' · ' + payload.reason : ''))
          } else if ((payload?.changed ?? 0) === 0) {
            setHint(T.snapshotRestoreNoop + localNote)
          } else {
            setHint(T.snapshotRestoreDone
              .replace('{ok}', String(payload?.applied ?? 0))
              .replace('{bad}', String(payload?.failed ?? 0))
              .replace('{c}', (payload?.configBytes ?? 0) > 0
                ? T.snapshotConfigYes.replace('{k}', String(Math.max(1, Math.round(payload.configBytes / 1024))))
                : T.snapshotConfigNo)
              .replace('{d}', String(payload?.data ?? 0)) + localNote)
          }
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.snapshotRestoreFail)
        } finally {
          setBusy('')
        }
      }

      // 导入：读本地文件 → 校验形状 → 发给宿主落盘。宿主只存不装，
      // 要不要恢复由用户在列表里再点一次。
      const importFile = async (event) => {
        const file = event?.target?.files?.[0]
        if (file === undefined || busy !== '') return
        setBusy('import')
        setHint('')
        try {
          const text = await file.text()
          let parsed = null
          try {
            parsed = JSON.parse(text)
          } catch {
            setHint(T.snapshotImportFail + ' · ' + T.snapshotImportBad)
            return
          }
          const response = await fetch(endpoint('snapshots/import') + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ snapshot: parsed }),
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok) {
            setHint(T.snapshotImportFail + (payload?.reason?.code ? ' · ' + payload.reason.code : ''))
          } else {
            setHint(T.snapshotImported
              .replace('{n}', String(payload?.count ?? 0))
              .replace('{c}', (payload?.configBytes ?? 0) > 0
                ? T.snapshotConfigYes.replace('{k}', String(Math.max(1, Math.round(payload.configBytes / 1024))))
                : T.snapshotConfigNo)
              .replace('{d}', String(payload?.data ?? 0)))
          }
          if (typeof props.onReload === 'function') await props.onReload()
        } catch {
          setHint(T.snapshotImportFail)
        } finally {
          setBusy('')
          try { event.target.value = '' } catch {}
        }
      }

      return h('div', { className: S.card },
        h('h3', { className: S.h }, T.snapshotTitle),
        h('p', { className: S.hint }, T.snapshotHint),
        // 保存位置直接写出来：以前只在后台落盘、界面不说，用户没法确认存哪了。
        // 两个路径合成一行，少占两行高度；分隔符与其它信息行一致。
        h('p', { className: S.hint },
          T.snapshotPaths
            .replace('{v}', String(props.state?.paths?.versionSnapshots ?? '—'))
            .replace('{e}', String(props.state?.paths?.exports ?? '—'))),
        h('div', { className: S.actions },
          h('button', {
            type: 'button',
            className: S.btnPrimary,
            disabled: busy !== '',
            onClick: () => void create(),
          }, busy === 'create' ? T.running : T.snapshotCreate),
          // 导入按钮套一个隐藏的 file input：原生选择框最稳，不用自己造拖拽区。
          h('label', { className: S.btn, style: { cursor: busy === '' ? 'pointer' : 'default' } },
            busy === 'import' ? T.running : T.snapshotImport,
            h('input', {
              type: 'file',
              accept: '.json,application/json',
              disabled: busy !== '',
              style: { display: 'none' },
              onChange: (event) => void importFile(event),
            }),
          ),
        ),
        rows.length === 0
          ? h('span', { className: S.status }, T.snapshotEmpty)
          : h('div', { className: S.rec },
              rows.map((row) => h('div', { key: row.id, className: S.row },
                h('div', { className: S.pkgName, style: { flex: '1 1 auto', minWidth: 0 } },
                  // at 存的是 UTC；直接截断会显示成 UTC，比本地时间慢 8 小时。
                  // 统一走 formatWhen（本地时区），与其它时间显示一致。
                  h('span', { title: row.id }, formatWhen(row.at)),
                  h('span', { className: S.hint, style: { marginLeft: '6px' } },
                    T.snapshotOf
                      .replace('{n}', String(row.count ?? 0))
                      .replace('{c}', (row.configBytes ?? 0) > 0
                        ? T.snapshotConfigYes.replace('{k}', String(Math.max(1, Math.round(row.configBytes / 1024))))
                        : T.snapshotConfigNo)
                      .replace('{d}', String(row.data ?? 0))),
                  // 0.9.20 拍的老快照只有版本清单，明确标出来，别让人以为配置也在里面。
                  (row.configBytes ?? 0) === 0 && (row.data ?? 0) === 0
                    ? h('span', { className: S.dim, style: { marginLeft: '6px' } }, T.snapshotLegacy)
                    : null,
                ),
                h('div', { className: S.vact },
                  // 「导出」把文件写到备份目录下的 aupdate-exports/（网页自身没法
                  // 指定下载文件夹，所以由服务端落盘）；「下载」仍走浏览器下载。
                  h('button', {
                    type: 'button',
                    className: S.btnPrimary,
                    disabled: busy !== '',
                    title: T.snapshotExportHint,
                    onClick: () => void exportTo(row.id),
                  }, busy === 'export:' + row.id ? T.running : T.snapshotExport),
                  h('button', {
                    type: 'button',
                    className: confirming === row.id ? S.btnPrimary : S.btn,
                    disabled: busy !== '',
                    onClick: () => void restore(row.id),
                  }, busy === row.id ? T.running : (confirming === row.id ? T.snapshotRestoreConfirm : T.snapshotRestore)),
                  h('button', {
                    type: 'button',
                    className: confirmDelete === row.id ? S.btnDanger : S.btn,
                    disabled: busy !== '',
                    title: T.snapshotDeleteHint,
                    onClick: () => void remove(row.id),
                  }, busy === 'delete:' + row.id ? T.running : (confirmDelete === row.id ? T.snapshotDeleteConfirm : T.deleteLabel)),
                ),
              )),
            ),
        hint ? h('span', { className: S.status }, hint) : null,
      )
    }

    /**
     * 「插件体检」与「冲突提示」。
     *
     * 体检只用拿得到的事实：本地 manifest、目录是否在盘上、历史加载失败、engines.dsh。
     * 冲突是启发式推断（同名工具、同补丁、多个更新器），文案里明确说是提示，
     * 不把它写成宿主确认的判定。
     */
    function HealthCard(props) {
      useLang()
      const ignoreConflict = typeof props.onIgnoreConflict === 'function' ? props.onIgnoreConflict : () => {}
      // busy 由 VersionsTab 通过 props 传入：它是那一层的局部状态，
      // 在这里直接引用会 ReferenceError，把整页炸成空白（0.9.3 的教训）。
      // 用布尔值而不是空串占位：0.9.4 写成 busy === '' 判断，而空闲时它恰好是 ''，
      // 结果空闲状态下按钮全被禁用、点不动。这里直接用 boolean，语义不会再搞反。
      const busy = props.busy === true
      const rows = Array.isArray(props.state?.health) ? props.state.health : []
      const conflicts = Array.isArray(props.state?.conflicts) ? props.state.conflicts : []
      // 已忽略的单独统计：它们不再出现在列表里，只在底部留一句提示与「全部恢复」。
      const ignoredConflicts = Array.isArray(props.state?.conflictsIgnored) ? props.state.conflictsIgnored : []
      const manager = props.state?.manager
      const bad = rows.filter((row) => row.health !== 'ok').length
      const label = (health) => health === 'missing' ? T.healthMissing
        : health === 'loadFailed' ? T.healthLoadFailed
        : health === 'incompatible' ? T.healthIncompatible
        : T.healthOk
      const badge = (health) => health === 'ok' ? 'ok' : health === 'incompatible' ? 'warn' : 'err'
      const conflictText = (item) => {
        const head = item.kind === 'multiple-managers' ? T.conflictMultipleManagers
          : item.kind === 'duplicate-patch' ? T.conflictDuplicatePatch
          : item.kind === 'duplicate-tool' ? T.conflictDuplicateTool
          : T.conflictMissingPackage
        const names = Array.isArray(item.names) ? item.names.join('、') : ''
        return head + ' · ' + names + (item.detail ? ' · ' + item.detail : '')
      }

      return h('div', { className: S.card },
        h('h3', { className: S.h }, T.healthTitle),
        h('p', { className: S.hint }, T.healthHint),
        rows.length === 0
          ? h('span', { className: S.status }, T.healthOk)
          : h('div', null,
              h('p', { className: S.note }, T.healthSummary.replace('{n}', String(rows.length)).replace('{bad}', String(bad))),
              h('div', { className: S.pkgList },
                rows.map((row) => h('div', { key: row.name, className: S.pkgRow },
                  h('span', { className: S.pkgName, title: row.name }, row.name),
                  row.need ? h('span', { className: S.dim, title: row.need }, 'DSH ' + row.need) : null,
                  h('span', { className: 'dsh-au-badge ' + badge(row.health) }, label(row.health)),
                  h('span', { className: S.pkgVer }, row.version || '—'),
                )),
              ),
            ),
        h('h3', { className: S.h }, T.conflictsTitle),
        h('p', { className: S.hint }, T.conflictsHint),
        conflicts.length === 0
          ? h('span', { className: S.status }, T.conflictsNone)
          : h('div', { className: S.rec },
              conflicts.map((item, i) => h('div', {
                key: (item.key ?? item.kind) + ':' + i,
                className: S.row,
              },
                h('span', { className: S.hint, style: { flex: '1 1 auto', minWidth: 0 } }, conflictText(item)),
                h('span', { className: 'dsh-au-badge ' + (item.confidence === 'certain' ? 'err' : 'warn') },
                  item.confidence === 'certain' ? T.healthMissing : T.conflictsTitle),
                // 忽略之后这条就不再出现，所以这里只需要「忽略」一个动作。
                h('button', {
                  type: 'button',
                  className: S.btn,
                  disabled: busy || typeof item.key !== 'string',
                  onClick: () => void ignoreConflict(item.key, false),
                }, T.conflictIgnore),
              )),
            ),
        ignoredConflicts.length > 0
          ? h('div', { className: S.row },
              h('span', { className: S.hint, style: { flex: '1 1 auto' } },
                T.conflictIgnoredCount.replace('{n}', String(ignoredConflicts.length))),
              h('button', {
                type: 'button',
                className: S.btn,
                disabled: busy,
                onClick: () => void ignoreConflict(ignoredConflicts.map((item) => item.key), true),
              }, T.conflictRestoreAll),
            )
          : null,
        manager
          ? h('p', { className: S.hint }, T.managerTitle + ' · ' + (manager.available
              ? T.managerAvailable.replace('{n}', String((manager.methods ?? []).length))
              : T.managerUnavailable))
          : null,
      )
    }

    const REPAIR_POLL_MS = 1500
    const REPAIR_WATCH_GRACE_MS = 6000
    // 动态结果类名：仓库静态样式检查需要明确类名选择器；所有颜色都有静态字面兜底。
    const REPAIR_RESULT_CLASS = {
      repaired: 'dsh-au-repair-tone-repaired', restart: 'dsh-au-repair-tone-restart', partial: 'dsh-au-repair-tone-partial',
      failed: 'dsh-au-repair-tone-failed', 'rolled-back': 'dsh-au-repair-tone-rolled-back', noop: 'dsh-au-repair-tone-noop',
    }
    const REPAIR_RESULT_TONE = {
      repaired: 'ok', restart: 'warn', partial: 'warn', failed: 'err',
      'rolled-back': 'run', noop: 'ok',
    }
    const REPAIR_ITEM_TONE = {
      repaired: 'ok', restart: 'warn', 'rolled-back': 'run', failed: 'err', manual: 'warn', skipped: 'warn',
    }

    function repairWhen(value) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        try { return formatWhen(new Date(value).toISOString()) } catch { return '' }
      }
      return formatWhen(value)
    }

    function repairCount(value) {
      const number = Number(value)
      return Number.isFinite(number) ? number : 0
    }

    function repairLastSig(last) {
      if (!last || typeof last !== 'object') return ''
      const items = Array.isArray(last.items) ? last.items : []
      return [
        last.id ?? '', last.at ?? '', last.status ?? '', last.hostVersion ?? '',
        last.rollbackAvailable === true ? '1' : '0',
        Array.isArray(last.repaired) ? last.repaired.join(',') : '',
        Array.isArray(last.unrepaired) ? last.unrepaired.join(',') : '',
        items.map((item) => [item?.name ?? '', item?.outcome ?? '', item?.verified === true ? '1' : '0'].join(':')).join(','),
      ].join('|')
    }

    function repairStatusLabel(status) {
      switch (status) {
        case 'repaired': return T.repairStatusRepaired
        case 'restart': return T.repairStatusRestart
        case 'partial': return T.repairStatusPartial
        case 'failed': return T.repairStatusFailed
        case 'rolled-back': return T.repairStatusRolledBack
        case 'noop': return T.repairStatusNoop
        default: return ''
      }
    }

    function repairOutcomeLabel(outcome) {
      switch (outcome) {
        case 'repaired': return T.repairItemRepaired
        case 'restart': return T.repairItemRestart
        case 'rolled-back': return T.repairItemRolledBack
        case 'failed': return T.repairItemFailed
        case 'manual': return T.repairItemManual
        case 'skipped': return T.repairItemSkipped
        default: return T.repairItemUnknown
      }
    }

    async function getRepair(fresh) {
      const response = await fetch(endpoint('repair') + langQuery() + (fresh === true ? '&fresh=1' : ''), {
        headers: { accept: 'application/json' },
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('repair ' + response.status)
      return response.json()
    }

    async function startRepair() {
      const response = await fetch(endpoint('repair') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({}),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        return { started: false, reason: (payload && (payload.reason || payload.detail)) || ('repair ' + response.status) }
      }
      return payload && typeof payload === 'object' ? payload : { started: false, reason: '' }
    }

    async function rollbackRepair(id) {
      const response = await fetch(endpoint('repair/rollback') + langQuery(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ id }),
      })
      const payload = await response.json().catch(() => null)
      return {
        ok: response.ok && payload?.ok === true,
        reason: (payload && (payload.reason || payload.detail)) || '',
        repair: payload && payload.repair && typeof payload.repair === 'object' ? payload.repair : null,
      }
    }

    /**
     * 一键修复兼容问题。
     *
     * 主数据只认 GET repair（/state 里的 repair 可能只是最近一次状态，未必带最新计划）。
     * 轮询用 setTimeout 串行排下一次，组件卸载或 busy 结束就清理，不会叠出并发请求。
     */
    function RepairCard(props) {
      useLang()
      const state = props && props.state && typeof props.state === 'object' ? props.state : null
      const onReload = props && typeof props.onReload === 'function' ? props.onReload : null
      const onReloadRef = useRef(onReload)
      onReloadRef.current = onReload
      const [repair, setRepair] = useState(null)
      const [loaded, setLoaded] = useState(false)
      const [loading, setLoading] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState(null)
      const [starting, setStarting] = useState(false)
      const [rollingBack, setRollingBack] = useState(false)
      const [confirmRollback, setConfirmRollback] = useState(false)
      const [copiedKey, setCopiedKey] = useState('')
      const [copyFailKey, setCopyFailKey] = useState('')
      const [watching, setWatching] = useState(false)
      const [watchKick, setWatchKick] = useState(0)

      const aliveRef = useRef(true)
      const seqRef = useRef(0)
      const prevActiveRef = useRef(null)
      const prevLastSigRef = useRef('')
      const startedIdRef = useRef('')
      const startedAtRef = useRef(0)
      const startedBaselineRef = useRef('')
      const watchKickRef = useRef(false)

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      const commitRepair = useCallback((next, notify) => {
        if (!next || typeof next !== 'object') return false
        const nextActive = next.busy === true && next.active && typeof next.active === 'object' ? next.active : null
        const lastSig = repairLastSig(next.last)
        // 与上一次提交的 last 签名比较：结果从空变为有值、或任一状态字段变化，都通知主 state 刷新。
        const previousSig = prevLastSigRef.current
        const activeEnded = prevActiveRef.current !== null && nextActive === null
        const lastChanged = lastSig !== previousSig
        prevActiveRef.current = nextActive
        prevLastSigRef.current = lastSig
        setRepair(next)
        setLoaded(true)
        if (notify !== false && (activeEnded || lastChanged)) {
          const reload = onReloadRef.current
          if (reload) {
            try { void reload() } catch {}
          }
        }
        return true
      }, [])

      const loadPlan = useCallback(async (fresh) => {
        const seq = ++seqRef.current
        setLoading(true)
        try {
          const next = await getRepair(fresh === true)
          if (!aliveRef.current || seq !== seqRef.current) return
          if (!next || typeof next !== 'object') throw new Error('invalid repair state')
          setError('')
          commitRepair(next, true)
        } catch {
          if (!aliveRef.current || seq !== seqRef.current) return
          setError(T.repairLoadFailed)
        } finally {
          if (aliveRef.current && seq === seqRef.current) {
            setLoading(false)
            setLoaded(true)
          }
        }
      }, [commitRepair])

      const versionKey = state && state.version !== undefined && state.version !== null ? String(state.version) : ''
      const langKey = LANG
      const repairLangRef = useRef(langKey)
      repairLangRef.current = langKey
      useEffect(() => {
        void loadPlan(false)
      }, [versionKey, langKey, loadPlan])

      const pollingActive = repair?.busy === true || watching
      useEffect(() => {
        if (!pollingActive) return undefined
        let cancelled = false
        let timer = null
        const tick = async () => {
          if (cancelled || !aliveRef.current) return
          // 页面不可见时不轮询 /repair；回到前台由 onVisible 立即补一次。
          if (typeof document !== 'undefined' && document.hidden) {
            timer = setTimeout(() => { void tick() }, REPAIR_POLL_MS)
            return
          }
          let next = null
          let ok = false
          try {
            const value = await getRepair(false)
            if (value && typeof value === 'object') { next = value; ok = true }
          } catch {}
          if (cancelled || !aliveRef.current || repairLangRef.current !== langKey) return
          if (!ok) {
            setError(T.repairLoadFailed)
            setLoaded(true)
            timer = setTimeout(() => { void tick() }, REPAIR_POLL_MS)
            return
          }
          setError('')
          commitRepair(next, true)
          if (next.busy === true) {
            timer = setTimeout(() => { void tick() }, REPAIR_POLL_MS)
            return
          }
          const expected = startedIdRef.current
          const lastId = next.last && typeof next.last.id === 'string' ? next.last.id : ''
          const baselineChanged = expected === '' && repairLastSig(next.last) !== startedBaselineRef.current
          const settled = expected !== ''
            ? (lastId === expected || Date.now() - startedAtRef.current >= REPAIR_WATCH_GRACE_MS)
            : (baselineChanged || startedAtRef.current === 0 || Date.now() - startedAtRef.current >= REPAIR_WATCH_GRACE_MS)
          if (!settled) {
            timer = setTimeout(() => { void tick() }, REPAIR_POLL_MS)
            return
          }
          // 本轮修复已结算：清掉上一轮残留的启动失败提示，避免与新结果并排显示。
          setNotice(null)
          startedIdRef.current = ''
          startedAtRef.current = 0
          startedBaselineRef.current = ''
          setWatching(false)
          void loadPlan(true)
        }
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') void tick()
        }
        document.addEventListener('visibilitychange', onVisible)
        if (watchKickRef.current) {
          watchKickRef.current = false
          void tick()
        } else {
          timer = setTimeout(() => { void tick() }, REPAIR_POLL_MS)
        }
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [pollingActive, watchKick, langKey, commitRepair, loadPlan])

      const doRepair = async () => {
        if (starting || rollingBack || repair?.busy === true || watching || state?.running === true || state?.switching === true) return
        setStarting(true)
        setNotice(null)
        setConfirmRollback(false)
        setCopiedKey('')
        setCopyFailKey('')
        startedIdRef.current = ''
        startedAtRef.current = 0
        startedBaselineRef.current = repairLastSig(repair?.last)
        try {
          const payload = await startRepair()
          if (!aliveRef.current) return
          if (payload && payload.started === true) {
            startedIdRef.current = typeof payload.id === 'string' ? payload.id : ''
            startedAtRef.current = Date.now()
            watchKickRef.current = true
            setWatching(true)
            setWatchKick((n) => n + 1)
            // 先把主 state 切到「后台正在修复」，再立即开始串行轮询。
            const reload = onReloadRef.current
            if (reload) {
              try { void reload() } catch {}
            }
          } else {
            startedAtRef.current = 0
            startedBaselineRef.current = ''
            setNotice({ tone: 'err', text: T.repairStartFail + (payload && payload.reason ? ' · ' + payload.reason : '') })
          }
        } catch {
          if (aliveRef.current) {
            startedAtRef.current = 0
            startedBaselineRef.current = ''
            setNotice({ tone: 'err', text: T.repairStartFail })
          }
        } finally {
          if (aliveRef.current) setStarting(false)
        }
      }

      const doRollback = async () => {
        const last = repair && repair.last && typeof repair.last === 'object' ? repair.last : null
        const id = last && typeof last.id === 'string' ? last.id : ''
        if (id === '' || rollingBack || starting || repair?.busy === true || watching || state?.running === true || state?.switching === true) return
        setRollingBack(true)
        setNotice(null)
        setConfirmRollback(false)
        try {
          const result = await rollbackRepair(id)
          if (!aliveRef.current) return
          if (result.repair) commitRepair(result.repair, false)
          if (result.ok) {
            setNotice({ tone: 'ok', text: T.repairRollbackDone })
          } else {
            setNotice({ tone: 'err', text: T.repairRollbackFail + (result.reason ? ' · ' + result.reason : '') })
          }
          const reload = onReloadRef.current
          if (reload) {
            try { await reload() } catch {}
          }
          if (result.ok) await loadPlan(true)
          else if (!result.repair) await loadPlan(false)
        } catch {
          if (aliveRef.current) setNotice({ tone: 'err', text: T.repairRollbackFail })
        } finally {
          if (aliveRef.current) setRollingBack(false)
        }
      }

      const copyCommand = async (text, key) => {
        try {
          if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
            throw new Error('clipboard unavailable')
          }
          await navigator.clipboard.writeText(text)
          if (!aliveRef.current) return
          setCopiedKey(key)
          setCopyFailKey('')
        } catch {
          if (!aliveRef.current) return
          setCopiedKey('')
          setCopyFailKey(key)
        }
      }

      const plan = repair && repair.plan && typeof repair.plan === 'object' ? repair.plan : null
      const summary = plan && plan.summary && typeof plan.summary === 'object' ? plan.summary : null
      const candidates = plan && Array.isArray(plan.candidates) ? plan.candidates.filter((item) => item && typeof item === 'object') : []
      const last = repair && repair.last && typeof repair.last === 'object' ? repair.last : null
      const active = repair && repair.busy === true && repair.active && typeof repair.active === 'object' ? repair.active : null
      const hasPlan = plan !== null && summary !== null
      const autoCount = summary ? repairCount(summary.auto) : 0
      const stateRunning = state?.running === true || state?.cancelRequested === true
      const stateSwitching = state?.switching === true
      const backendBusy = repair?.busy === true
      const repairBusyNow = starting || backendBusy || watching
      const requestBusy = repairBusyNow || rollingBack
      const actionsLocked = requestBusy || stateRunning || stateSwitching
      const hostVersion = (plan && typeof plan.hostVersion === 'string' && plan.hostVersion !== '' && plan.hostVersion)
        || (state && typeof state.dshVersion === 'string' && state.dshVersion !== '' && state.dshVersion)
        || (last && typeof last.hostVersion === 'string' && last.hostVersion !== '' && last.hostVersion)
        || '—'
      const canRun = hasPlan && autoCount > 0 && !actionsLocked && !loading
      const canRollback = last !== null && last.rollbackAvailable === true && typeof last.id === 'string' && last.id !== '' && !actionsLocked && !loading
      const showProgress = starting || backendBusy || watching
      const showSkeleton = !loaded && repair === null && error === ''

      const renderCandidate = (item, i) => {
        const auto = item.auto === true
        const locality = item.locality === 'local' ? T.repairLocalityLocal
          : item.locality === 'registry' ? T.repairLocalityRegistry
          : T.repairLocalityOther
        const sourceText = typeof item.source === 'string' && item.source !== '' ? item.source : ''
        const legacy = Array.isArray(item.legacy) ? item.legacy.filter((entry) => entry && typeof entry === 'object') : []
        const commands = Array.isArray(item.commands) ? item.commands.filter((command) => typeof command === 'string' && command !== '') : []
        const notes = Array.isArray(item.notes) ? item.notes.filter((note) => typeof note === 'string' && note !== '') : []
        const reasonText = typeof item.reasonText === 'string' ? item.reasonText : ''
        const detailText = typeof item.detailText === 'string' ? item.detailText : ''
        const advice = typeof item.advice === 'string' ? item.advice : ''
        const beforeRange = typeof item.beforeRange === 'string' ? item.beforeRange : ''
        const afterRange = typeof item.afterRange === 'string' ? item.afterRange : ''
        const targetVersion = typeof item.targetVersion === 'string' ? item.targetVersion : ''
        const spec = typeof item.spec === 'string' ? item.spec : ''
        const sourceChange = typeof item.sourceChange === 'string' ? item.sourceChange : ''
        const specText = sourceChange !== '' ? sourceChange : spec
        const rangeRow = (key, label, value) => h('div', { key, className: 'dsh-au-repair-kv' },
          h('span', { className: 'dsh-au-repair-k' }, label),
          h('span', { className: 'dsh-au-repair-v' }, value),
        )
        return h('div', { key: (item.name || 'candidate') + ':' + i, className: 'dsh-au-repair-item' + (auto ? '' : ' dsh-au-repair-manual') },
          h('div', { className: 'dsh-au-repair-itemhead' },
            h('div', { className: 'dsh-au-repair-name' },
              h('strong', { title: typeof item.name === 'string' ? item.name : '' }, typeof item.name === 'string' && item.name !== '' ? item.name : '—'),
              h('span', { className: 'dsh-au-repair-version' }, T.repairInstalled + ' ' + (item.version || '—')),
            ),
            h('div', { className: 'dsh-au-repair-tags' },
              h('span', { className: 'dsh-au-repair-tag ' + (auto ? 'dsh-au-repair-auto' : 'dsh-au-repair-manual') }, auto ? T.repairAuto : T.repairManual),
            ),
          ),
          h('div', { className: 'dsh-au-repair-body' },
            rangeRow('source', T.repairSource, locality + (sourceText !== '' ? ' · ' + sourceText : '')),
            specText !== '' ? rangeRow('spec', T.repairSpec, specText) : null,
            beforeRange !== '' ? rangeRow('before', T.repairBeforeRange, beforeRange) : null,
            afterRange !== '' ? rangeRow('after', T.repairAfterRange, afterRange) : null,
            targetVersion !== '' ? rangeRow('target', T.repairTargetVersion, targetVersion) : null,
            reasonText !== '' ? h('p', { key: 'reason', className: 'dsh-au-repair-reason' }, reasonText) : null,
            detailText !== '' && detailText !== reasonText ? h('p', { key: 'detail', className: 'dsh-au-repair-reason' }, detailText) : null,
            advice !== '' ? h('p', { key: 'advice', className: 'dsh-au-repair-advice' }, T.repairAdvice + ': ' + advice) : null,
            legacy.length > 0 ? h('div', { key: 'legacy', className: 'dsh-au-repair-legacy' },
              h('span', { className: S.hint }, T.repairLegacy),
              legacy.map((entry, j) => h('div', { key: 'legacy:' + j, className: 'dsh-au-repair-legacyrow' },
                h('span', { className: 'dsh-au-repair-code' }, String(entry.file ?? '?') + ':' + String(entry.line ?? '?')),
                typeof entry.pattern === 'string' && entry.pattern !== '' ? h('span', { className: 'dsh-au-repair-code' }, entry.pattern) : null,
              )),
            ) : null,
            commands.length > 0 ? h('div', { key: 'commands', className: 'dsh-au-repair-body' },
              h('span', { className: S.hint }, T.repairCommands),
              commands.map((command, j) => {
                const copyKey = 'cmd:' + i + ':' + j
                const copied = copiedKey === copyKey
                const failed = copyFailKey === copyKey
                return h('div', { key: 'cmd:' + j, className: 'dsh-au-repair-body' },
                  h('div', { className: 'dsh-au-repair-cmd' },
                    h('pre', { className: 'dsh-au-repair-cmdtext' }, command),
                    h('button', {
                      type: 'button',
                      className: S.btn + ' dsh-au-repair-copy',
                      onClick: () => void copyCommand(command, copyKey),
                    }, copied ? T.repairCopyOk : T.repairCopy),
                  ),
                  failed ? h('span', { className: 'dsh-au-repair-notice dsh-au-repair-err', role: 'alert' }, T.repairCopyFail) : null,
                )
              }),
            ) : null,
            notes.length > 0 ? h('div', { key: 'notes' },
              h('span', { className: S.hint }, T.repairNotes),
              h('ul', { className: 'dsh-au-repair-notes' }, notes.map((note, j) => h('li', { key: 'note:' + j }, note))),
            ) : null,
          ),
        )
      }

      const items = last && Array.isArray(last.items) ? last.items.filter((item) => item && typeof item === 'object') : []
      const repairedNames = last && Array.isArray(last.repaired) ? last.repaired.filter((name) => typeof name === 'string' && name !== '') : []
      const unrepairedNames = last && Array.isArray(last.unrepaired) ? last.unrepaired.filter((name) => typeof name === 'string' && name !== '') : []
      const resultStatusText = last ? repairStatusLabel(last.status) : ''
      // repaired 只有在逐项 verified===true 时才代表已验证激活；有未验证项时不得沿用「已生效」的顶部结论。
      // 部分完成里若仍有「已修复但未验证激活」的项，顶部也不能显示成已生效。
      const awaitingTop = last !== null && (last.status === 'repaired' || last.status === 'partial') && items.some((item) => item.outcome === 'repaired' && item.verified !== true)
      const resultTone = awaitingTop ? 'warn' : (last ? (REPAIR_RESULT_TONE[last.status] || '') : '')
      const backendStatusText = last && !awaitingTop && typeof last.statusText === 'string' ? last.statusText : ''

      const renderResultItem = (item, i) => {
        const outcome = typeof item.outcome === 'string' ? item.outcome : ''
        const verifiedActive = outcome === 'repaired' && item.verified === true
        const awaiting = outcome === 'repaired' && item.verified !== true
        const tone = outcome === 'repaired' ? (verifiedActive ? 'ok' : 'warn') : (REPAIR_ITEM_TONE[outcome] || '')
        const backendLabel = typeof item.outcomeText === 'string' && item.outcomeText !== '' ? item.outcomeText : repairOutcomeLabel(outcome)
        // 后端 outcomeText 可能把「已请求热重载」写成已生效；未验证时界面只显示等待验证，避免把声明修正说成已激活。
        const label = awaiting ? T.repairItemRepairedUnverified : backendLabel
        const detail = typeof item.detail === 'string' ? item.detail : ''
        const fromVersion = typeof item.fromVersion === 'string' ? item.fromVersion : ''
        const toVersion = typeof item.toVersion === 'string' ? item.toVersion : ''
        const versionText = fromVersion !== '' || toVersion !== '' ? (fromVersion || '?') + ' → ' + (toVersion || '?')
          : (typeof item.version === 'string' ? item.version : '')
        const beforeRange = typeof item.beforeRange === 'string' ? item.beforeRange : ''
        const afterRange = typeof item.afterRange === 'string' ? item.afterRange : ''
        return h('div', { key: (item.name || 'item') + ':' + i, className: 'dsh-au-repair-resultitem' },
          h('div', { className: 'dsh-au-repair-resultmain' },
            h('strong', { title: typeof item.name === 'string' ? item.name : '' }, typeof item.name === 'string' && item.name !== '' ? item.name : '—'),
            versionText !== '' ? h('span', { className: 'dsh-au-repair-version' }, versionText) : null,
            h('span', { className: 'dsh-au-badge' + (tone ? ' ' + tone : '') }, label),
            verifiedActive ? h('span', { className: 'dsh-au-badge ok' }, T.repairItemVerified) : null,
            awaiting ? h('span', { className: 'dsh-au-badge warn' }, T.repairItemRepairedUnverified) : null,
          ),
          outcome !== '' || beforeRange !== '' || afterRange !== '' ? h('div', { className: 'dsh-au-repair-resultmeta' },
            outcome !== '' ? h('span', null, T.repairOutcome + ': ' + outcome) : null,
            beforeRange !== '' || afterRange !== '' ? h('span', null, (beforeRange || '—') + ' → ' + (afterRange || '—')) : null,
          ) : null,
          detail !== '' ? h('p', { className: 'dsh-au-repair-detail' }, detail) : null,
        )
      }

      const errorNode = error ? h('div', { className: 'dsh-au-repair-actions', role: 'alert' },
        h('span', { className: 'dsh-au-repair-notice dsh-au-repair-err' }, error),
        h('button', { type: 'button', className: S.btn, disabled: loading, onClick: () => void loadPlan(true) }, loading ? T.repairRefreshing : T.retry),
      ) : null

      const noticeNode = notice && notice.text ? h('div', {
        className: 'dsh-au-repair-notice' + (notice.tone === 'err' ? ' dsh-au-repair-err' : notice.tone === 'ok' ? ' dsh-au-repair-ok' : ''),
        role: 'status',
      }, notice.text) : null

      const planMeta = hasPlan ? h('div', { className: 'dsh-au-repair-planmeta' },
        plan.at ? h('span', null, repairWhen(plan.at)) : null,
        h('span', null, T.repairSummaryTotal + ' ', h('b', null, String(repairCount(summary.total)))),
        h('span', null, T.repairSummaryAuto + ' ', h('b', null, String(repairCount(summary.auto)))),
        h('span', null, T.repairSummaryManual + ' ', h('b', null, String(repairCount(summary.manual)))),
        h('span', null, T.repairSummaryIncompatible + ' ', h('b', null, String(repairCount(summary.incompatible)))),
      ) : null

      const progressNode = showProgress ? h('div', { className: 'dsh-au-repair-progress', role: 'status', 'aria-live': 'polite' },
        h('div', { className: 'dsh-au-repair-progressmeta' }, h('strong', null, T.repairProgressTitle)),
        active ? (() => {
          const total = Number(active.total)
          const index = Number(active.index)
          const hasTotal = Number.isFinite(total) && total > 0
          const pct = hasTotal && Number.isFinite(index) ? Math.max(0, Math.min(100, Math.round(index / total * 100))) : 0
          return h('div', { className: 'dsh-au-progressbox' },
            h('div', {
              className: 'dsh-au-progress' + (hasTotal ? '' : ' indeterminate'),
              role: 'progressbar',
              'aria-valuemin': 0,
              'aria-valuemax': hasTotal ? total : undefined,
              'aria-valuenow': hasTotal && Number.isFinite(index) ? index : undefined,
            }, h('div', { className: 'dsh-au-progressfill', style: hasTotal ? { width: pct + '%' } : undefined })),
            h('div', { className: 'dsh-au-repair-progressmeta' },
              active.phase ? h('span', null, T.repairProgressPhase.replace('{phase}', String(active.phase))) : null,
              hasTotal ? h('span', null, T.repairProgressStep.replace('{index}', String(Number.isFinite(index) ? index : 0)).replace('{total}', String(total))) : null,
              active.current ? h('span', null, T.repairProgressCurrent.replace('{current}', String(active.current))) : null,
              active.startedAt ? h('span', null, T.repairProgressStarted.replace('{time}', repairWhen(active.startedAt))) : null,
            ),
            active.line ? h('div', null,
              h('span', { className: 'dsh-au-progresslinelabel' }, T.repairProgressLine),
              h('p', { className: 'dsh-au-repair-progressline' }, String(active.line)),
            ) : null,
          )
        })() : h('p', { className: 'dsh-au-repair-notice' }, T.repairProgressChecking),
      ) : null

      const candidateNodes = hasPlan && candidates.length > 0 ? h('div', { className: 'dsh-au-repair-list' }, candidates.map(renderCandidate)) : null
      const emptyNode = hasPlan && candidates.length === 0 ? h('div', { className: 'dsh-au-repair-empty' },
        h('strong', null, T.repairEmpty),
        h('span', null, T.repairEmptyHint),
      ) : null
      const planMissingNode = !hasPlan && repair !== null ? h('div', { className: 'dsh-au-repair-actions' },
        h('span', { className: 'dsh-au-repair-notice' }, T.repairPlanMissing),
        h('button', { type: 'button', className: S.btn, disabled: loading, onClick: () => void loadPlan(true) }, loading ? T.repairRefreshing : T.retry),
      ) : null

      const actionsNode = hasPlan ? h('div', { className: 'dsh-au-repair-actions' },
        h('button', {
          type: 'button',
          className: S.btnPrimary,
          disabled: !canRun,
          'aria-busy': repairBusyNow || rollingBack ? 'true' : undefined,
          onClick: () => void doRepair(),
        }, repairBusyNow || rollingBack ? T.repairWorking : T.repairRun),
      ) : null

      const rollbackNode = last && last.rollbackAvailable === true ? (
        confirmRollback ? h('div', { className: 'dsh-au-repair-confirm', role: 'group', 'aria-label': T.repairRollbackConfirm },
          h('p', { className: 'dsh-au-repair-confirmtext' }, T.repairRollbackConfirm),
          h('div', { className: 'dsh-au-repair-actions' },
            h('button', {
              type: 'button',
              className: S.btnDanger,
              disabled: !canRollback,
              onClick: () => void doRollback(),
            }, rollingBack ? T.repairRollingBack : T.repairRollbackYes),
            h('button', { type: 'button', className: S.btn, disabled: rollingBack, onClick: () => setConfirmRollback(false) }, T.repairRollbackNo),
          ),
        ) : h('div', { className: 'dsh-au-repair-actions' },
          h('button', {
            type: 'button',
            className: S.btn,
            disabled: !canRollback,
            onClick: () => { setNotice(null); setConfirmRollback(true) },
          }, rollingBack ? T.repairRollingBack : T.repairRollback),
        )
      ) : null

      const lastNode = last ? h('div', {
        className: 'dsh-au-repair-result' + (awaitingTop ? ' dsh-au-repair-tone-restart' : (last && REPAIR_RESULT_CLASS[last.status] ? ' ' + REPAIR_RESULT_CLASS[last.status] : '')),
        role: 'status',
      },
        h('div', { className: 'dsh-au-repair-resulthead' },
          h('strong', null, T.repairLastTitle),
          h('span', { className: 'dsh-au-badge' + (resultTone ? ' ' + resultTone : '') }, (awaitingTop ? T.repairItemRepairedUnverified : resultStatusText) || backendStatusText || String(last.status ?? '')),
        ),
        h('div', { className: 'dsh-au-repair-resultmeta' },
          last.at !== undefined && last.at !== null && repairWhen(last.at) !== '' ? h('span', null, repairWhen(last.at)) : null,
          last.hostVersion ? h('span', null, T.repairResultHost + ' ' + last.hostVersion) : null,
        ),
        backendStatusText !== '' && backendStatusText !== resultStatusText ? h('p', { className: 'dsh-au-repair-notice' }, backendStatusText) : null,
        repairedNames.length > 0 ? h('div', { className: 'dsh-au-repair-kv' },
          h('span', { className: 'dsh-au-repair-k' }, T.repairRepairedNames),
          h('span', { className: 'dsh-au-repair-v' }, repairedNames.join(', ')),
        ) : null,
        unrepairedNames.length > 0 ? h('div', { className: 'dsh-au-repair-kv' },
          h('span', { className: 'dsh-au-repair-k' }, T.repairUnrepairedNames),
          h('span', { className: 'dsh-au-repair-v' }, unrepairedNames.join(', ')),
        ) : null,
        items.length > 0 ? h('div', { className: 'dsh-au-repair-items' }, items.map(renderResultItem)) : null,
        rollbackNode,
      ) : null

      return h('div', { className: S.card, 'aria-busy': requestBusy ? 'true' : undefined },
        h('div', { className: 'dsh-au-repair-head' },
          h('div', { className: S.labelBox },
            h('h3', { className: S.h }, T.repairTitle),
            h('p', { className: S.hint }, T.repairHint),
          ),
          h('div', { className: 'dsh-au-repair-tags' },
            h('span', { className: 'dsh-au-repair-host' },
              h('span', { className: 'dsh-au-repair-host-k' }, T.repairHostLabel),
              h('span', { className: 'dsh-au-repair-host-v' }, hostVersion),
            ),
            h('button', {
              type: 'button',
              className: S.btn,
              disabled: loading || actionsLocked,
              onClick: () => void loadPlan(true),
            }, loading ? T.repairRefreshing : T.repairRefresh),
          ),
        ),
        showSkeleton ? h(Skeleton, { lines: 4 }) : null,
        showSkeleton ? null : errorNode,
        showSkeleton ? null : noticeNode,
        showSkeleton ? null : planMeta,
        showSkeleton ? null : progressNode,
        showSkeleton ? null : actionsNode,
        showSkeleton ? null : candidateNodes,
        showSkeleton ? null : emptyNode,
        showSkeleton ? null : planMissingNode,
        showSkeleton ? null : lastNode,
      )
    }

    // 更新说明的显示上限：折叠时最多铺 7 段，每段最多 220 字。
    // 说明正文动辄几十行，全铺出来会把整个版本列表挤成一堵墙。
    const NOTES_MAX_BLOCKS = 7
    const NOTES_MAX_CHARS = 220

    /**
     * 把一段 markdown 行内语法切成「普通 / 加粗 / 代码」三类的片段。
     *
     * 顺序很关键：**先按反引号切出行内代码**，反引号里的内容原样保留。
     * 早先的写法是一条正则同时匹配加粗和代码，结果 `<pre>` 这种被 HTML
     * 标签清理先吃掉、留下一个孤零零的反引号，后半段配对全错位。
     * 现在代码段不参与加粗解析，也不做标签清理——写什么就显示什么。
     */
    function notesInline(text) {
      const out = []
      const parts = String(text ?? '').split('`')
      for (let at = 0; at < parts.length; at += 1) {
        const chunk = parts[at]
        if (chunk === '') continue
        if (at % 2 === 1) { out.push({ k: 'c', v: chunk }); continue }
        // 普通段：先删掉内联 HTML 标签，再按加粗切。
        const plain = chunk.replace(/<[^>\n]{1,120}>/gu, '')
        const re = /(\*\*|__)(.+?)\1/gu
        let last = 0
        let match = re.exec(plain)
        while (match !== null) {
          if (match.index > last) out.push({ k: 't', v: plain.slice(last, match.index) })
          out.push({ k: 'b', v: match[2] })
          last = re.lastIndex
          match = re.exec(plain)
        }
        if (last < plain.length) out.push({ k: 't', v: plain.slice(last) })
      }
      return out.filter((piece) => piece.v !== '')
    }

    /**
     * 把更新说明的 markdown 正文拆成段落块。
     *
     * 逐行扫，产出 { kind: 'h' | 'li' | 'p', text } 三种块。刻意丢掉的东西：
     * HTML 注释、图片、代码块、分隔线、「Full Changelog」这类自动生成的尾巴、
     * 只有 @用户名 的贡献者行、以及行首的 commit 短哈希——这些占地方但不提供信息。
     */
    function notesBlocks(body) {
      const cleaned = String(body ?? '')
        .replace(/<!--[\s\S]*?-->/gu, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
        .replace(/&nbsp;/gu, ' ')
        .replace(/&amp;/gu, '&')
        .replace(/&lt;/gu, '<')
        .replace(/&gt;/gu, '>')
      const blocks = []
      let fenced = false
      // 空行是段落分隔：只用来断开「与上一段合并」，本身不产出块。
      let broken = false
      for (const line of cleaned.split(/\r?\n/u)) {
        const text = line.trim()
        if (/^\x60{3}/u.test(text)) { fenced = !fenced; continue }
        if (fenced) continue
        if (text === '') { broken = true; continue }
        if (/^[-*_]{3,}$/u.test(text)) continue
        if (/^(?:\*\*)?full changelog(?:\*\*)?[:\s]/iu.test(text)) continue
        if (/^(?:@[\w.-]+,?\s*)+$/u.test(text)) continue
        const heading = /^#{1,6}\s+(.+)$/u.exec(text)
        if (heading !== null) { blocks.push({ kind: 'h', text: heading[1] }); continue }
        const bullet = /^[-*+]\s+(.+)$/u.exec(text)
        if (bullet !== null) { blocks.push({ kind: 'li', text: bullet[1] }); continue }
        const ordered = /^\d+[.)]\s+(.+)$/u.exec(text)
        if (ordered !== null) { blocks.push({ kind: 'li', text: ordered[1] }); continue }
        const previous = blocks[blocks.length - 1]
        if (!broken && previous !== undefined && previous.kind === 'p') previous.text += ' ' + text
        else blocks.push({ kind: 'p', text })
        broken = false
      }
      // 整行都是加粗的段落（**Added**）当小标题用：它在源文件里本来就是小标题，
      // 只是作者没写 # 号。
      for (const block of blocks) {
        if (block.kind !== 'p') continue
        const bold = /^\*\*(.+)\*\*$/u.exec(block.text)
        if (bold !== null) { block.kind = 'h'; block.text = bold[1] }
      }
      return blocks
    }

    /** 一个块渲染成一个节点；超长文本在这里截断，避免单段吃掉整屏。 */
    function notesNode(block, index) {
      let text = block.text
        .replace(/^(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\s+/u, '')
        .replace(/\s+/gu, ' ')
        .trim()
      if (text.length > NOTES_MAX_CHARS) {
        text = text.slice(0, NOTES_MAX_CHARS).trimEnd().replace(/(?:\*\*|__|\x60)$/u, '') + '…'
      }
      const parts = notesInline(text).map((piece, at) => {
        if (piece.k === 'b') return h('strong', { key: at, className: 'dsh-au-notesB' }, piece.v)
        if (piece.k === 'c') return h('code', { key: at, className: 'dsh-au-notesC' }, piece.v)
        return piece.v
      })
      if (block.kind === 'h') return h('div', { key: index, className: 'dsh-au-notesH' }, parts)
      if (block.kind === 'li') return h('div', { key: index, className: 'dsh-au-notesLi' }, parts)
      return h('p', { key: index, className: 'dsh-au-notesP' }, parts)
    }

    /**
     * 某一版的更新说明折叠块。
     *
     * 照 dsh-open-market 的做法：用 <details> 包一层，**只有用户点开才发请求**。
     * 一个插件列表里有几十个版本，全预取会立刻打满 GitHub 配额。
     * 取不到不算错误：显示「没有找到说明」并给一个原文链接。
     */
    function ReleaseNotes(props) {
      useLang()
      const [open, setOpen] = useState(false)
      const [attempt, setAttempt] = useState(0)
      const [state, setState] = useState({ status: 'idle' })
      const [expanded, setExpanded] = useState(false)

      useEffect(() => {
        // 没点开就什么都不做——这是整个功能不把配额打满的关键。
        if (!open) return undefined
        // 并发去重放在服务端：StrictMode 会把 effect 跑两遍，同一版因此发两个
        // HTTP 请求，但宿主只查一次 GitHub。客户端这层不能自己拦——第一个 effect
        // 的 cleanup 会把 live 置 false，拦住第二个就没有任何人接住结果了。
        let live = true
        setState({ status: 'loading' })
        fetch(endpoint('notes') + '?name=' + encodeURIComponent(props.name) + '&version=' + encodeURIComponent(props.version) + '&lang=' + (LANG === 'en' ? 'en' : 'zh'), {
          headers: { accept: 'application/json' },
          cache: 'no-store',
        })
          .then((response) => (response.ok ? response.json() : null))
          .then((payload) => {
            if (!live) return
            if (payload === null) setState({ status: 'error' })
            else setState({ status: 'ready', notes: payload })
          })
          .catch(() => { if (live) setState({ status: 'error' }) })
        return () => { live = false }
      }, [open, attempt, props.name, props.version, LANG])

      // 正文只在拿到之后解析一次：state 一变就重算，别在每次渲染里重跑正则。
      const blocks = useMemo(
        () => notesBlocks(state.status === 'ready' ? state.notes?.body : ''),
        [state],
      )
      const shown = expanded ? blocks : blocks.slice(0, NOTES_MAX_BLOCKS)

      // open 由 state 驱动而不是靠 onToggle 回写：版本行重渲染时 <details> 会重建，
      // 靠 DOM 自己的展开态会在那一帧丢失，多个版本行同时展开会互相打断。
      return h('details', {
        className: 'dsh-au-notes',
        open: open,
        onToggle: (event) => {
          const next = event.currentTarget.open === true
          if (next !== open) setOpen(next)
        },
      },
        h('summary', { className: 'dsh-au-notessum' }, T.notesTitle + ' · ' + props.version),
        open && state.status === 'loading' ? h('span', { className: S.hint }, T.notesLoading) : null,
        open && state.status === 'error' ? h('div', { className: S.row },
          h('span', { className: S.hint }, T.notesFailed),
          h('button', { type: 'button', className: S.btn, onClick: () => setAttempt((n) => n + 1) }, T.notesRetry),
        ) : null,
        open && state.status === 'ready'
          ? (blocks.length > 0
              ? h('div', null,
                  h('div', { className: 'dsh-au-notesbody' }, shown.map(notesNode)),
                  blocks.length > shown.length
                    ? h('button', {
                        type: 'button',
                        className: 'dsh-au-notesmore',
                        onClick: () => setExpanded(true),
                      }, T.notesMore.replace('{n}', String(blocks.length - shown.length)))
                    : null,
                  expanded && blocks.length > NOTES_MAX_BLOCKS
                    ? h('button', {
                        type: 'button',
                        className: 'dsh-au-notesmore',
                        onClick: () => setExpanded(false),
                      }, T.notesLess)
                    : null,
                  state.notes.url
                    ? h('a', { className: S.link, href: state.notes.url, target: '_blank', rel: 'noopener noreferrer' }, T.notesSource)
                    : null,
                )
              : h('div', { className: S.row },
                  h('span', { className: S.hint }, state.notes?.rateLimited ? T.notesRateLimited : T.notesEmpty),
                  h('button', { type: 'button', className: S.btn, onClick: () => setAttempt((n) => n + 1) }, T.notesRetry),
                ))
          : null,
      )
    }

    function VersionsTab() {
      useLang()
      const [state, setState] = useState(null)
      // 首次加载完成前显示骨架，避免先闪一下「空列表」再被数据顶掉。
      const [loaded, setLoaded] = useState(false)
      const [query, setQuery] = useState('')
      const [picked, setPicked] = useState({})
      const [openName, setOpenName] = useState('')
      const [lists, setLists] = useState({})
      const [loadError, setLoadError] = useState('')
      const [busy, setBusy] = useState('')
      const [hint, setHint] = useState('')
      const [showSettings, setShowSettings] = useState(false)
      // 卸载要确认一次：第一次点只改文案，第二次才真的动手。
      const [confirmingUninstall, setConfirmingUninstall] = useState('')
      const [showSources, setShowSources] = useState(false)
      const [sourceUrl, setSourceUrl] = useState('')
      const [testing, setTesting] = useState('')
      const [tested, setTested] = useState(null)
      // 正在刷新的包名。刷新只是取一张版本表，不动磁盘、不抢锁，
      // 所以单独一个状态，不占 busy——占着 busy 会把同层的切换、卸载、跑一轮
      // 全都禁用，也会让轮询误以为「正在动手」而加速到 3 秒。
      const [refetching, setRefetching] = useState('')

      const reload = useCallback(async () => {
        try {
          const next = await getState(LANG)
          // 轮询到一模一样的状态时不换对象引用：React 直接跳过整棵版本列表的重渲染。
          setState((prev) => {
            if (prev === null) return next
            try { return JSON.stringify(prev) === JSON.stringify(next) ? prev : next } catch { return next }
          })
        } catch {} finally {
          setLoaded(true)
        }
      }, [])

      useEffect(() => { void reload() }, [reload])

      // 空闲时 15 秒拉一次 /state（不碰 registry），够让统计跟上后台轮次；
      // 切版本/跑一轮期间改回 3 秒，进度才跟得上。页面不可见时跳过轮询，
      // 重新可见时立刻补一次，既不浪费扫描也不让数据停在旧值。
      // 修复/切版本也在后台改文件与热重载，主 state 要跟着加速轮询；否则修复完成后统计卡会停在旧值。
      const activeBackground = state?.repair?.busy === true || state?.running === true || state?.switching === true
      useEffect(() => {
        const every = busy === '' && !activeBackground ? 15000 : 3000
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          void reload()
        }, every)
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') void reload()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [busy, activeBackground, reload])

      const post = useCallback(async (path, body) => {
        try {
          const response = await fetch(endpoint(path) + langQuery(), {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify(body),
          })
          const payload = await response.json().catch(() => null)
          return { ok: response.ok, payload }
        } catch {
          return { ok: false, payload: null }
        }
      }, [])

      const packages = useMemo(() => (Array.isArray(state?.packages) ? state.packages : []), [state])

      // 最近一轮里「查到的可更新版本」和「镜像落后」：都用名字索引，行上直接查。
      const updatable = useMemo(() => {
        const mark = new Map()
        for (const item of (Array.isArray(state?.lastRun?.updates) ? state.lastRun.updates : [])) {
          const row = describeUpdate(item)
          if (row !== null) mark.set(row.name, row.versions)
        }
        return mark
      }, [state])
      const lagged = useMemo(() => {
        const mark = new Map()
        for (const item of (Array.isArray(state?.lastRun?.lagged) ? state.lastRun.lagged : [])) {
          if (item !== null && typeof item === 'object' && typeof item.name === 'string') {
            mark.set(item.name, (item.mirror || '?') + ' → ' + (item.upstream || '?'))
          }
        }
        return mark
      }, [state])

      // 「自动安装」关掉时，把查到的可更新项顶到最上面：这时「看得见」就等于「要不要动手」，
      // 埋在一屏之外的长列表里等于没查到。开着自动安装时它们会被装掉，不需要这个排序。
      const autoApply = state?.settings?.autoApply !== false
      const ordered = useMemo(() => {
        const filtered = (() => {
          const needle = query.trim().toLowerCase()
          return needle === '' ? packages : packages.filter((item) => String(item.name).toLowerCase().includes(needle))
        })()
        if (autoApply) return filtered
        return filtered.slice().sort((a, b) => {
          const ua = updatable.has(a.name) ? 0 : 1
          const ub = updatable.has(b.name) ? 0 : 1
          if (ua !== ub) return ua - ub
          return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
        })
      }, [packages, query, autoApply, updatable])

      const attention = useMemo(() => packages.filter((item) => item.ok === false || item.version === ''), [packages])
      const pickedNames = useMemo(() => packages.filter((item) => picked[item.name] === true).map((item) => item.name), [packages, picked])

      const copyDiagnostics = useCallback(async () => {
        const lines = [
          T.versionsTitle + ' — dsh-aupdate ' + (state?.version ?? '?'),
          'DSH ' + (state?.dshVersion ?? 'unknown'),
          T.registry + ': ' + (state?.registry === '' || !state?.registry ? T.regPnpm : state.registry),
          '',
        ]
        for (const item of packages) {
          const flags = []
          if (item.ok === false) flags.push('needs DSH ' + (item.need || '?'))
          if (item.version === '') flags.push('not installed')
          if (updatable.get(item.name) !== undefined) flags.push('updatable -> ' + updatable.get(item.name))
          if (lagged.get(item.name) !== undefined) flags.push('mirror lag -> ' + lagged.get(item.name))
          lines.push('- ' + item.name + ' ' + (item.version || '?') + (flags.length > 0 ? '  ' + flags.join('; ') : ''))
        }
        try {
          await navigator.clipboard.writeText(lines.join(String.fromCharCode(10)))
          setHint(T.versionsCopied)
        } catch {
          setHint(T.versionsCopyFail)
        }
      }, [state, packages, updatable, lagged])

      // fresh=true 绕过服务端的 5 分钟缓存：用户点了「刷新」就是明确说
      // 「我现在就要最新的」，再让他等缓存过期没有道理。
      const loadVersions = useCallback(async (name, fresh) => {
        setLoadError('')
        try {
          const response = await fetch(endpoint('versions') + '?name=' + encodeURIComponent(name) + '&lang=' + (LANG === 'en' ? 'en' : 'zh') + (fresh === true ? '&fresh=1' : ''), {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (!response.ok) throw new Error('versions ' + response.status)
          const payload = await response.json()
          setLists((prev) => ({ ...prev, [name]: payload }))
        } catch {
          setLoadError(T.versionsFailed)
        }
      }, [])

      const openVersions = useCallback(async (name) => {
        if (openName === name) {
          setOpenName('')
          return
        }
        setOpenName(name)
        setLoadError('')
        // 已经取过的包直接用缓存，不重复请求。
        if (lists[name] !== undefined) return
        await loadVersions(name, false)
      }, [openName, lists, loadVersions])

      const refreshVersions = useCallback(async (name) => {
        if (refetching !== '') return
        setRefetching(name)
        await loadVersions(name, true)
        setRefetching('')
      }, [refetching, loadVersions])

      const doSwitch = useCallback(async (name, version) => {
        if (busy !== '') return
        setBusy(name + '@' + version)
        setHint('')
        const { ok, payload } = await post('switch', { name, version })
        if (ok) {
          setHint(payload?.unchanged === true ? T.versionsNoop : T.versionsDone.replace('{v}', version))
          setLists((prev) => {
            const next = { ...prev }
            delete next[name]
            return next
          })
        } else {
          // 切换失败可能是「加载不起来、已自动退回原版本」：这时候盘上已经是旧版本了，
          // 不能只说「切换失败」让人以为还停在新版本上。
          setHint((payload?.reverted === true ? T.versionsReverted : T.versionsFail) +
            ' · ' + (payload?.reason || payload?.detail || ''))
        }
        setBusy('')
        await reload()
      }, [busy, post, reload])

      // 清掉「这一版加载不起来」的记录：清完重新拉这个包的版本列表，
      // 那一行的按钮就回来了。误判、或者在别的 DSH 版本上失败过的，靠这个解。
      const clearBad = useCallback(async (name, version) => {
        if (busy !== '') return
        setBusy(name + '@' + version)
        setHint('')
        await post('versions/clear', { name, version })
        setLists((prev) => {
          const next = { ...prev }
          delete next[name]
          return next
        })
        setHint(T.versionsBadClearDone)
        setBusy('')
        await reload()
      }, [busy, post, reload])

      // 最小场景的卸载：用户在这一行明确点了删除，第二次点击才执行。
      // 不做通用插件管理面板——那是市场插件的定位，做重合了就是冲突。
      const doUninstall = useCallback(async (name) => {
        if (busy !== '') return
        if (confirmingUninstall !== name) { setConfirmingUninstall(name); setHint(''); return }
        setConfirmingUninstall('')
        setBusy(name)
        setHint('')
        const { ok, payload } = await post('uninstall', { name })
        setHint(ok ? T.uninstallDone.replace('{n}', name) : T.uninstallFail + ' · ' + (payload?.reason || ''))
        setBusy('')
        await reload()
      }, [busy, confirmingUninstall, post, reload])

      // 忽略一条冲突结论。服务端按 key 存，忽略的是这条结论而不是那个包：
      // 同一个包在别的检查里出问题仍然会报出来。
      const ignoreConflict = useCallback(async (key, undo) => {
        // key 可以是单条，也可以是数组（「全部恢复」）。
        const keys = Array.isArray(key) ? key.filter((item) => typeof item === 'string' && item !== '') : (typeof key === 'string' && key !== '' ? [key] : [])
        if (busy !== '' || keys.length === 0) return
        setBusy('conflict')
        setHint('')
        const { ok, payload } = await post('conflicts/ignore', { keys, undo: undo === true })
        // 单条忽略成功后那条已从列表消失，「已忽略 1 条」会和列表对不上；
        // 「全部恢复」同样是这一句最贴切：一次操作解决一批。
        setHint(ok ? (undo === true ? T.conflictIgnoredCount.replace('{n}', String(keys.length)) : T.conflictUpdated) : T.versionsFail)
        setBusy('')
        if (ok && payload?.settings) setState(payload.settings)
        else await reload()
      }, [busy, post, reload])

      const runCycle = useCallback(async (mode, names, fresh, force) => {
        if (busy !== '') return
        setBusy('cycle')
        setHint('')
        const { ok, payload } = await post('run', { mode, names: names ?? [], fresh: fresh === true, force: force === true })
        // 检查/升级的结果不写进工具条：跑完之后「上一次」卡片会显示查了多少个、
        // 装成几个、为什么没装，那才是该看的地方。这里只在请求本身失败、
        // 或者后端明确说「已经有一轮在跑」时才说一句。
        if (!ok) setHint(T.versionsFail)
        else if (payload?.started === false) setHint(payload?.reason || T.running)
        setBusy('')
        await reload()
      }, [busy, post, reload])

      const chooseSource = useCallback(async (mode) => {
        await post('state', { registryMode: mode })
        await reload()
      }, [post, reload])

      const testSource = useCallback(async (url) => {
        setTesting(url)
        setTested(null)
        const { ok, payload } = await post('registry/test', { url })
        setTested({ url, ok: ok && payload?.ok === true, ms: payload?.ms ?? 0 })
        setTesting('')
      }, [post])

      const progress = state?.progress
      const runningText = (() => {
        if (!progress) return ''
        if (progress.phase === 'installing' && progress.total > 0) {
          return T.progressInstall
            .replace('{n}', String(progress.index))
            .replace('{m}', String(progress.total))
            .replace('{name}', String(progress.name || ''))
        }
        if (progress.phase === 'applying') return T.progressApply
        return T.running
      })()
      const sourceRows = [
        { mode: 'pnpm', label: T.regPnpm, url: '' },
        { mode: 'npmjs', label: T.regNpmjs, url: 'https://registry.npmjs.org' },
        { mode: 'mirror', label: T.regMirror, url: 'https://registry.npmmirror.com' },
      ]
      const activeMode = state?.settings?.registryMode ?? 'pnpm'

      return h('div', { className: S.wrap },
        h('div', { className: S.head },
          h('h3', { className: S.title }, T.versionsTitle),
          h('p', { className: S.sub }, T.versionsSubtitle),
        ),
        // 工具条在最上面：这一页的第一件事就是「查一下 / 装一下」，先给操作再看数据。
        h('div', { className: S.card },
          h('div', { className: S.vhead },
            h('input', {
              type: 'search',
              value: query,
              placeholder: T.versionsSearch,
              onChange: (event) => setQuery(event.target.value),
              className: S.search,
              style: { flex: '1 1 200px' },
            }),
            h('div', { className: S.actions },
              // 主按钮的语义跟着设置走：开着自动安装时它就是「检查并安装」（查到就装），
              // 关掉时退化成「只检查」。名字必须跟着变，否则「检查更新」不装东西会像 bug。
              h('button', {
                type: 'button',
                className: S.btn,
                disabled: busy !== '',
                onClick: () => void runCycle(autoApply ? 'update' : 'check', [], true, autoApply),
              }, autoApply ? T.versionsCheckInstall : T.versionsCheckOnly),
              // 「一键升级」永远真的装：force 让它不被「自动安装」开关挡住，
              // 但复用 10 分钟内的查询结果（fresh=false），点了就动手、不重查。
              h('button', { type: 'button', className: S.btnPrimary, disabled: busy !== '', onClick: () => void runCycle('update', [], false, true) }, T.versionsUpgradeAll),
              h('button', { type: 'button', className: S.btn, disabled: busy !== '' || pickedNames.length === 0, onClick: () => void runCycle('update', pickedNames, false) }, T.versionsUpgradePicked.replace('{n}', String(pickedNames.length))),
              h('button', { type: 'button', className: S.btn, onClick: () => setShowSources((v) => !v) }, T.versionsSources),
              h('button', { type: 'button', className: S.btn, onClick: () => void copyDiagnostics() }, T.versionsDiagnostics),
              h('button', { type: 'button', className: S.btn, onClick: () => setShowSettings((v) => !v) }, showSettings ? T.versionsHideSettings : T.versionsSettings),
            ),
          ),
          // 这一行只留给「切版本 / 卸载 / 忽略」这类即时反馈。
          // 检查结果不再写进来：它已经完整显示在下面的「上一次」卡片里，
          // 在工具条再重复一句是噪音。
          hint ? h('span', { className: S.status }, hint) : null,
          loadError ? h('p', { className: S.err }, loadError) : null,
        ),
        // 现状跟在工具条后面：操作之后紧接着就是它的结果，顺序和人的动作一致。
        h(LastRunCard, { state: state, attention: attention, busy: busy !== '' }),
        // 注册表：预设三档 + 自定义，每行能单独测。
        showSources
          ? h('div', { className: S.card },
              h('h3', { className: S.h }, T.versionsSources),
              sourceRows.map((row) => h('div', { key: row.mode, className: S.vrow },
                h('span', { className: S.vnum, style: { minWidth: '110px' } }, row.label),
                h('span', { className: S.dim, style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.url === '' ? T.regPnpm : row.url),
                activeMode === row.mode ? h('span', { className: S.pivot }, T.versionsCurrentSource) : null,
                row.url === ''
                  ? null
                  : h('button', { type: 'button', className: S.btn, disabled: testing !== '', onClick: () => void testSource(row.url) }, testing === row.url ? T.versionsTesting : T.versionsTest),
                activeMode === row.mode
                  ? null
                  : h('button', { type: 'button', className: S.btn, onClick: () => void chooseSource(row.mode) }, T.versionsUse),
              )),
              h('div', { className: S.row, style: { marginTop: '4px' } },
                h('div', { className: S.labelBox },
                  h('span', { className: S.label }, T.versionsCustomSource),
                  h('span', { className: S.hint }, T.regUrlHint),
                ),
                h('input', {
                  type: 'url',
                  value: sourceUrl,
                  placeholder: 'https://registry.example.com',
                  onChange: (event) => setSourceUrl(event.target.value),
                  className: S.url,
                }),
              ),
              h('div', { className: S.actions },
                h('button', { type: 'button', className: S.btn, disabled: sourceUrl.trim() === '' || testing !== '', onClick: () => void testSource(sourceUrl.trim()) }, T.versionsTest),
                h('button', {
                  type: 'button',
                  className: S.btn,
                  disabled: sourceUrl.trim() === '',
                  onClick: async () => {
                    await post('state', { registryMode: 'custom', registryUrl: sourceUrl.trim() })
                    await reload()
                  },
                }, T.versionsUse),
              ),
              tested === null
                ? null
                : h('p', { className: tested.ok ? S.note : S.err }, tested.url + ' · ' + (tested.ok ? T.versionsTestOk.replace('{ms}', String(tested.ms)) : T.versionsTestFail)),
            )
          : null,
        // 设置内嵌：不用为了改一处设置离开这一页。
        showSettings
          ? h('div', { className: S.card },
              h(AutoUpdateCard),
              // 最底部再给一个收起入口：表单很长，从顶部滑走之后不用再滚回去找按钮。
              h('div', { className: S.actions },
                h('button', { type: 'button', className: S.btn, onClick: () => setShowSettings(false) }, T.versionsHideSettings),
              ),
            )
          : null,
        // 包列表：勾选 → 升级选中；展开 → 全部版本 → 切过去。
        h('div', { className: S.card },
          !loaded
            ? h(Skeleton, { lines: 6 })
            : ordered.length === 0
            ? h('span', { className: S.status }, T.versionsEmpty)
            : h('div', { className: 'dsh-au-plist' },
                ordered.map((item) => {
                  const listed = lists[item.name]
                  const expanded = openName === item.name
                  const behind = lagged.get(item.name)
                  const next = updatable.get(item.name)
                  return h('div', { key: item.name, style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                    h('div', { className: S.row },
                      h('div', { className: S.pkgRow, style: { flex: '1 1 auto', padding: '2px 0' } },
                        h('input', {
                          type: 'checkbox',
                          className: S.check,
                          checked: picked[item.name] === true,
                          onChange: (event) => setPicked((prev) => ({ ...prev, [item.name]: event.target.checked })),
                        }),
                        h('div', { className: S.labelBox, style: { flex: '1 1 auto' } },
                          h('span', { title: item.name }, item.name),
                          h('span', { className: S.hint },
                            T.versionsInstalled + ' ' + (item.version === '' ? '—' : item.version) +
                            (next !== undefined ? ' · ' + T.versionsLatest + ' ' + next : '') +
                            (behind !== undefined ? ' · ' + T.lagTitle + ' ' + behind : '')),
                        ),
                      ),
                      item.ok === false ? h('span', { className: S.bad, title: T.versionsNeed.replace('{r}', item.need || '?') }, T.versionsBlocked) : null,
                      item.version === '' ? h('span', { className: S.pivot }, T.pkgsNotInstalled) : null,
                      next !== undefined ? h('span', { className: S.pivot }, T.versionsUpgradable) : null,
                      item.kind === 'file' ? h('span', { className: S.pivot, title: T.githubReleaseCheck }, T.versionsGithubTag) : null,
                      h('button', { type: 'button', className: S.btn, 'aria-expanded': expanded, onClick: () => void openVersions(item.name) }, expanded ? T.versionsHide : T.versionsShow),
                      // 卸载只在这台宿主自己装过、且不是本插件自己的行上出现：
                      // 它是最小场景（用户明确点删除），不是通用插件管理面板。
                      item.name !== 'dsh-aupdate' && item.kind !== 'file'
                        ? h('button', {
                            type: 'button',
                            className: confirmingUninstall === item.name ? S.btnPrimary : S.btn,
                            disabled: busy !== '',
                            onClick: () => void doUninstall(item.name),
                          }, confirmingUninstall === item.name ? T.uninstallConfirm : T.uninstallAction)
                        : null,
                    ),
                    expanded
                      ? listed === undefined
                        ? h('span', { className: S.hint }, T.versionsLoading)
                        : h('div', { className: S.vlist },
                            h('div', { className: S.vhead },
                              h('span', { className: S.dim, style: { flex: '1 1 auto', minWidth: 0 } },
                                // 截断要说出来：只列最近 80 个，不能让人以为更老的版本不存在。
                                ((listed.total ?? 0) > (listed.versions ?? []).length
                                  ? T.versionsTruncated
                                      .replace('{n}', String(listed.total ?? 0))
                                      .replace('{m}', String((listed.versions ?? []).length))
                                  : T.versionsTotal.replace('{n}', String(listed.total ?? 0))) +
                                (listed.latest !== '' ? ' · ' + T.versionsLatest + ' ' + listed.latest : '')),
                              listed.githubRepo ? h('span', { className: S.dim }, 'GitHub: ' + listed.githubRepo) : null,
                              // 按包刷新：绕过服务端的 5 分钟缓存重新取这一个包的版本表。
                              h('button', {
                                type: 'button',
                                className: S.btn,
                                disabled: refetching !== '',
                                onClick: () => void refreshVersions(item.name),
                              }, refetching === item.name ? T.running : T.versionsRefresh),
                            ),
                            (listed.versions ?? []).map((row) => {
                              const isCurrent = row.version === item.version
                              // 两件事都会禁用按钮：这台宿主装不了（兼容性），
                              // 或者之前换代码时失败过（记在 bad 列表里）。
                              const bad = (listed.bad ?? []).find((entry) => entry.version === row.version)
                              const blocked = row.ok === false || bad !== undefined
                              return h('div', { key: row.version, style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                                h('div', { className: S.vrow + (isCurrent ? ' current' : '') },
                                h('span', { className: S.vnum }, row.version),
                                preBadge(row.version),
                                row.source === 'github' ? h('span', { className: S.dim, title: listed.githubRepo || '' }, T.versionsGithubTag) : null,
                                isCurrent ? h('span', { className: S.pivot }, T.versionsCurrent) : null,
                                (Array.isArray(state?.settings?.ignoredVersions) && state.settings.ignoredVersions.includes(item.name + '@' + row.version))
                                  ? h('span', { className: S.pivot, title: T.versionIgnoredNote }, T.versionIgnored)
                                  : null,
                                row.version === listed.latest && !isCurrent ? h('span', { className: S.pivot }, T.versionsLatest) : null,
                                row.deprecated === true ? h('span', { className: S.dim }, T.versionsDeprecated) : null,
                                blocked
                                  ? h('span', {
                                      className: S.bad,
                                      title: bad !== undefined ? T.versionsBadHint + '：' + (bad.detail || '') : T.versionsNeed.replace('{r}', row.need || '?'),
                                    }, bad !== undefined ? T.versionsBad : T.versionsBlocked)
                                  : null,
                                h('div', { className: S.vact },
                                  // 「加载失败过」是可以撤销的：清掉记录后这一行就恢复可点。
                                  // 没有这个入口，一次误判会把版本永久钉死在这里。
                                  bad !== undefined && !isCurrent
                                    ? h('button', {
                                        type: 'button',
                                        className: S.btn,
                                        disabled: busy !== '',
                                        onClick: () => void clearBad(item.name, row.version),
                                      }, T.versionsBadClear)
                                    : null,
                                  (() => {
                                    const key = item.name + '@' + row.version
                                    const ignored = Array.isArray(state?.settings?.ignoredVersions) && state.settings.ignoredVersions.includes(key)
                                    return h('button', {
                                      type: 'button',
                                      className: 'dsh-au-btn',
                                      disabled: busy !== '',
                                      title: ignored ? T.versionUnignore : T.versionIgnore,
                                      onClick: async () => {
                                        const all = Array.isArray(state?.settings?.ignoredVersions) ? state.settings.ignoredVersions : []
                                        const next = ignored ? all.filter((entry) => entry !== key) : [...all, key]
                                        const sent = await post('state', { ignoredVersions: next })
                                        if (!sent.ok) setHint(T.versionsFail)
                                        else setHint(ignored ? T.versionUnignoredNote : T.versionIgnoredNote)
                                        await reload()
                                      },
                                    }, ignored ? T.versionUnignore : T.versionIgnore)
                                  })(),
                                  isCurrent
                                    ? null
                                    : h('button', {
                                        type: 'button',
                                        className: blocked ? S.btn : S.btnPrimary,
                                        disabled: blocked || busy !== '',
                                        title: blocked ? T.versionsNeed.replace('{r}', row.need || '?') : '',
                                        onClick: () => void doSwitch(item.name, row.version),
                                      }, busy === item.name + '@' + row.version ? T.running : T.versionsSwitch),
                                ),
                                ),
                                // 每一版下面挂一个可展开的更新说明；点开才请求。
                                h(ReleaseNotes, { name: item.name, version: row.version }),
                              )
                            }),
                          )
                      : null,
                  )
                }),
              ),
        ),
        // 首次加载还没回来时，先给一张骨架卡占位，别让「暂无记录/暂无备份/暂无冲突」
        // 这类空态文案在数据到达前闪一下。加载失败（loaded 变 true 但 state 仍为 null）
        // 则照旧渲染下面的卡片，显示各自的空态。
        !loaded
          ? h('div', { className: S.card }, h(Skeleton, { lines: 5 }))
          : h(HistoryCard, { state: state, busy: busy !== '', onReload: reload }),
        // 备份与体检紧跟更新记录：它们回答的是同一个问题——「刚才动了什么、现在健不健康」。
        loaded ? h(BackupCard, { state: state, onReload: reload }) : null,
        loaded ? h(VersionSnapshotCard, { state: state, onReload: reload }) : null,
        loaded ? h(HealthCard, { state: state, onIgnoreConflict: ignoreConflict, busy: busy !== '' }) : null,
        h(RepairCard, { state: state, onReload: reload }),
        h(LogCard, null),
        h(AboutCard, { version: state?.version, dshVersion: state?.dshVersion }),
        // Star 条在最底下：它不参与操作，读完页面顺手露一下就够了。
        h('a', {
          className: 'dsh-au-star',
          href: REPO_URL,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
          h('span', { className: 'dsh-au-starIcon', 'aria-hidden': 'true' }, '⭐'),
          h('span', null, T.starPrompt),
          h('span', { className: 'dsh-au-starCta' }, T.starCta),
        ),
        h('span', { className: S.hint }, T.scope),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 样式表只注入一次；先把类挂上去，第一帧就是最终样子，不会闪一下。
        installStyles()
        // 提醒跟着插件一起上、一起卸：ctx.effect 收的是清理函数。
        if (typeof ctx.effect === 'function') ctx.effect(startUpdateNotifier, 'dsh-aupdate: update notices')
        // key 的格式是「包名#条目id」：本插件在 cordis.patch.yml 里的条目 id 就是包名本身，
        // 和 dsh-ops 的 dsh-ops#dsh-ops 一样。写成 #auto-update 之类是挂不上的。
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: NS + '#' + NS,
        }, (props) => (props && props.view === 'summary' ? h(AutoUpdateSummary) : h(AutoUpdateCard))))

        // bundle 级配置页用包名做 key，和 free-search 的写法一致。
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: NS,
        }, (props) => (props && props.view === 'summary' ? h(AutoUpdateSummary) : h(AutoUpdateCard))))

        // 插件页标签栏多一个「版本管理」：和插件页那张卡分工——那张管「什么时候自动升」，
        // 这一页管「现在就要某一版」。order 2 排在「已安装/发现」(0) 和市场(1) 之后。
        ctx.slots.inject('plugins.tab', () => ctx.slots.register({
          name: 'plugins.tab',
          id: NS,
          order: 2,
          label: () => T.versionsTab,
        }, () => h(VersionsTab)))

        // 注意：这里**故意不再注册** 'settings.section'。
        // 「设置 → 插件更新」原本是独立的一页，现在设置已经在插件页那张卡、
        // 插件配置页和版本管理页的「设置」里了，多一个入口只是多一处要维护的地方。
        // 想把它挂回来，取消下面这段注释即可（order 36 是原来的位置）。
        // ctx.slots.inject('settings.section', () => ctx.slots.register({
        //   name: 'settings.section',
        //   id: NS,
        //   order: 36,
        //   label: () => T.pageLabel,
        // }, () => h(AutoUpdateCard)))
      },
    }
  },
})
