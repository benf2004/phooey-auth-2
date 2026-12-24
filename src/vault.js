import { protectKey, revealKey } from './key-envelopes.js'
import { validate } from './portable.js'
import { requireNewPassword } from './password-policy.js'
// Local development envelope. Separate namespace from any future sync format.
import s from 'libsodium-wrappers-sumo'
import { argon2id } from 'hash-wasm'
const enc = new TextEncoder(),
  dec = new TextDecoder('utf-8', { fatal: true })
const bytes = (n) => crypto.getRandomValues(new Uint8Array(n))
const derive = (password, salt) =>
  argon2id({
    password,
    salt,
    parallelism: 4,
    memorySize: 65536,
    iterations: 3,
    hashLength: 32,
    outputType: 'binary',
  })
function scope(id) {
  return { owner: id, vault: id, epoch: 1, salt: '', publicKey: '' }
}
function unwrap(p, field, key) {
  const record = p[field]
  if (Object.hasOwn(p, 'keyId')) return revealKey(scope(p.id), 'local-' + field, record, key, p.keyId)
  return s.crypto_secretbox_open_easy(record.box, record.nonce, key)
}
function context(p) {
  return enc.encode(JSON.stringify(['phooey-local-preview-1', p.id, p.name, p.version]))
}
export async function create(name, password) {
  requireNewPassword(password)
  if (!name.trim()) throw Error('Choose a name and a password with 15 or more characters.')
  await s.ready
  const id = crypto.randomUUID(),
    salt = bytes(16),
    passwordKey = await derive(password, salt)
  const master = bytes(32),
    key = bytes(32)
  try {
    const keyId = crypto.randomUUID()
    const meta = {
      keyId,
      id,
      name: name.trim(),
      salt,
      version: 0,
      master: protectKey(scope(id), 'local-master', master, passwordKey, keyId),
      auth: protectKey(scope(id), 'local-auth', key, master, keyId),
    }
    return { profile: seal(meta, key, []), key, entries: [] }
  } catch (error) {
    key.fill(0)
    throw error
  } finally {
    s.memzero(master)
    s.memzero(passwordKey)
  }
}
// Early local previews omitted domains. Preserve that omission without granting
// any website access. Explicit nulls or malformed host lists still fail.
function localRows(entries) {
  if (!Array.isArray(entries) || entries.length > 3000) throw Error('Check this vault.')
  const rows = validate(entries.map((e) => ({ domains: [], ...e })))
  for (const [i, row] of rows.entries()) {
    if (!Object.hasOwn(entries[i], 'domains')) delete row.domains
  }
  return rows
}
function checkEnvelope(p) {
  const sized = (v, n) => v instanceof Uint8Array && v.length === n
  if (
    !p ||
    !Number.isSafeInteger(p.version) ||
    p.version < 1 ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    typeof p.id !== 'string' ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p.id) ||
    !sized(p.salt, 16) ||
    !sized(p.header, 24) ||
    !(p.box instanceof Uint8Array) ||
    p.box.length < 19 ||
    p.box.length > 1499917 ||
    !(Object.hasOwn(p, 'keyId')
      ? typeof p.keyId === 'string' &&
        p.keyId.length === 36 &&
        [p.master, p.auth].every((k) => typeof k === 'string' && k.length === 202 && k.startsWith('k1.'))
      : [p.master, p.auth].every((k) => sized(k?.nonce, 24) && sized(k?.box, 48)))
  )
    throw Error()
}
export function seal(previous, key, entries) {
  const p = { ...previous, version: previous.version + 1 }
  const clear = enc.encode(JSON.stringify(localRows(entries)))
  try {
    if (clear.length > 1499900 || entries.length > 3000)
      throw Error('This vault has reached its size limit.')
    const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(key)
    const box = s.crypto_secretstream_xchacha20poly1305_push(
      state,
      clear,
      context(p),
      s.crypto_secretstream_xchacha20poly1305_TAG_FINAL,
    )
    const profile = { ...p, header, box }
    checkEnvelope(profile)
    return profile
  } finally {
    s.memzero(clear)
  }
}
export async function open(profile, password) {
  await s.ready
  let master, key, clear, passwordKey
  try {
    checkEnvelope(profile)
    passwordKey = await derive(password, profile.salt)
    master = unwrap(profile, 'master', passwordKey)
    key = unwrap(profile, 'auth', master)
    const state = s.crypto_secretstream_xchacha20poly1305_init_pull(profile.header, key)
    const result = s.crypto_secretstream_xchacha20poly1305_pull(state, profile.box, context(profile))
    clear = result?.message
    if (!clear || result.tag !== s.crypto_secretstream_xchacha20poly1305_TAG_FINAL) throw Error()
    return { profile, key, entries: localRows(JSON.parse(dec.decode(clear))) }
  } catch {
    key?.fill(0)
    throw Error('Unable to open this vault. Check your password and try again.')
  } finally {
    master?.fill(0)
    passwordKey?.fill(0)
    clear?.fill(0)
  }
}
