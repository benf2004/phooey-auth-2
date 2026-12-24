import {
  currentKeys,
  protectKey,
  revealKey,
  passwordMaster,
  dataKey,
  storedSigningKey,
} from './key-envelopes.js'
import { wireJSON } from './wire-json.ts'
import { follows } from './snapshot-wire.ts'
import { requireNewPassword } from './password-policy.js'
import { responseKeys, replyDigest, openReply } from './receipt.ts'
import s from 'libsodium-wrappers-sumo'
import { argon2id } from 'hash-wasm'
import { SRPParameters, SRPRoutines, SRPClientSession, createVerifierAndSalt } from 'tssrp6a'
import { encrypt, decrypt } from './snapshot.js'

const snapshotText = (p) => JSON.stringify(p, Object.keys(p).sort())
const srp = new SRPRoutines(new SRPParameters())
const text = new TextEncoder()
const base = (bytes) => s.to_base64(bytes, s.base64_variants.ORIGINAL)
const bytes = (str) => s.from_base64(str, s.base64_variants.ORIGINAL)
const random = (size) => s.randombytes_buf(size)
const hex = (n) => n.toString(16)
const num = (word) => {
  if (!/^[a-f0-9]{1,512}$/.test(word)) throw Error('Invalid login response.')
  return BigInt('0x' + word)
}
async function derive(password, salt) {
  if (salt.length !== 16) throw Error('Invalid vault settings.')
  return argon2id({
    password,
    salt,
    memorySize: 65536,
    parallelism: 4,
    iterations: 3,
    hashLength: 32,
    outputType: 'binary',
  })
}
async function expand(key, label) {
  const baseKey = await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(32),
        info: text.encode('phooey-auth-v1/' + label),
      },
      baseKey,
      256,
    ),
  )
}
async function signingKey(p, master) {
  return currentKeys(p) ? storedSigningKey(p, master) : expand(master, 'signing')
}
function erase({ key, master, signing } = {}) {
  key?.fill(0)
  master?.fill(0)
  signing?.fill(0)
}
async function unseal(p, master) {
  const keys = { p, master }
  try {
    keys.key = dataKey(p, master)
    keys.signing = await signingKey(p, master)
    return keys
  } catch (error) {
    erase(keys)
    throw error
  }
}
function signature(seed, ...fields) {
  const pair = s.crypto_sign_seed_keypair(seed)
  try {
    return base(s.crypto_sign_detached(text.encode(JSON.stringify(fields)), pair.privateKey))
  } finally {
    pair.privateKey.fill(0)
  }
}
function pub(seed) {
  const pair = s.crypto_sign_seed_keypair(seed)
  pair.privateKey.fill(0)
  return base(pair.publicKey)
}
import { call, readChanges } from './transport.ts'
export { call }
async function credentials(owner, password, entries = [], prior, operation = crypto.randomUUID()) {
  await s.ready
  requireNewPassword(password)
  const salt = random(16),
    pass = await derive(password, salt),
    master = random(32),
    key = random(32)
  const signing = random(32)
  let login
  try {
    login = await expand(pass, 'srp-login')
    const { s: saltSRP, v } = await createVerifierAndSalt(srp, owner, base(login), 32)
    const p = {
      owner,
      vault: prior?.vault ?? crypto.randomUUID(),
      epoch: (prior?.epoch ?? 0) + 1,
      version: (prior?.version ?? 0) + 1,
      salt: base(salt),
      master: '',
      auth: '',
      publicKey: pub(signing),
    }
    p.master = protectKey(p, 'password', master, pass)
    p.auth = protectKey(p, 'auth', key, master) + '.' + protectKey(p, 'signing', signing, master)
    const check = passwordMaster(p, pass)
    try {
      if (!s.memcmp(check, master)) throw Error('Couldn’t verify password access.')
    } finally {
      check.fill(0)
    }
    p.box = encrypt(p, entries, key, master, signing, operation)
    const input = { snapshot: snapshotText(p), salt: hex(saltSRP), verifier: hex(v) }
    return { input, key, master, signing, p }
  } catch (error) {
    erase({ key, master, signing })
    throw error
  } finally {
    login?.fill(0)
    pass.fill(0)
  }
}
function state(email, route, resp, keys) {
  try {
    const { snapshot: p, session, csrf, until } = resp
    if (!p || p.publicKey !== pub(keys.signing) || !follows(p, keys.p))
      throw Error('Invalid vault identity.')
    const entries = decrypt(p, keys.key, keys.master)
    const cloud = {
      route,
      session,
      csrf,
      until,
      revoke: resp.revoke,
      p,
      master: keys.master,
      signing: keys.signing,
      email,
    }
    return { profile: { id: p.vault, name: email }, cloud, key: keys.key, entries }
  } catch (error) {
    erase(keys)
    throw error
  }
}
export async function signup(email, verified, password) {
  const keys = await credentials(verified.owner, password),
    d = keys.input
  try {
    const signatureValue = signature(
      keys.signing,
      'signup/complete',
      verified.grant,
      d.salt,
      d.verifier,
      d.snapshot,
    )
    const resp = await call('signup/complete', {
      email,
      grant: verified.grant,
      ...d,
      signature: signatureValue,
    })
    return state(email, verified.route, resp, keys)
  } catch (error) {
    erase(keys)
    throw error
  }
}
export async function login(email, password, current = () => true) {
  await s.ready
  const start = await call('login/start', { email })
  const pass = await derive(password, bytes(start.kdf)),
    secret = await expand(pass, 'srp-login')
  try {
    const step = await new SRPClientSession(srp).step1(start.owner, base(secret))
    const proof = await step.step2(num(start.salt), num(start.B))
    if (!current())
      throw Object.assign(Error('This profile was locked. Sign in again.'), { locked: true })
    const resp = await call('login/finish', {
      route: start.route,
      handle: start.handle,
      A: hex(proof.A),
      M1: hex(proof.M1),
    })
    await proof.step3(num(resp.M2))
    const p = resp.snapshot
    if (p.owner !== start.owner || p.salt !== start.kdf) throw Error('Unexpected account.')
    return state(email, start.route, resp, await unseal(p, passwordMaster(p, pass)))
  } finally {
    pass.fill(0)
    secret.fill(0)
  }
}
export async function checkPassword(session, password) {
  const c = session.cloud,
    pass = await derive(password, bytes(c.p.salt))
  try {
    const check = passwordMaster(c.p, pass)
    try {
      if (!s.memcmp(check, c.master)) throw Error()
    } finally {
      check.fill(0)
    }
  } catch {
    throw Error('Check your vault password.')
  } finally {
    pass.fill(0)
  }
}
export function stage(session, entries, baseSnapshot = session.cloud.p) {
  const c = session.cloud
  const p = { ...baseSnapshot, version: baseSnapshot.version + 1 }
  const operation = crypto.randomUUID()
  p.box = encrypt(p, entries, session.key, c.master, c.signing, operation)
  const snapshot = snapshotText(p)
  return { operation, snapshot, signature: signature(c.signing, 'vault/write', operation, snapshot) }
}
export async function push(session, operation) {
  const { snapshot, signature, operation: id } = operation
  const result = await call('vault/write', { snapshot, signature, operation: id }, session.cloud)
  const p = wireJSON(operation.snapshot)
  if (p.version !== result.version) throw Error('Unexpected version.')
  return p
}
export async function refresh(session, reviewed = session.cloud.p, conditional = false) {
  const c = session.cloud
  const remote = conditional ? await readChanges(c, reviewed) : await call('vault/read', {}, c)
  if (!remote) return null
  const { snapshot } = remote
  if (!follows(snapshot, c.p) || !follows(snapshot, reviewed)) throw Error('Reopen the vault.')
  return { snapshot, entries: decrypt(snapshot, session.key, c.master) }
}
// PHOOEY2 uses fixed-width fields and a transcription checksum. Authority
// comes from the two signatures and the single-use server challenge.
function checksum(payload) {
  return s.to_hex(s.crypto_hash_sha256(text.encode('PHOOEY2-' + payload))).slice(0, 8)
}
function recoveryCode(c, id, generation, secret) {
  const payload = (
    c.route +
    c.p.owner.replaceAll('-', '') +
    id.replaceAll('-', '') +
    generation.toString(16).padStart(8, '0') +
    s.to_hex(secret)
  ).toLowerCase()
  if (!/^[0-9a-f]{200}$/.test(payload)) throw Error('Invalid recovery identity.')
  return 'PHOOEY2-' + (payload + checksum(payload)).toUpperCase().match(/.{8}/g).join('-')
}
async function recoveryChallenge(c, intent) {
  const version = String(c.p.version)
  const { nonce, revision } = await call('security/recovery-challenge', { intent, version }, c)
  if (
    !/^[a-f0-9]{64}$/.test(nonce) ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision >= 0xffffffff
  )
    throw Error('Invalid challenge.')
  return { version, revision: String(revision), nonce }
}
export async function prepareRecovery(session, current = () => true) {
  const c = session.cloud,
    id = crypto.randomUUID()
  const challenge = await recoveryChallenge(c, 'prepare')
  const generation = Number(challenge.revision) + 1
  const secret = random(32)
  const signing = await expand(secret, 'recover-proof')
  try {
    const slot = JSON.stringify({ id, publicKey: pub(signing), generation })
    const code = recoveryCode(c, id, generation, secret)
    const path = 'recovery/prepare'
    const fields = [path, c.session, challenge.version, challenge.revision, challenge.nonce, slot]
    if (!current()) throw Error('Reopen recovery to try again.')
    await call(path, { slot, ...challenge, signature: signature(c.signing, ...fields) }, c)
    return { slot, code }
  } finally {
    signing.fill(0)
    secret.fill(0)
  }
}
export function parseCode(code) {
  const bad = Error('Check your recovery code.')
  if (typeof code !== 'string' || code.length > 512) throw bad
  // Read the early development build's PA1 files only.
  if (code.trim().startsWith('PA1.')) {
    const [prefix, route, id, word, extra] = code.trim().split('.')
    if (
      prefix !== 'PA1' ||
      extra !== undefined ||
      !/^[a-f0-9]{64}$/.test(route) ||
      !/^[0-9a-f-]{36}$/i.test(id) ||
      !/^[A-Za-z0-9_-]{43}$/.test(word)
    )
      throw bad
    const secret = s.from_base64(word, s.base64_variants.URLSAFE_NO_PADDING)
    if (secret.length !== 32) throw bad
    return { route, id, secret, generation: 1 }
  }
  const clean = code.trim().toLowerCase().replace(/[\s-]/g, '')
  if (!/^phooey2[0-9a-f]{208}$/.test(clean)) throw bad
  const body = clean.slice(7, 207)
  if (checksum(body) !== clean.slice(-8)) throw bad
  const generation = parseInt(body.slice(128, 136), 16)
  if (!generation) throw bad
  const uuid = (v) =>
    [v.slice(0, 8), v.slice(8, 12), v.slice(12, 16), v.slice(16, 20), v.slice(20)].join('-')
  return {
    route: body.slice(0, 64),
    owner: uuid(body.slice(64, 96)),
    id: uuid(body.slice(96, 128)),
    generation,
    secret: s.from_hex(body.slice(136)),
  }
}
export async function activate(c, code, current = () => true) {
  const { route, id, secret, owner, generation } = parseCode(code)
  if (route !== c.route || (owner && owner !== c.p.owner.toLowerCase())) {
    secret.fill(0)
    throw Error('Check the profile for this code.')
  }
  const wrapKey = await expand(secret, 'recover-wrap'),
    signing = await expand(secret, 'recover-proof')
  try {
    if (!current()) throw Error('Reopen recovery to try again.')
    const challenge = await recoveryChallenge(c, 'activate')
    if (!current()) throw Error('Reopen recovery to try again.')
    const slot = JSON.stringify({
      id,
      generation,
      publicKey: pub(signing),
      wrapped: protectKey(c.p, 'recovery', c.master, wrapKey, id, String(generation)),
    })
    const path = 'recovery/activate'
    const fields = [path, c.session, challenge.version, challenge.revision, challenge.nonce, slot]
    await call(
      path,
      {
        slot,
        ...challenge,
        signature: signature(c.signing, ...fields),
        proof: signature(signing, ...fields),
      },
      c,
    )
  } finally {
    secret.fill(0)
    wrapKey.fill(0)
    signing.fill(0)
  }
}
export async function reserve(
  code,
  newPassword,
  pending = async () => false,
  selected = {},
  current = () => true,
) {
  requireNewPassword(newPassword)
  await s.ready
  const { route, id: slot, secret, owner, generation } = parseCode(code)
  let old, keys, wrapKey, signing
  try {
    wrapKey = await expand(secret, 'recover-wrap')
    signing = await expand(secret, 'recover-proof')
    const { responseKey, privateKey } = await responseKeys()
    const operation = crypto.randomUUID(),
      capability = token(),
      cap = s.to_hex(s.crypto_hash_sha256(text.encode(capability)))
    const mismatch = 'That code belongs to a different profile. Switch profiles and try again.'
    if (owner && selected.owner && selected.owner.toLowerCase() !== owner) throw Error(mismatch)
    if (!current()) throw Error('Reopen recovery to try again.')
    const { nonce } = await call('recovery/start', { route, slot })
    if (!current()) throw Error('Reopen recovery to try again.')
    const proof = signature(
      signing,
      'recovery/prove',
      route,
      slot,
      String(generation),
      nonce,
      operation,
      cap,
      responseKey,
    )
    const {
      snapshot: p,
      revision: revisionNumber,
      wrapped,
      email,
    } = await call('recovery/prove', {
      route,
      slot,
      generation: String(generation),
      nonce,
      proof,
      operation,
      cap,
      responseKey,
    })
    if (owner && p.owner.toLowerCase() !== owner) throw Error('Check the profile for this code.')
    if ((selected.email && selected.email !== email) || (selected.owner && selected.owner !== p.owner))
      throw Error(mismatch)
    if (await pending(p.vault)) throw Error('Sync or export your pending edits before recovery.')
    if (!current()) throw Error('Reopen recovery to try again.')
    old = await unseal(p, revealKey(p, 'recovery', wrapped, wrapKey, slot, String(generation)))
    if (p.publicKey !== pub(old.signing)) throw Error('Invalid recovery record.')
    const entries = decrypt(p, old.key, old.master)
    old.key.fill(0)
    old.master.fill(0)
    keys = await credentials(p.owner, newPassword, entries, p, operation)
    const d = keys.input
    const fields = [d.salt, d.verifier, d.snapshot]
    const revision = String(revisionNumber)
    const input = [
      'recovery/commit',
      route,
      slot,
      operation,
      cap,
      responseKey,
      nonce,
      revision,
      ...fields,
    ]
    const request = {
      ...d,
      slot,
      route,
      operation,
      capability,
      responseKey,
      nonce,
      revision,
      proof: signature(signing, ...input),
      signature: signature(old.signing, ...input),
      replacement: signature(keys.signing, 'replacement', ...fields),
    }
    return { email, request, privateKey, digest: await replyDigest(JSON.stringify(input), request) }
  } finally {
    erase(old)
    erase(keys)
    secret.fill(0)
    wrapKey?.fill(0)
    signing?.fill(0)
  }
}
export async function recoveryStatus({ request: { route, operation, capability } }, cancel = false) {
  return call(cancel ? 'recovery/cancel' : 'recovery/status', { route, operation, capability })
}
export async function finishRecovery(
  { email, request, privateKey, digest },
  password,
  current = () => true,
) {
  await s.ready
  const p = wireJSON(request.snapshot),
    pass = await derive(password, bytes(p.salt))
  let master
  try {
    master = passwordMaster(p, pass)
  } catch {
    throw Error('Enter the new password chosen for this reset.')
  } finally {
    pass.fill(0)
  }
  const { key, signing } = await unseal(p, master)
  try {
    if (!current()) throw Error('Reopen recovery to continue.')
    const reply = await call('recovery/commit', request)
    const result = await openReply(privateKey, request.responseKey, digest, reply.sealed)
    if (result.token || !result.session || !result.csrf || result.until <= Date.now())
      throw Error('Check the recovery reply.')
    const { snapshot } = await call('vault/read', {}, { ...result, route: request.route })
    if (!follows(snapshot, p)) throw Error('Sign in with your new password.')
    return state(email, request.route, { ...result, snapshot }, { p, key, signing, master })
  } catch (error) {
    key.fill(0)
    signing.fill(0)
    master.fill(0)
    throw error
  }
}
export async function recover(code, password) {
  return finishRecovery(await reserve(code, password), password)
}
export async function reauthenticate(c, password, stillOpen = () => true) {
  const check = () => {
    if (!stillOpen()) throw Error('Reopen account security to continue.')
  }
  check()
  const start = await call('security/reauth/start', {}, c)
  check()
  if (start.owner !== c.p.owner || start.kdf !== c.p.salt) throw Error('Check the current profile.')
  const pass = await derive(password, bytes(start.kdf))
  const secret = await expand(pass, 'srp-login')
  try {
    const step = await new SRPClientSession(srp).step1(start.owner, base(secret))
    const proof = await step.step2(num(start.salt), num(start.B))
    check()
    const result = await call(
      'security/reauth/finish',
      { handle: start.handle, A: hex(proof.A), M1: hex(proof.M1) },
      c,
    )
    await proof.step3(num(result.M2))
    check()
    if (
      result.until !== c.until ||
      result.epoch !== c.p.epoch ||
      result.version !== c.p.version ||
      !Number.isSafeInteger(result.revision)
    )
      throw Error('Sync this profile first.')
    return String(result.revision)
  } catch (error) {
    if (error.status === 403) throw Error('Check your current password.')
    throw error
  } finally {
    pass.fill(0)
    secret.fill(0)
  }
}
export async function stagePassword(session, current, password, stillOpen = () => true) {
  requireNewPassword(password)
  const c = session.cloud
  const revision = await reauthenticate(c, current, stillOpen)
  if (!stillOpen() || session.pending) throw Error('Sync this profile first.')
  const { responseKey, privateKey } = await responseKeys()
  const operation = crypto.randomUUID(),
    capability = token(),
    cap = s.to_hex(s.crypto_hash_sha256(text.encode(capability)))
  if (!stillOpen() || session.pending) throw Error('Reopen this profile.')
  const { nonce } = await call(
    'security/password/reserve',
    { operation, revision, cap, responseKey, version: String(c.p.version), epoch: String(c.p.epoch) },
    c,
  )
  if (!stillOpen()) throw Error('Reopen this profile.')
  const keys = await credentials(c.p.owner, password, session.entries, c.p, operation)
  try {
    const d = keys.input
    const fields = [d.salt, d.verifier, d.snapshot]
    const input = [
      'security/password',
      c.session,
      operation,
      revision,
      cap,
      responseKey,
      nonce,
      ...fields,
    ]
    const request = {
      ...d,
      operation,
      revision,
      capability,
      responseKey,
      nonce,
      signature: signature(c.signing, ...input),
      replacement: signature(keys.signing, 'replacement', ...fields),
    }
    const { session: id, csrf, route, until, email } = c
    return {
      email,
      auth: { session: id, csrf, route, until },
      request,
      privateKey,
      digest: await replyDigest(JSON.stringify(input), request),
    }
  } finally {
    keys.master.fill(0)
    keys.key.fill(0)
    keys.signing.fill(0)
  }
}
export function passwordStatus({ auth: { route }, request: { operation, capability } }, cancel = false) {
  return call('security/password/' + (cancel ? 'cancel' : 'status'), { route, operation, capability })
}
export async function finishPassword(record, password, stillOpen = () => true) {
  await s.ready
  const { auth, request, privateKey, email, digest } = record
  const p = wireJSON(request.snapshot)
  const pass = await derive(password, bytes(p.salt))
  let master
  try {
    master = passwordMaster(p, pass)
  } catch {
    throw Error('Enter the new password chosen for this change.')
  } finally {
    pass.fill(0)
  }
  const { key, signing } = await unseal(p, master)
  try {
    if (!stillOpen()) throw Error('Reopen this profile.')
    let reply
    try {
      reply = await call('security/password', request, auth)
    } catch (e) {
      if (!stillOpen() || (e.status && e.status < 500)) throw e
      reply = await call('security/password', request, auth)
    }
    const r = await openReply(privateKey, request.responseKey, digest, reply.sealed)
    if (
      r.status !== 'committed' ||
      r.token ||
      r.session !== auth.session ||
      r.until !== auth.until ||
      r.version !== p.version ||
      r.epoch !== p.epoch ||
      r.until <= Date.now()
    )
      throw Error('Reopen this profile.')
    const { snapshot, revoke } = await call('vault/read', {}, auth)
    if (!follows(snapshot, p)) throw Error('Reopen this profile.')
    return state(email, auth.route, { ...auth, snapshot, revoke }, { p, master, key, signing })
  } catch (e) {
    key.fill(0)
    master.fill(0)
    signing.fill(0)
    throw e
  }
}
export function pendingEntries(session, op) {
  const p = wireJSON(op.snapshot)
  if (
    p.owner !== session.cloud.p.owner ||
    p.epoch !== session.cloud.p.epoch ||
    p.vault !== session.cloud.p.vault ||
    p.publicKey !== pub(session.cloud.signing)
  )
    throw Error('Unlock the previous snapshot with its original password.')
  return decrypt(p, session.key, session.cloud.master, op.operation)
}
export function combine(before, latest, local) {
  const map = (items) => new Map(items.map((e) => [e.id, e]))
  const [base, remote, mine] = [before, latest, local].map(map)
  const comparable = (e) =>
    e && [e.issuer, e.account, e.seed, e.algorithm, e.digits, e.period, e.favorite, e.domains]
  const equal = (a, b) => JSON.stringify(comparable(a)) === JSON.stringify(comparable(b))
  const entries = [],
    issues = []
  for (const id of new Set([...base.keys(), ...remote.keys(), ...mine.keys()])) {
    const was = base.get(id),
      left = mine.get(id),
      right = remote.get(id)
    if (equal(left, right) || equal(was, right)) {
      if (left) entries.push(left)
      continue
    }
    if (equal(was, left)) {
      if (right) entries.push(right)
      continue
    }
    issues.push({ left, right })
  }
  return { entries, issues }
}

const token = () => s.to_hex(random(32))
function tabLabel({ profile, access }) {
  return 'tab/' + profile + '/' + access
}
async function sealResume(c, handle, share, scope) {
  const part = token(),
    k = await expand(bytesFromHex(part + share), tabLabel(scope))
  let capsule
  try {
    capsule = protectKey(c.p, 'tab', c.master, k, c.route, c.session, handle, String(c.until))
  } finally {
    k.fill(0)
  }
  return JSON.stringify({
    session: c.session,
    csrf: c.csrf,
    route: c.route,
    until: c.until,
    handle,
    part,
    capsule,
  })
}
function bytesFromHex(hex) {
  if (!/^[a-f0-9]{128}$/.test(hex)) throw Error('Invalid session.')
  return s.from_hex(hex)
}
export async function saveResume(session) {
  const next = token()
  const result = await call('session/seal', { next }, session.cloud)
  return sealResume(session.cloud, next, result.share, session.lease)
}
export async function loadResume(data) {
  await s.ready
  const c = { route: data.route, session: data.session, csrf: data.csrf },
    nonce = token()
  const result = await call('session/resume', { handle: data.handle, next: nonce }, c)
  if (result.until !== data.until || result.until <= Date.now()) throw Error('Expired.')
  const r = await call('vault/read', {}, c),
    p = r.snapshot
  const k = await expand(bytesFromHex(data.part + result.previous), tabLabel(data))
  let master
  try {
    master = revealKey(p, 'tab', data.capsule, k, c.route, c.session, data.handle, String(result.until))
  } finally {
    k.fill(0)
  }
  const keys = await unseal(p, master)
  try {
    const next = state(r.email, c.route, { ...r, ...c, until: result.until }, keys)
    return { next, sealed: await sealResume(next.cloud, nonce, result.share, data) }
  } catch (error) {
    erase(keys)
    throw error
  }
}
export async function offline(email, p, password) {
  await s.ready
  const pass = await derive(password, bytes(p.salt))
  try {
    const keys = await unseal(p, passwordMaster(p, pass))
    const next = state(email, '', { snapshot: p, until: Date.now() + 900000 }, keys)
    next.offline = true
    next.disconnected = true
    return next
  } catch {
    throw Error('Check the password for the saved copy.')
  } finally {
    pass.fill(0)
  }
}
