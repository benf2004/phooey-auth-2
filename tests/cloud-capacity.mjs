import * as api from '../src/cloud.js'
import { entry } from '../src/core.js'
import { encodeRecord } from '../src/shared-core.js'
import { maxPacked } from '../src/snapshot-wire.ts'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const origin = 'http://127.0.0.1:8796'
assert.equal(process.env.PA_INTEGRATION, '1', 'Use the in-memory integration Worker.')
const network = globalThis.fetch,
  jar = new Map()
globalThis.fetch = async (path, options) => {
  const r = await network(origin + path, {
    ...options,
    headers: {
      ...options.headers,
      Origin: origin,
      Cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
    },
  })
  for (const line of r.headers.getSetCookie()) {
    const [k, v] = line.split(';')[0].split('=')
    jar.set(k, v)
  }
  return r
}
const email = crypto.randomUUID() + '@example.test'
const { testCode, handle } = await api.call('signup/send', { email })
const grant = await api.call('signup/verify', { email, handle, code: testCode })
const session = await api.signup(email, grant, 'only for tests 123')
const vault = session.cloud.p.vault
const rows = Array.from({ length: 3000 }, (_, i) => ({
  ...entry({
    issuer: 'Vault ' + i,
    account: '',
    seed: 'JBSWY3DPEHPK3PXP',
    algorithm: ['SHA1', 'SHA256', 'SHA512'][i % 3],
    digits: 6 + (i % 3),
    period: i % 2 ? 15 : 120,
  }),
  domains: i % 2 ? ['auth.example.test'] : [],
  favorite: i % 2 === 0,
  modifiedAt: 1735603200123 + i,
}))
// First entry stays short for the native byte-overflow check. Fill the rest
// with ASCII characters until a single extra byte would exceed the cap.
let free = maxPacked - 4
for (const item of rows) free -= 45 + encodeRecord(vault, item).length
assert.ok(free > 0)
for (const item of rows.slice(1)) {
  const n = Math.min(free, 200)
  item.account = 'x'.repeat(n)
  free -= n
}
assert.equal(free, 0)
const update = api.stage(session, rows)
const proposed = JSON.parse(update.snapshot)
assert.equal(proposed.box.length, 2000000)
assert.equal(Buffer.from(proposed.box, 'base64').length, 1500000)
assert.equal(update.snapshot.includes(rows[0].seed), false)
assert.equal(update.snapshot.includes(rows[0].issuer), false)
assert.throws(() => api.stage(session, [{ ...rows[0], account: 'x' }, ...rows.slice(1)]), /size limit/)
assert.throws(() => api.stage(session, [...rows, { ...rows[0], id: crypto.randomUUID() }]), /3,000/)
assert.throws(() => api.stage(session, [...rows.slice(1), rows[1]]))
assert.equal(session.cloud.p.version, 1)
session.cloud.p = await api.push(session, update)
assert.equal((await api.push(session, update)).version, 2)
assert.equal(await api.refresh(session, session.cloud.p, true), null)
execFileSync(process.env.SWIFT_CLOUD_CHECK, [email, '--capacity'], {
  stdio: ['ignore', 'inherit', 'inherit'],
})
const fresh = await api.refresh(session)
assert.equal(fresh.snapshot.version, 3)
assert.equal(Buffer.from(fresh.snapshot.box, 'base64').length, 1500000)
assert.equal(fresh.entries.length, 3000)
rows[2999].issuer = 'Phone 2999'
for (const [i, row] of rows.entries()) {
  const actual = fresh.entries[i]
  assert.ok(
    Object.keys(row).every((k) => JSON.stringify(row[k]) === JSON.stringify(actual[k])),
    'Unexpected field in row ' + i,
  )
}
console.log(
  'Web → Worker → Swift → Worker → web passed with 3,000 records at 1,500,000 bytes both ways. Duplicate replay, conditional read and overflow checks passed.',
)
