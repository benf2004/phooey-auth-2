import s from 'libsodium-wrappers-sumo'
import { backupContext, backupCount } from './shared-core.js'
import { validate, maxFile } from './portable.js'
const enc = new TextEncoder(),
  dec = new TextDecoder('utf-8', { fatal: true })
const base = (x) => s.to_base64(x, s.base64_variants.ORIGINAL)
const bytes = (x) => s.from_base64(x, s.base64_variants.ORIGINAL)
const format = 'phooey-encrypted',
  version = 2,
  suite = 'argon2id13-m65536-t3-p1+secretstream'
function derive(password, salt) {
  const input = enc.encode(password)
  try {
    return s.crypto_pwhash(32, input, salt, 3, 67108864, s.crypto_pwhash_ALG_ARGON2ID13)
  } finally {
    input.fill(0)
  }
}
const tag = () => s.crypto_secretstream_xchacha20poly1305_TAG_FINAL
export async function pack(entries, vaultId, password) {
  if ([...password].length < 12) throw Error('Use at least 12 characters.')
  await s.ready
  const salt = s.randombytes_buf(16)
  const envelope = { format, version, suite, backupId: crypto.randomUUID(), vaultId, salt: base(salt) }
  const clear = enc.encode(
    JSON.stringify(validate(entries.map((e) => ({ ...e, domains: e.domains ?? [] })))),
  )
  let key
  try {
    if (clear.length > 1499983) throw Error('This backup exceeds the file size limit.')
    if (backupCount(clear) !== entries.length) throw Error()
    const ad = backupContext({ ...envelope, header: '', box: '' })
    key = derive(password, salt)
    const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(key)
    const box = base(s.crypto_secretstream_xchacha20poly1305_push(state, clear, ad, tag()))
    if (box.length > 2000000) throw Error('This backup exceeds the file size limit.')
    return JSON.stringify({ ...envelope, header: base(header), box })
  } finally {
    key?.fill(0)
    clear.fill(0)
  }
}
export async function unpack(text, password, options = {}) {
  await s.ready
  let key = options.key,
    message
  try {
    if (typeof text !== 'string' || text.length > maxFile) throw Error()
    const ad = backupContext(text)
    const p = JSON.parse(text)
    const salt = bytes(p.salt),
      header = bytes(p.header),
      box = bytes(p.box)
    key ??= derive(password, salt)
    const state = s.crypto_secretstream_xchacha20poly1305_init_pull(header, key)
    const data = s.crypto_secretstream_xchacha20poly1305_pull(state, box, ad)
    message = data?.message
    if (!message || data.tag !== tag()) throw Error()
    const count = backupCount(message)
    const entries = validate(JSON.parse(dec.decode(message)))
    if (entries.length !== count) throw Error()
    options.onKey?.(key)
    return entries
  } catch {
    throw Error('Cannot open this backup. Check the file version and password.')
  } finally {
    key?.fill(0)
    message?.fill(0)
  }
}
