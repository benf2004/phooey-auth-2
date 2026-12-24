import { tag, digestBox } from '../src/wire.ts'
import { responseKeys, openReply } from '../src/receipt.ts'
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
  password = 'sample test account 123'
const { testCode, handle } = await api.call('signup/send', { email })
assert.ok(testCode, 'Local mailbox must be enabled.')
const verified = await api.call('signup/verify', { email, handle, code: testCode })
const a = await api.signup(email, verified, password)
console.log('created')
await assert.rejects(api.login(email, 'incorrect password'))
const b = await api.login(email, password)
const data = [{ ...entry({ issuer: 'Test', account: '', seed: 'JBSWY3DPEHPK3PXP' }), domains: [] }]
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
const original = a.cloud.p
const originalTag = tag(original)
const conditional = { 'If-None-Match': originalTag }
const unchanged = await vault(a, 304, conditional)
assert.equal(unchanged.headers.get('ETag'), originalTag)
assert.equal(unchanged.headers.get('X-Vault-Digest'), await digestBox(original.box))
assert.equal(await api.refresh(a, original, true), null)
await vault(a, 401, { ...conditional, 'X-CSRF': '0'.repeat(64) })
const metadata = await api.call('vault/access', {}, a.cloud)
assert.equal(metadata.digest, await digestBox(original.box))
assert.equal(metadata.access.vault, original.vault)
assert(!Object.hasOwn(metadata.access, 'box'))
assert.equal((await api.call('security', {}, a.cloud)).epoch, original.epoch)
const op = api.stage(a, data)
const proposal = JSON.parse(op.snapshot)
const integrity = {
  'X-Vault-Digest': await digestBox(proposal.box),
  'X-Vault-Epoch': String(proposal.epoch),
}
const controls = { ...integrity, 'If-Match': originalTag }
await vault(a, 428, integrity, op)
await vault(a, 412, { ...controls, 'If-Match': tag(proposal) }, op)
await vault(a, 412, { ...controls, 'X-Vault-Epoch': '2' }, op)
await vault(a, 422, { ...controls, 'X-Vault-Digest': '0'.repeat(64) }, op)
await vault(a, 400, controls, { ...op, verifier: 'unused' })
await vault(a, 304, conditional)

a.cloud.p = await api.push(a, op)
a.entries = data
const changed = await vault(b, 200, conditional)
assert.equal(changed.headers.get('ETag'), tag(proposal))
const body = await changed.json()
assert.equal(body.digest, integrity['X-Vault-Digest'])
assert.deepEqual(body.snapshot, proposal)
await vault(a, 304, { 'If-None-Match': tag(proposal) })
await vault(a, 422, { ...controls, 'X-Vault-Digest': '0'.repeat(64) }, op)
await vault(a, 403, controls, { ...op, signature: 'A'.repeat(88) })
console.log(
  'Authorized conditional GET, access metadata, unique request IDs, epoch, write preconditions, digest, signature and replay checks passed.',
)

assert.equal((await api.push(a, op)).version, 2)
await assert.rejects(api.push(b, api.stage(b, [])), { status: 412 })
const next = await api.refresh(b)
assert.equal(next.entries[0].issuer, 'Test')
console.log('verified concurrent CAS and retry')
const priorCode = (await api.prepareRecovery(a)).code
const { slot, code } = await api.prepareRecovery(a)
assert.match(code, /^PHOOEY2(-[A-F0-9]{8}){26}$/)
assert.equal(api.parseCode(code.toLowerCase().replaceAll('-', ' ')).owner, a.cloud.p.owner)
assert.throws(
  () => api.parseCode(code.slice(0, -1) + (code.endsWith('B') ? 'A' : 'B')),
  /Check your recovery code/,
)
await assert.rejects(api.activate(a.cloud, priorCode), { status: 409 })
console.log('Checked PHOOEY2 checksum, generation and replacement of a pending code.')
await assert.rejects(api.recover(code, password))
await api.activate(a.cloud, code)
await assert.rejects(api.activate(a.cloud, code), { status: 409 })
await api.prepareRecovery(a)
const canceled = await api.reserve(code, password)
assert.equal((await api.recoveryStatus(canceled, true)).status, 'canceled')
await assert.rejects(api.finishRecovery(canceled, password), { status: 409 })
const journal = await api.reserve(code, 'changed using recovery')
assert.equal((await api.recoveryStatus(journal)).status, 'pending')
await assert.rejects(api.finishRecovery(journal, password))
const cookieName = '__Host-pa-reset-' + journal.request.operation
const browserCookie = cookies.get(cookieName)
cookies.delete(cookieName)
await assert.rejects(api.finishRecovery(journal, 'changed using recovery'), { status: 401 })
cookies.set(cookieName, browserCookie)
const wrongReceiver = await responseKeys()
await assert.rejects(
  api.call('recovery/commit', { ...journal.request, responseKey: wrongReceiver.responseKey }),
  { status: 409 },
)
assert.equal((await api.recoveryStatus(journal)).status, 'pending')
const envelope = await api.call('recovery/commit', journal.request)
assert.deepEqual(Object.keys(envelope), ['sealed'])
assert.deepEqual(Object.keys(envelope.sealed).sort(), ['ct', 'enc'])
assert.ok(!JSON.stringify(journal.request).includes(journal.privateKey))
const decrypt = (key, digest, box) => openReply(key, journal.request.responseKey, digest, box)
await assert.rejects(decrypt(wrongReceiver.privateKey, journal.digest, envelope.sealed))
await assert.rejects(decrypt(journal.privateKey, 'other operation', envelope.sealed))
await assert.rejects(
  decrypt(journal.privateKey, journal.digest, { ...envelope.sealed, ct: envelope.sealed.ct.slice(4) }),
)
const opened = await decrypt(journal.privateKey, journal.digest, envelope.sealed)
assert.ok(opened.session && opened.csrf && !opened.token)
const originalCookie = cookies.get('__Host-pa-' + opened.session)
assert.ok(originalCookie)
cookies.delete('__Host-pa-' + opened.session)
const lost = await api.finishRecovery(journal, 'changed using recovery')
assert.equal(cookies.get('__Host-pa-' + opened.session), originalCookie)
console.log(
  'Verified HPKE receipt, one-time response key, proof binding and identical HttpOnly session reissue',
)
assert.equal((await api.recoveryStatus(journal, true)).status, 'committed')
const reset = await api.finishRecovery(journal, 'changed using recovery')
assert.equal(lost.cloud.session, reset.cloud.session)
await assert.rejects(api.call('recovery/commit', { ...journal.request, salt: '99' }), { status: 409 })
console.log('verified interrupted recovery, cancellation, immutable replay and same session')
assert.equal(reset.entries.length, 1)
await assert.rejects(api.recover(code, password))
await assert.rejects(api.refresh(b))
await vault(b, 401, { 'If-None-Match': tag(reset.cloud.p) })
console.log('Revoked session refused before conditional read.')
await assert.rejects(api.login(email, password))
const count = (await api.call('sessions', {}, reset.cloud)).sessions.length
await assert.rejects(
  api.stagePassword(reset, 'incorrect password', 'new test password 123'),
  /current password/,
)
assert.equal((await api.call('sessions', {}, reset.cloud)).sessions.length, count)
const abandoned = await api.stagePassword(reset, 'changed using recovery', 'uncommitted password')
assert.equal((await api.passwordStatus(abandoned, true)).status, 'canceled')
await assert.rejects(api.finishPassword(abandoned, 'uncommitted password'), { status: 409 })
const staged = await api.stagePassword(reset, 'changed using recovery', 'new test password 123')
assert.equal((await api.passwordStatus(staged)).status, 'pending')
assert.ok(!JSON.stringify(staged).includes('new test password 123'))
assert.ok(!JSON.stringify(staged).includes('changed using recovery'))
const managed = global.fetch
let firstChange,
  attemptsAtChange = 0
global.fetch = async (path, args) => {
  if (path !== '/v1/security/password') return managed(path, args)
  const reply = await managed(path, args)
  assert.equal(reply.status, 200)
  if (++attemptsAtChange === 1) {
    firstChange = args.body
    throw new TypeError('Simulated lost reply')
  }
  assert.equal(args.body, firstChange)
  return reply
}
const updated = await api.finishPassword(staged, 'new test password 123')
assert.equal((await api.passwordStatus(staged, true)).status, 'committed')
global.fetch = managed
assert.equal(attemptsAtChange, 2)
assert.equal(updated.cloud.until, reset.cloud.until)
assert.equal(updated.cloud.session, reset.cloud.session)
assert.equal((await api.call('sessions', {}, updated.cloud)).sessions.length, 1)
await assert.rejects(api.call('security/password', { ...staged.request, salt: 'ff' }, updated.cloud), {
  status: 409,
})
console.log(
  'Checked SRP reauthentication, unchanged expiry, lost password response and rejection of changed replay.',
)
assert.equal(updated.entries.length, 1)
assert.equal((await api.login(email, 'new test password 123')).entries[0].seed, data[0].seed)
console.log('verified rotation, revocation, recovery and new login')
const email2 = crypto.randomUUID() + '@example.test'
const challenge = await api.call('signup/send', { email: email2 })
const wrong = challenge.testCode === '654321' ? '123456' : '654321'
const solve = ({ handle, testCode }) =>
  api.call('signup/verify', { email: email2, handle, code: testCode })
for (let i = 0; i < 5; i++)
  await assert.rejects(solve({ ...challenge, testCode: wrong }), { status: 401 })
await assert.rejects(solve(challenge), { status: 401 })
const registration = await solve(await api.call('signup/send', { email: email2 }))
const attempts = await Promise.allSettled([
  api.signup(email2, registration, password),
  api.signup(email2, registration, password),
])
assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1)
const other = attempts.find((x) => x.status === 'fulfilled').value
await assert.rejects(api.call('vault/read', {}, { ...other.cloud, route: a.cloud.route }), {
  status: 401,
})
await assert.rejects(api.activate(other.cloud, code))
assert.equal((await api.refresh(other)).entries.length, 0)
console.log('Verified exhausted PIN, simultaneous signup, separate sessions and profile isolation')
const link = await api.call('login/link/request', { email: email2 })
const [route, key] = new URL(link.testLink).hash.slice(1).split('.')
const pending = await api.call('login/link/redeem', { route, key })
assert.deepEqual(pending, { email: email2 })
await assert.rejects(api.call('login/link/redeem', { route, key }), { status: 401 })
console.log('One-time email link selects only the account and cannot reopen the vault')
const ticket = { session: other.cloud.session, route: other.cloud.route, revoke: other.cloud.revoke }
assert.equal(ticket.revoke.length, 64)
assert.notEqual(ticket.revoke, other.cloud.csrf)
await assert.rejects(api.call('vault/read', ticket), { status: 401 })
await assert.rejects(api.call('logout/pending', { ...ticket, revoke: '0'.repeat(64) }), { status: 403 })
assert.equal((await api.refresh(other)).entries.length, 0)
await api.call('logout/pending', ticket)
await api.call('logout/pending', ticket)
await assert.rejects(api.refresh(other), { status: 401 })
console.log('Revocation-only ticket cannot read, revoke another session or create access')
