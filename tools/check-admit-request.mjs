#!/usr/bin/env node
// Регрессия 0.9.28: reflect.get('connection') возвращает traceable-прокси cordis.
// Чтение `authentication` через прокси из scope без inject этого сервиса бросает
// `cannot get property "connection.authentication" without inject` — admit()
// внутри читает this.authentication, поэтому вызов с this=прокси всегда падал
// и плагин отдавал 503 на каждый запрос, хотя хост запрос пропускал.
// Запуск: node tools/check-admit-request.mjs
import assert from 'node:assert/strict'
import { admitRequest } from '../index.js'

const ORIGINAL = Symbol.for('cordis.original')

// Прокси с cordis-поведением: .authentication через прокси бросает, cordis.original -> target,
// методы привязаны к прокси (как traceable-обёртка), поэтому this внутри admit — прокси.
function traced(target) {
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop === ORIGINAL) return t
      if (prop === 'authentication') throw new Error('cannot get property "connection.authentication" without inject')
      const v = Reflect.get(t, prop, t)
      return typeof v === 'function' ? v.bind(proxy) : v
    },
  })
  return proxy
}

function fakeRes() {
  return {
    status: null,
    body: null,
    writeHead(status) { this.status = status },
    end(body) { this.body = body },
  }
}

const scopeOf = (connection) => ({ reflect: { get: (key) => (key === 'connection' ? connection : undefined) } })

const target = {
  authentication: {
    authenticate(req) {
      return req?.authOk ? { peer: { principal: { kind: 'owner' } } } : { rejection: 401 }
    },
  },
  admit(req) { return this.authentication.authenticate(req) },
}
const proxied = traced(target)

// 1. Прокси + допуск: раньше падало в 503, теперь admit доходит до authenticate.
{
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(proxied), { authOk: true }, res), false, 'допущенный запрос не отклоняется')
  assert.equal(res.status, null, 'ответ не писан при допуске')
}
// 2. Прокси + отказ: статус от authenticate, а не 503 от падения.
{
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(proxied), { authOk: false }, res), true)
  assert.equal(res.status, 401)
  assert.match(String(res.body), /unauthorized/)
}
// 3. Без прокси (старые/иные хосты): поведение неизменно.
{
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(target), { authOk: true }, res), false)
  assert.equal(res.status, null)
}
// 4. Старого образца хост: только requestRejection, через прокси. Метод читает
// this.authentication, поэтому без unwrap ветка падает в 503 — откат ловится.
{
  const oldTarget = {
    authentication: { ok: (req) => req?.authOk === true },
    requestRejection(req) { return this.authentication.ok(req) ? undefined : 403 },
  }
  const old = traced(oldTarget)
  const okRes = fakeRes()
  assert.equal(admitRequest(scopeOf(old), { authOk: true }, okRes), false)
  const badRes = fakeRes()
  assert.equal(admitRequest(scopeOf(old), { authOk: false }, badRes), true)
  assert.equal(badRes.status, 403)
}
// 5. Сервиса connection нет вообще: отказ 503, как раньше.
{
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(undefined), { authOk: true }, res), true)
  assert.equal(res.status, 503)
}
// 6. cordis.original есть, но admit/requestRejection на нём нет: отказ 503, не допуск.
{
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(traced({})), { authOk: true }, res), true)
  assert.equal(res.status, 503)
}
// 7. Геттер cordis.original бросает: propOf глотает, fallback на сам объект, методов нет — 503.
{
  const evil = {}
  Object.defineProperty(evil, ORIGINAL, { get() { throw new Error('nope') } })
  const res = fakeRes()
  assert.equal(admitRequest(scopeOf(evil), { authOk: true }, res), true)
  assert.equal(res.status, 503)
}

console.log('OK admit-request')
