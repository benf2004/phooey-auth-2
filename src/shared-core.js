import packaged from '../core/wasm.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const fail = () => Error('Unable to process this account. Check the file or reopen the app.')
let instance
function library() {
  if (!instance) {
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(packaged)
      : Uint8Array.from(atob(packaged), (ch) => ch.charCodeAt(0))
    const module = new WebAssembly.Module(bytes)
    const next = new WebAssembly.Instance(module).exports
    if (next.pa_version() !== 1) throw fail()
    instance = next
  }
  return instance
}

// The Rust call can grow memory. Always reacquire the view after returning.
// These short synchronous operations share no buffers between accounts.
function invoke(action, value) {
  const api = library()
  const input =
    action === 9 || action === 11
      ? value.slice()
      : encoder.encode(action === 2 || action === 7 ? value : JSON.stringify(value))
  const capacity = Math.max(input.length, action === 4 ? 16384 : action === 6 ? 256 : 8192)
  let ptr = 0
  try {
    ptr = api.pa_alloc(capacity)
    if (!ptr) throw fail()
    new Uint8Array(api.memory.buffer, ptr, input.length).set(input)
    const size = api.pa_invoke(action, ptr, input.length, capacity)
    if (!size || Math.abs(size) > capacity) throw fail()
    if (size > 0 && (action === 10 || action === 12 || action === 13))
      return new Uint8Array(api.memory.buffer, ptr, size).slice()
    const response = decoder.decode(new Uint8Array(api.memory.buffer, ptr, Math.abs(size)))
    if (size < 0) throw Error(response)
    return [3, 6, 7, 8].includes(action) ? response : JSON.parse(response)
  } finally {
    input.fill(0)
    if (ptr) api.pa_release(ptr, capacity)
  }
}
function fields({ issuer, account, seed, algorithm, digits, period }) {
  return { issuer, account, seed, algorithm, digits, period }
}
export const normalize = (row) => invoke(1, fields(row))
export const parseSetup = (link) => invoke(2, link)
export const exportSetup = (row) => invoke(3, fields(row))
export function plan(before, incoming) {
  const key = (row) => [row.issuer, row.account, row.seed]
  return invoke(4, [before.map(key), incoming.map(key)])
}
export const hostnames = (items) => invoke(5, items)
export function code({ seed, algorithm, period, digits }, seconds) {
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw Error('Check the device clock.')
  return invoke(6, { seed, algorithm, period, digits, seconds })
}

export function backupContext(value) {
  return encoder.encode(invoke(typeof value === 'string' ? 7 : 8, value))
}
export function backupCount(bytes) {
  return invoke(9, bytes)
}

export const encodeRecord = (vault, row) => invoke(10, { vault, row })
export const parseRecord = (bytes) => invoke(11, bytes)
export const snapshotScope = (items) => invoke(12, items)

export const keyContext = (fields) => invoke(13, fields)
