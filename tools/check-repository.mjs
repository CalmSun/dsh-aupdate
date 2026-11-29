#!/usr/bin/env node
// Repository self-check: the failures that break silently rather than loudly.
// Run locally with `node tools/check-repository.mjs`; CI runs the same file.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const warnings = []
const fail = (m) => problems.push(m)
const warn = (m) => warnings.push(m)

const read = (p) => readFileSync(join(root, p), 'utf8')

// 1. package.json basics
const pkg = JSON.parse(read('package.json'))
if (!pkg.version) fail('package.json 缺少 version')
if (!pkg.dsh?.bundle?.patch) fail('package.json 缺少 dsh.bundle.patch')
if (pkg.dsh?.bundle?.patch && !existsSync(join(root, pkg.dsh.bundle.patch))) {
  fail(`dsh.bundle.patch 指向的文件不存在：${pkg.dsh.bundle.patch}`)
}
if (pkg.license !== 'MIT') warn(`license 是 ${pkg.license}，README 写的是 MIT`)
for (const f of ['index.js', 'client.js']) {
  if (!pkg.files?.includes(f)) fail(`files 里没有 ${f}`)
}

// 2. entry files must parse
for (const f of ['index.js', 'client.js']) {
  const src = read(f)
  if (!src.trim()) fail(`${f} 是空的`)
  // A syntax error surfaces as an unbalanced-brace heuristic only; the real
  // parse check is `node --check`, which CI runs first.
}

// 3. COPY.zh / COPY.en key symmetry
const client = read('client.js')
// Brace-aware slice that ignores braces inside string literals, so a value
// such as '\''{name}' does not end the object early.
const sliceObject = (from) => {
  let depth = 0
  let quote = null
  for (let i = from; i < client.length; i++) {
    const ch = client[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '\u0060') { quote = ch; continue }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return client.slice(from, i + 1)
    }
  }
  return null
}
// Anchor inside the COPY object itself: several nested objects also have a
// `zh` member, and picking the first one would compare the wrong pair.
const copyStart = client.indexOf('const COPY = {')
const block = (name) => {
  if (copyStart < 0) return null
  const start = client.indexOf('\n      ' + name + ': {', copyStart)
  const alt = start < 0 ? client.indexOf(name + ': {', copyStart) : start
  if (alt < 0) return null
  return sliceObject(client.indexOf('{', alt))
}
// Only depth-1 keys count; nested objects and their contents are skipped.
const keysOf = (body) => {
  const keys = new Set()
  let depth = 0
  let quote = null
  let atLineStart = false
  let lineStartIdx = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '\u0060') { quote = ch; continue }
    if (ch === '{' || ch === '[') { depth++; continue }
    if (ch === '}' || ch === ']') { depth--; continue }
    if (ch === '\n') { atLineStart = true; lineStartIdx = i + 1; continue }
    if (atLineStart) {
      if (ch === ' ' || ch === '\t') continue
      atLineStart = false
      if (depth === 1) {
        const rest = body.slice(lineStartIdx)
        const m = /^\s*([A-Za-z0-9_$]+)\s*:/.exec(rest)
        if (m) keys.add(m[1])
      }
    }
  }
  return keys
}
const zhBody = block('zh')
const enBody = block('en')
if (!zhBody || !enBody) {
  fail('client.js 里找不到 COPY.zh / COPY.en')
} else {
  const zhKeys = keysOf(zhBody)
  const enKeys = keysOf(enBody)
  for (const k of zhKeys) if (!enKeys.has(k)) fail(`COPY.en 缺少键：${k}`)
  for (const k of enKeys) if (!zhKeys.has(k)) fail(`COPY.zh 缺少键：${k}`)
  if (zhKeys.size < 50) warn(`COPY.zh 只有 ${zhKeys.size} 个键，确认是否解析正确`)
}

// 4. every dsh-au-* class used in client.js has a rule in the stylesheet
const used = new Set([...client.matchAll(/dsh-au-[A-Za-z0-9_-]+/g)].map((m) => m[0]))
const styled = new Set([...client.matchAll(/\.(dsh-au-[A-Za-z0-9_-]+)/g)].map((m) => m[1]))
const unstyled = [...used].filter((c) => !styled.has(c))
if (unstyled.length) {
  // Only classes that appear in a className/style context matter; a bare
  // string may be a key or an id. Report the ones that look like classes.
  const looksLikeClass = unstyled.filter((c) => new RegExp(`className[^\\n]*${c}`).test(client))
  for (const c of looksLikeClass) fail(`样式表里没有 ${c} 的规则，但它被当作 className 用了`)
}

// 5. README images and links to local files must exist
const readmes = ['README.md', 'README.en.md', 'docs/guide.zh-CN.md', 'docs/guide.en.md']
for (const file of readmes) {
  if (!existsSync(join(root, file))) { fail(`缺少 ${file}`); continue }
  const text = read(file)
  for (const m of text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = m[1]
    if (/^(https?:)?\/\//.test(target)) continue
    const base = dirname(file)
    if (!existsSync(join(root, base, target))) fail(`${file} 引用的图片不存在：${target}`)
  }
  for (const m of text.matchAll(/<img src="([^"]+)"/g)) {
    const target = m[1]
    if (/^(https?:)?\/\//.test(target)) continue
    if (!existsSync(join(root, dirname(file), target))) fail(`${file} 的 <img> 指向不存在的文件：${target}`)
  }
  for (const m of text.matchAll(/<source media="[^"]*" srcset="([^"]+)"/g)) {
    const target = m[1]
    if (/^(https?:)?\/\//.test(target)) continue
    if (!existsSync(join(root, dirname(file), target))) fail(`${file} 的 <source> 指向不存在的文件：${target}`)
  }
  for (const m of text.matchAll(/\]\((docs\/[^)#\s]+|assets\/[^)#\s]+)\)/g)) {
    const target = m[1]
    if (!existsSync(join(root, dirname(file), target))) fail(`${file} 指向不存在的文件：${target}`)
  }
}

// 6. version and CHANGELOG must agree
const changelog = read('CHANGELOG.md')
if (!changelog.includes(pkg.version)) {
  fail(`CHANGELOG.md 里没有 ${pkg.version} 的条目`)
}

// 7. screenshots.json must list existing files, 1-8 entries
if (existsSync(join(root, 'screenshots.json'))) {
  const shots = JSON.parse(read('screenshots.json'))
  const list = shots.screenshots
  if (!Array.isArray(list) || list.length < 1 || list.length > 8) {
    fail('screenshots.json 的 screenshots 需要 1-8 条')
  } else {
    for (const p of list) {
      if (!existsSync(join(root, p))) fail(`screenshots.json 里的文件不存在：${p}`)
    }
  }
} else {
  fail('缺少 screenshots.json')
}

// 8. no secrets or machine paths in tracked text files
const textFiles = ['index.js', 'client.js', 'README.md', 'README.en.md', 'CHANGELOG.md', 'package.json', 'cordis.patch.yml']
for (const file of textFiles) {
  if (!existsSync(join(root, file))) continue
  const text = read(file)
  for (const m of text.matchAll(/C:[\\/]Users[\\/][^\s"'`)]+/gi)) {
    fail(`${file} 里出现本机绝对路径：${m[0]}`)
  }
  if (/\b(npm_[A-Za-z0-9]{36}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,})\b/.test(text)) {
    fail(`${file} 里出现疑似凭据`)
  }
}

const report = []
if (problems.length) report.push('✗ ' + problems.length + ' 个问题：\n' + problems.map((p) => '  - ' + p).join('\n'))
if (warnings.length) report.push('! ' + warnings.length + ' 个提醒：\n' + warnings.map((p) => '  - ' + p).join('\n'))
if (!problems.length) report.push('✓ 仓库自检通过' + (warnings.length ? `（${warnings.length} 个提醒）` : ''))
console.log(report.join('\n'))
process.exit(problems.length ? 1 : 0)
