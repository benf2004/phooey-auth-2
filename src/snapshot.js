import s from 'libsodium-wrappers-sumo'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { validate } from './portable.js'
import { parseRecord, encodeRecord, snapshotScope } from './shared-core.js'
import { envelope, prefix, fields, headerBytes, maxPacked, signedMessage } from './snapshot-wire.ts'

const text = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const invalid = () => Error('Cannot verify this snapshot. Your saved copy is unchanged.')
const full = () => Error('This vault exceeds its encrypted size limit. Your saved copy is unchanged.')
const base = (data) => s.to_base64(data, s.base64_variants.ORIGINAL)
const bytes = (str) => s.from_base64(str, s.base64_variants.ORIGINAL)
function collectionKey(master) {
  if (master.length !== 32) throw invalid()
  return hkdf(
    sha256,
    master,
    new Uint8Array(32),
    text.encode('phooey-auth-v1/snapshot-collection-v2'),
    32,
  )
}
function seal(data, ad, key) {
  const { state, header } = s.crypto_secretstream_xchacha20poly1305_init_push(key)
  const result = s.crypto_secretstream_xchacha20poly1305_push(
    state,
    data,
    ad,
    s.crypto_secretstream_xchacha20poly1305_TAG_FINAL,
  )
  const body = new Uint8Array(header.length + result.length)
  body.set(header)
  body.set(result, header.length)
  return body
}
function open(box, ad, key) {
  if (box.length < 41) throw invalid()
  const state = s.crypto_secretstream_xchacha20poly1305_init_pull(box.subarray(0, 24), key)
  const result = s.crypto_secretstream_xchacha20poly1305_pull(state, box.subarray(24), ad)
  if (!result || result.tag !== s.crypto_secretstream_xchacha20poly1305_TAG_FINAL) {
    result?.message?.fill(0)
    throw invalid()
  }
  return result.message
}
export function encrypt(p, entries, key, master, signing, operation) {
  if (entries.length > 3000)
    throw Error('A vault can hold up to 3,000 accounts. Your saved copy is unchanged.')
  const ad = snapshotScope(fields(p, operation))
  const parts = []
  let length = 4
  for (const row of validate(entries)) {
    const plain = encodeRecord(p.vault, row)
    try {
      length += plain.length + 45
      if (length > maxPacked) throw full()
      parts.push(seal(plain, ad, key))
    } finally {
      plain.fill(0)
    }
  }
  const packed = new Uint8Array(length)
  const view = new DataView(packed.buffer)
  view.setUint32(0, parts.length)
  let pos = 4
  for (const part of parts) {
    view.setUint32(pos, part.length)
    packed.set(part, pos + 4)
    pos += 4 + part.length
  }
  const outer = collectionKey(master)
  const pair = s.crypto_sign_seed_keypair(signing)
  try {
    if (base(pair.publicKey) !== p.publicKey) throw invalid()
    const body = seal(packed, ad, outer)
    const raw = new Uint8Array(headerBytes + body.length)
    raw.set(prefix(operation))
    const message = signedMessage(ad, raw.length, s.crypto_hash_sha256(body))
    raw.set(s.crypto_sign_detached(message, pair.privateKey), 44)
    raw.set(body, headerBytes)
    return base(raw)
  } finally {
    pair.privateKey.fill(0)
    outer.fill(0)
    packed.fill(0)
  }
}
export function decrypt(p, key, master, expectedOperation) {
  if (typeof p.box !== 'string' || p.box.length > 2000000) throw invalid()
  const raw = bytes(p.box)
  if (base(raw) !== p.box) throw invalid()
  const meta = envelope(raw)
  let ad, packed
  if (meta) {
    if (expectedOperation && meta.operation !== expectedOperation) throw invalid()
    ad = snapshotScope(fields(p, meta.operation))
    const message = signedMessage(ad, raw.length, s.crypto_hash_sha256(meta.ciphertext))
    if (!s.crypto_sign_verify_detached(meta.signature, message, bytes(p.publicKey))) throw invalid()
    const outer = collectionKey(master)
    try {
      packed = open(meta.ciphertext, ad, outer)
    } finally {
      outer.fill(0)
    }
  } else {
    // Read only the authenticated format produced by the earlier development preview.
    ad = text.encode(
      JSON.stringify(['phooey-cloud-1', p.owner, p.vault, p.version, p.epoch, p.publicKey]),
    )
    packed = open(raw, ad, key)
  }
  try {
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength)
    const count = meta ? view.getUint32(0) : undefined
    if (count > 3000) throw invalid()
    const result = []
    for (let pos = meta ? 4 : 0; pos < packed.length;) {
      if (packed.length - pos < 4 || result.length >= 3000) throw invalid()
      const n = view.getUint32(pos)
      pos += 4
      if (n < 41 || n > packed.length - pos) throw invalid()
      const decrypted = open(packed.subarray(pos, pos + n), ad, key)
      try {
        if (meta) {
          const { vault, row } = parseRecord(decrypted)
          if (vault !== p.vault) throw invalid()
          result.push(row)
        } else result.push(JSON.parse(decoder.decode(decrypted)))
      } finally {
        decrypted.fill(0)
      }
      pos += n
    }
    if (meta && result.length !== count) throw invalid()
    return validate(result)
  } finally {
    packed.fill(0)
  }
}
