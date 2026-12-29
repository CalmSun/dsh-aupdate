// 隔离测试：合并失败拆单重试分流 + 清除失败抑制（不动 load! 黑名单），绝不写真实 ~/.dsh。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'dsh-au-batch-test-'))
process.env.DSH_AUPDATE_DATA_HOME = join(home, 'data')
process.env.DSH_AUPDATE_SETTINGS = join(home, 'settings.json')
writeFileSync(process.env.DSH_AUPDATE_SETTINGS, '{}\n', 'utf8')

try {
  const mod = await import('../index.js')
  const { planBatchFallback, clearSuppressedFailures } = mod

  // 1. 普通失败拆单重试；busy / cancelled / policy / vanished 属于已落定结论，不重试
  const batch = [
    { name: 'ok-pkg', version: '1.0.1', ok: true },
    { name: 'conflict-pkg', version: '2.0.0', ok: false, detail: 'ERESOLVE unable to resolve' },
    { name: 'busy-pkg', version: '3.0.0', ok: false, busy: true },
    { name: 'too-new-pkg', version: '4.0.0', ok: false, policy: { readyAt: '2026-12-30T00:00' } },
    { name: 'gone-pkg', version: '5.0.0', ok: false, vanished: true, restored: true },
    { name: 'cancel-pkg', version: '6.0.0', ok: false, cancelled: true },
  ]
  const plan = planBatchFallback(batch, false)
  assert.deepEqual(plan.retryNames, ['conflict-pkg'])
  assert.deepEqual(plan.settledOutcomes.map((o) => o.name), ['ok-pkg', 'busy-pkg', 'too-new-pkg', 'gone-pkg', 'cancel-pkg'])

  // 2. 用户已取消时：普通失败也不拆单重试
  const cancelledPlan = planBatchFallback(batch, true)
  assert.deepEqual(cancelledPlan.retryNames, [])
  assert.equal(cancelledPlan.settledOutcomes.length, batch.length)

  // 3. 清除抑制：按包名清只清目标包（含 scoped 包不误伤）；不动 load! 加载失败黑名单
  // failurePath() 在 dirname(settingsPath()) 下，而 DSH_AUPDATE_SETTINGS 已指到临时目录 home，确认不碰真实用户目录
  const failuresFile = join(home, 'aupdate-failures.json')
  writeFileSync(failuresFile, JSON.stringify({
    entries: [
      { key: 'pkg-a@1.0.1', at: '2026-12-29T00:00:00.000Z' },
      { key: 'pkg-b@2.0.0', at: '2026-12-29T00:00:00.000Z' },
      { key: '@scope/pkg-c@3.0.0', at: '2026-12-29T00:00:00.000Z' },
      { key: 'load!pkg-a@1.0.1', at: '2026-12-29T00:00:00.000Z', detail: 'boom' },
    ],
  }), 'utf8')

  const removedSome = clearSuppressedFailures(['pkg-a'])
  assert.equal(removedSome, 1)
  let left = JSON.parse(readFileSync(failuresFile, 'utf8')).entries.map((e) => e.key)
  assert.ok(!left.includes('pkg-a@1.0.1'))
  assert.ok(left.includes('load!pkg-a@1.0.1'))
  assert.ok(left.includes('@scope/pkg-c@3.0.0'))

  // 清全部抑制但保留 load!
  const removedAll = clearSuppressedFailures()
  assert.equal(removedAll, 2)
  left = JSON.parse(readFileSync(failuresFile, 'utf8')).entries.map((e) => e.key)
  assert.deepEqual(left, ['load!pkg-a@1.0.1'])
  console.log('OK check-batch-retry')
} finally {
  rmSync(home, { recursive: true, force: true })
}
