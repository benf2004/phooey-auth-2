// Use temporary databases and the real built Worker. The historical copy only
// ever runs with cloud access suspended. No external delivery or test routes.
import { cp, mkdtempDisposable, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { worker } from './worker-runtime.mjs'
import * as api from '../src/cloud.js'
import { pack, unpack } from '../src/backup.js'
import { entry, generate } from '../src/core.js'

const key = () => randomBytes(32).toString('hex')
const bindings = { ROUTE_KEY: key(), LIMIT_KEY: key(), LOCAL_PREVIEW: '1' }
await using state = await mkdtempDisposable(join(tmpdir(), 'phooey-drill-'))
const current = join(state.path, 'current'),
  isolated = join(state.path, 'isolated')
const origin = 'http://127.0.0.1'
const original = globalThis.fetch
let runtime
async function start(database, mode) {
  assert(database === current || mode !== 'active')
  runtime = worker({ ...bindings, SERVICE_MODE: mode }, database)
}
async function stop() {
  await runtime.dispose()
  runtime = null
}
// Check the stopped databases without enabling the historical Worker.
async function sessionIds(root) {
  const files = await readdir(root, { recursive: true })
  for (const file of files.filter((f) => f.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(root, file), { readOnly: true })
    try {
      if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kv'").get()) continue
      const row = db.prepare("SELECT value FROM kv WHERE name='sessions'").get()
      if (row)
        return JSON.parse(row.value)
          .map((s) => s.id)
          .sort()
    } finally {
      db.close()
    }
  }
  throw Error('Missing session table in disposable database')
}
const jar = new Map()
globalThis.fetch = async (path, params) => {
  const r = await runtime.dispatchFetch(origin + path, {
    method: params.method,
    body: params.body,
    headers: { ...params.headers, origin, Cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') },
  })
  for (const value of r.headers.getSetCookie()) {
    const [k, v] = value.split(';')[0].split('=')
    jar.set(k, v)
  }
  return r
}
try {
  await start(current, 'active')
  const email = 'incident@example.test',
    password = 'Just for this test 24'
  const { testCode: code, handle } = await api.call('signup/send', { email })
  const verified = await api.call('signup/verify', { email, handle, code })
  const account = await api.signup(email, verified, password)
  const revoked = await api.login(email, password)
  const item = entry({ issuer: 'Synthetic', account: '', seed: 'JBSWY3DPEHPK3PXP' })
  item.domains = []
  account.cloud.p = await api.push(account, api.stage(account, [item]))
  const pending = api.stage(account, [{ ...item, issuer: 'Pending' }])
  await stop()
  await cp(current, isolated, { recursive: true })
  await start(current, 'active')
  await api.call('sessions/revoke', { id: revoked.cloud.session }, account.cloud)
  await assert.rejects(api.refresh(revoked), { status: 401 })
  await stop()
  assert.deepEqual(await sessionIds(isolated), [account.cloud.session, revoked.cloud.session].sort())
  assert.deepEqual(await sessionIds(current), [account.cloud.session])
  for (const [db, mode] of [
    [current, 'paused'],
    [isolated, 'paused'],
    [isolated, 'incorrect'],
  ]) {
    await start(db, mode)
    await assert.rejects(api.call('signup/send', { email }), { status: 503 })
    await assert.rejects(api.login(email, password), { status: 503 })
    await assert.rejects(api.refresh(account), { status: 503 })
    await assert.rejects(api.refresh(revoked), { status: 503 })
    await assert.rejects(api.push(account, pending), { status: 503 })
    await assert.rejects(
      api.call('recovery/start', { slot: crypto.randomUUID(), route: account.cloud.route }),
      { status: 503 },
    )
    await stop()
  }
  const file = await pack([item], account.cloud.p.vault, password)
  const [restored] = await unpack(file, password)
  assert.equal(generate(restored, 59000), generate(item, 59000))
  await start(current, 'active')
  await assert.rejects(api.refresh(revoked), { status: 401 })
  assert.equal((await api.refresh(account)).entries[0].issuer, 'Synthetic')
  assert.equal((await api.push(account, pending)).version, 3)
  assert.equal((await api.push(account, pending)).version, 3)
  assert.equal((await api.refresh(account)).entries[0].issuer, 'Pending')
  console.log(
    'Pause and isolated historical-copy drill passed. Revocation survived, offline export reopened and the queued edit committed once.',
  )
} finally {
  globalThis.fetch = original
  if (runtime) await stop()
}
