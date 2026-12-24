import type { SnapshotWire } from './api.generated.ts'
export const marker = new Uint8Array([80, 72, 79, 79, 69, 89, 2, 1])
export const headerBytes = 108
export const maxCiphertext = 1_500_000
export const maxPacked = maxCiphertext - headerBytes - 41
const invalid = () => Error('Cannot verify this snapshot. Your saved copy is unchanged.')
export function prefix(operation: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(operation)) throw invalid()
  const bytes = new Uint8Array(44)
  bytes.set(marker)
  bytes.set(new TextEncoder().encode(operation), 8)
  return bytes
}
export function fields(p: SnapshotWire, operation: string) {
  return [
    p.owner,
    p.vault,
    String(p.version),
    String(p.epoch),
    p.publicKey,
    p.salt,
    p.master,
    p.auth,
    operation,
  ]
}
export function envelope(raw: Uint8Array<ArrayBuffer>) {
  if (raw.length < 41 || raw.length > maxCiphertext) throw invalid()
  if (!marker.subarray(0, 6).every((b, i) => raw[i] === b)) return null
  if (raw.length < headerBytes + 45 || !marker.every((b, i) => raw[i] === b)) throw invalid()
  const operation = new TextDecoder('utf-8', { fatal: true }).decode(raw.subarray(8, 44))
  if (!prefix(operation).every((b, i) => b === raw[i])) throw invalid()
  return { operation, signature: raw.subarray(44, headerBytes), ciphertext: raw.subarray(headerBytes) }
}
export function signedMessage(ad: Uint8Array, length: number, digest: Uint8Array) {
  if (digest.length !== 32 || length > maxCiphertext || length < headerBytes + 45) throw invalid()
  const bytes = new Uint8Array(ad.length + 36)
  bytes.set(ad)
  new DataView(bytes.buffer).setUint32(ad.length, length)
  bytes.set(digest, ad.length + 4)
  return bytes
}

export function follows(next: SnapshotWire, prior: SnapshotWire, allowRotation = false) {
  if (
    next.owner !== prior.owner ||
    next.vault !== prior.vault ||
    next.version < prior.version ||
    !Number.isSafeInteger(next.version) ||
    !Number.isSafeInteger(next.epoch)
  )
    return false
  if (prior.master.startsWith('k1.') && !next.master.startsWith('k1.')) return false
  if (prior.box.startsWith('UEhPT0VZ') && !next.box.startsWith('UEhPT0VZ')) return false
  if (next.epoch !== prior.epoch)
    return allowRotation && next.epoch > prior.epoch && next.version > prior.version
  if (next.version === prior.version && next.box !== prior.box) return false
  return (
    next.master === prior.master &&
    next.auth === prior.auth &&
    next.salt === prior.salt &&
    next.publicKey === prior.publicKey
  )
}
