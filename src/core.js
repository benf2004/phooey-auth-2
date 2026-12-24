import { normalize, code } from './shared-core.js'

export function entry(input) {
  const row = normalize({
    ...input,
    algorithm: input.algorithm ?? 'SHA1',
    period: Number(input.period === '' ? 30 : (input.period ?? 30)),
    digits: Number(input.digits ?? 6),
  })
  return { id: crypto.randomUUID(), modifiedAt: Date.now(), ...row, favorite: false }
}
export function generate(e, timestamp = Date.now()) {
  return code(e, Math.floor(timestamp / 1000))
}
export function remaining(e, now) {
  return e.period - (Math.floor(now / 1000) % e.period)
}
export function format(code) {
  const split = Math.ceil(code.length / 2)
  return code.slice(0, split) + ' ' + code.slice(split)
}
