// One independent HPKE receiver per operation. Only the public point travels
// to the Worker. Bind each one-shot reply to the exact authenticated request.
import { CipherSuite, DhkemP256HkdfSha256, HkdfSha256, Aes256Gcm } from '@hpke/core'
const suite = new CipherSuite({
  kem: new DhkemP256HkdfSha256(),
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm(),
})
const text = new TextEncoder()
const encode = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
function decode(value: string, length?: number) {
  if (typeof value !== 'string' || value.length > 4096) throw Error('Invalid receipt.')
  const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
  if ((length && bytes.length !== length) || encode(bytes.buffer) !== value)
    throw Error('Invalid receipt.')
  return bytes
}
const info = (digest: string) => text.encode('phooey.auth/receipt/hpke-v1/' + digest)
export async function responseKeys() {
  const pair = await suite.kem.generateKeyPair()
  const responseKey = encode(await suite.kem.serializePublicKey(pair.publicKey))
  const privateKey = encode(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  return { responseKey, privateKey }
}
export async function publicPoint(value: string) {
  return suite.kem.deserializePublicKey(decode(value, 65))
}
export async function sealReply(responseKey: string, digest: string, value: object) {
  const recipientPublicKey = await publicPoint(responseKey)
  const { enc, ct } = await suite.seal(
    { recipientPublicKey, info: info(digest) },
    text.encode(JSON.stringify(value)),
  )
  return { enc: encode(enc), ct: encode(ct) }
}
export async function openReply(
  privateKey: string,
  responseKey: string,
  digest: string,
  reply: { enc: string; ct: string },
) {
  const secret = await crypto.subtle.importKey(
    'pkcs8',
    decode(privateKey),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  )
  const recipientKey = { publicKey: await publicPoint(responseKey), privateKey: secret }
  const pt = await suite.open(
    { recipientKey, info: info(digest), enc: decode(reply.enc, 65) },
    decode(reply.ct),
  )
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(pt))
  } finally {
    new Uint8Array(pt).fill(0)
  }
}
export async function replyDigest(
  input: string,
  d: { signature: string; proof?: string; replacement: string },
) {
  const message = JSON.stringify([input, d.signature, d.proof ?? '', d.replacement])
  const hash = await crypto.subtle.digest('SHA-256', text.encode(message))
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
}
