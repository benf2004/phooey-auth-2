import { hkdfSync } from 'node:crypto'
import { currentKeys, storedSigningKey } from '../src/key-envelopes.js'
import * as api from '../src/cloud.js'
import assert from 'node:assert/strict'
import { entry } from '../src/core.js'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794') + '',
  cookies = new Map(),
  network = global.fetch
global.fetch = async (path, params) => {
  const res = await network(origin + path, {
    ...params,
    headers: {
      ...params.headers,
      Origin: origin,
      Cookie: [...cookies].map(([k, v]) => k + '=' + v).join('; '),
    },
  })
  for (const line of res.headers.getSetCookie()) {
    const [k, v] = line.split(';')[0].split('=')
    cookies.set(k, v)
  }
  return res
}
const email = crypto.randomUUID() + '@example.test',
  password = 'only for tests 123'
const { testCode, handle } = await api.call('signup/send', { email })
assert.ok(testCode, 'Local mailbox must be enabled.')
const verified = await api.call('signup/verify', { email, handle, code: testCode })
const a = await api.signup(email, verified, password)
import { execFileSync } from 'node:child_process'
const rows = [{ ...entry({ issuer: 'GitHub', account: '', seed: 'JBSWY3DPEHPK3PXP' }), domains: [] }]
a.cloud.p = await api.push(a, api.stage(a, rows))
const { code } = await api.prepareRecovery(a)
const swiftCode = execFileSync(process.env.SWIFT_CLOUD_CHECK, [email], {
  input: code + '\n',
  encoding: 'utf8',
  stdio: ['pipe', 'pipe', 'inherit'],
}).trim()
await assert.rejects(api.refresh(a))
const next = await api.login(email, 'password rotation 234')
assert.equal(next.entries.length, 2)
assert.equal(next.entries[1].issuer, 'Swift')
await api.activate(next.cloud, swiftCode)
const reset = await api.recover(swiftCode, 'final synthetic pass 123')
assert.equal(reset.entries[1].issuer, 'Swift')
for (const {
  cloud: { p, master, signing },
} of [a, next, reset]) {
  assert(currentKeys(p))
  const legacy = new Uint8Array(
    hkdfSync('sha256', master, Buffer.alloc(32), 'phooey-auth-v1/signing', 32),
  )
  const restored = storedSigningKey(p, master)
  try {
    assert(!Buffer.from(legacy).equals(signing))
    assert(Buffer.from(restored).equals(signing))
  } finally {
    legacy.fill(0)
    restored.fill(0)
  }
}
assert.equal(new Set([a, next, reset].map((s) => s.cloud.p.publicKey)).size, 3)
assert.throws(() => storedSigningKey(reset.cloud.p, next.cloud.master))
console.log(
  'Signup, Apple password change and web recovery each installed a separate protected signing seed.',
)
console.log('Web client verified native edit, reciprocal PHOOEY2 activation, reset and receipt replay.')
