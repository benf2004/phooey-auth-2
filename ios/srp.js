import { sha512 } from '@noble/hashes/sha2.js'
globalThis.window = globalThis
globalThis.crypto = {
  getRandomValues: (v) => {
    v.set(randomBytes(v.byteLength))
    return v
  },
  subtle: {
    digest: async (alg, data) => {
      if (alg !== 'SHA-512') throw Error()
      return sha512(new Uint8Array(data)).buffer
    },
  },
}
globalThis.TextEncoder = class {
  encode(s) {
    // This SRP boundary only accepts UUIDs and base64-derived secrets.
    if (!/^[\x20-\x7e]*$/.test(s)) throw Error()
    return Uint8Array.from(s, (x) => x.charCodeAt(0))
  }
}
const {
  SRPClientSession,
  SRPClientSessionStep2,
  SRPRoutines,
  SRPParameters,
  createVerifierAndSalt,
} = require('tssrp6a')
const routines = new SRPRoutines(new SRPParameters())
async function compute(op, a, b, c, d) {
  if (op === 'signup') {
    const { s, v } = await createVerifierAndSalt(routines, a, b, 32)
    return { salt: s.toString(16), verifier: v.toString(16) }
  }
  if (op === 'verify') {
    await SRPClientSessionStep2.fromState(routines, JSON.parse(a)).step3(BigInt('0x' + b))
    return { result: 'ok' }
  }
  const step = await new SRPClientSession(routines).step1(a, b)
  const proof = await step.step2(BigInt('0x' + c), BigInt('0x' + d))
  return proof.toJSON()
}
globalThis.run = (...args) => {
  compute(...args).then(
    (result) => (globalThis.output = result),
    () => (globalThis.failed = true),
  )
}
