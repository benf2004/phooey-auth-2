import s from 'libsodium-wrappers-sumo'
import { keyContext } from './shared-core.js'
const invalid = () => Error('Cannot verify access to this vault.')
const context = (p, purpose, slot) =>
  keyContext([purpose, p.owner, p.vault, String(p.epoch), p.publicKey, p.salt, ...slot])
const isLegacy = (value) => typeof value === 'string' && /^[A-Za-z0-9+/]{96}$/.test(value)
const modern = /^k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048]$/
export function currentKeys(p) {
  if (isLegacy(p.master) && isLegacy(p.auth)) return false
  if (
    typeof p.master !== 'string' ||
    !modern.test(p.master) ||
    typeof p.auth !== 'string' ||
    p.auth.length !== 405 ||
    p.auth[202] !== '.' ||
    !modern.test(p.auth.slice(0, 202)) ||
    !modern.test(p.auth.slice(203))
  )
    throw invalid()
  return true
}
export function protectKey(p, purpose, value, wrapping, ...slot) {
  const prefix = context(p, purpose, slot)
  if (prefix.length !== 77 || value.length !== 32 || wrapping.length !== 32) throw invalid()
  const plain = new Uint8Array(109)
  plain.set(prefix)
  plain.set(value, 77)
  try {
    const out = new Uint8Array(149)
    const nonce = s.randombytes_buf(24)
    out.set(nonce)
    out.set(s.crypto_secretbox_easy(plain, nonce, wrapping), 24)
    return 'k1.' + s.to_base64(out, s.base64_variants.URLSAFE_NO_PADDING)
  } finally {
    plain.fill(0)
  }
}
export function revealKey(p, purpose, encoded, wrapping, ...slot) {
  const local = purpose === 'local-master' || purpose === 'local-auth'
  const current = local || currentKeys(p)
  if (wrapping.length !== 32) throw invalid()
  const old = !current && isLegacy(encoded)
  if (typeof encoded !== 'string' || (!old && !modern.test(encoded))) throw invalid()
  const box = old
    ? s.from_base64(encoded, s.base64_variants.ORIGINAL)
    : s.from_base64(encoded.slice(3), s.base64_variants.URLSAFE_NO_PADDING)
  let plain
  try {
    plain = s.crypto_secretbox_open_easy(box.subarray(24), box.subarray(0, 24), wrapping)
    if (old && plain.length === 32) return plain.slice()
    if (plain.length !== 109 || !s.memcmp(plain.subarray(0, 77), context(p, purpose, slot)))
      throw invalid()
    return plain.slice(77)
  } catch {
    throw invalid()
  } finally {
    plain?.fill(0)
  }
}
export const passwordMaster = (p, pass) => revealKey(p, 'password', p.master, pass)
export const dataKey = (p, master) =>
  revealKey(p, 'auth', currentKeys(p) ? p.auth.slice(0, 202) : p.auth, master)
export const storedSigningKey = (p, master) => revealKey(p, 'signing', p.auth.slice(203), master)
