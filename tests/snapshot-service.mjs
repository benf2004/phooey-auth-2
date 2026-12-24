import sodium from 'libsodium-wrappers-sumo'
import { tag, digestBox } from '../src/wire.ts'
import { stage, call, signup, refresh, push } from '../src/cloud.js'
import { entry } from '../src/core.js'
import assert from 'node:assert/strict'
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
  password = 'sample test account 123'
const { testCode, handle } = await call('signup/send', { email })
assert.ok(testCode, 'Local mailbox must be enabled.')
const verified = await call('signup/verify', { email, handle, code: testCode })
const a = await signup(email, verified, password)

const data = [{ ...entry({ issuer: 'Example', seed: 'JBSWY3DPEHPK3PXP', account: '' }), domains: [] }]
const op = stage(a, data)
const proposal = JSON.parse(op.snapshot)
const controls = { 'If-Match': tag(a.cloud.p), 'X-Vault-Epoch': String(proposal.epoch) }
const requestIds = new Set()
async function vault(client, status, headers = {}, write) {
  const response = await global.fetch('/v1/vault', {
    method: write ? 'PUT' : 'GET',
    headers: {
      'X-Phooey-Route': client.cloud.route,
      'X-Phooey-Session': client.cloud.session,
      'X-CSRF': client.cloud.csrf,
      ...(write ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: write ? JSON.stringify(write) : undefined,
  })
  assert.equal(response.status, status)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
  const request = response.headers.get('X-Request-ID')
  assert.match(request, /^[a-f0-9-]{36}$/)
  assert(!requestIds.has(request))
  requestIds.add(request)
  if (status === 304) assert.equal(await response.text(), '')
  return response
}
// The signed request and the persistent proof are distinct. Issue valid
// requests for invalid test records and confirm no write becomes visible.
const provisional = sodium.crypto_sign_seed_keypair(a.cloud.signing)
try {
  const mismatch = async (box, operation = op.operation) => {
    const snapshot = JSON.stringify({ ...proposal, box })
    const signed = new TextEncoder().encode(JSON.stringify(['vault/write', operation, snapshot]))
    const signature = Buffer.from(sodium.crypto_sign_detached(signed, provisional.privateKey)).toString(
      'base64',
    )
    await vault(
      a,
      403,
      { ...controls, 'X-Vault-Digest': await digestBox(box) },
      { snapshot, operation, signature },
    )
  }
  await mismatch(proposal.box, crypto.randomUUID())
  const altered = Buffer.from(proposal.box, 'base64')
  altered[44] ^= 1
  await mismatch(altered.toString('base64'))
  await mismatch(Buffer.alloc(41, 4).toString('base64'))
} finally {
  provisional.privateKey.fill(0)
}
console.log('Independent stored proof, operation matching and signed-format downgrade checks passed.')

await vault(a, 304, { 'If-None-Match': tag(a.cloud.p) })
assert.equal((await push(a, op)).version, 2)
assert.equal((await refresh(a)).entries.length, 1)
console.log('Only the valid snapshot reached the next revision.')
