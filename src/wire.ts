import { wireJSON } from './wire-json.ts'
import { components, routes, type Action, type SnapshotWire } from './api.generated.ts'

export const maxBytes = 2_100_000
type Rule = {
  $ref?: string
  type?: string
  minLength?: number
  maxLength?: number
  pattern?: string
  minimum?: number
  maximum?: number
  items?: Rule
  maxItems?: number
  enum?: readonly string[]
  required?: readonly string[]
  properties?: Record<string, Rule>
}
export function accepts(schema: Rule, value: unknown): boolean {
  if (schema.$ref)
    return accepts(components[schema.$ref.split('/').at(-1) as keyof typeof components], value)
  switch (schema.type) {
    case 'string':
      return (
        typeof value === 'string' &&
        value.length >= (schema.minLength ?? 0) &&
        value.length <= (schema.maxLength ?? 4096) &&
        (!schema.enum || schema.enum.includes(value)) &&
        (!schema.pattern || new RegExp(schema.pattern).test(value))
      )
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= schema.minimum! &&
        value <= schema.maximum!
      )
    case 'boolean':
      return typeof value === 'boolean'
    case 'array':
      return (
        Array.isArray(value) &&
        value.length <= schema.maxItems! &&
        value.every((item) => accepts(schema.items!, item))
      )
    case 'object':
      return (
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        schema.required!.every((k) => Object.hasOwn(value, k)) &&
        Object.entries(value).every(
          ([k, v]) => Object.hasOwn(schema.properties!, k) && accepts(schema.properties![k], v),
        )
      )
    default:
      return false
  }
}
export const validToken = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
export function validateResponse(action: Action, data: unknown, native: boolean) {
  if (!accepts(routes[action].reply, data)) return false
  const d = data as Record<string, unknown>
  if (action === 'signup/verify')
    return d.existing === true ? !d.grant && !d.owner : !!d.owner && !!d.grant
  if (action === 'signup/complete' || action === 'login/finish') return native === !!d.token
  return true
}
export function tag(p: Pick<SnapshotWire, 'vault' | 'version' | 'epoch'>, delta = 0) {
  return '"' + p.vault + '.' + p.epoch + '.' + (p.version + delta) + '"'
}
export async function digestBox(box: string) {
  if (typeof box !== 'string' || box.length < 56 || box.length > 2_000_000)
    throw Error('Invalid snapshot.')
  const raw = atob(box)
  if (raw.length < 41 || btoa(raw) !== box) throw Error('Invalid snapshot.')
  const buffer = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) buffer[i] = raw.charCodeAt(i)
  const bytes = await crypto.subtle.digest('SHA-256', buffer)
  return [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
export async function limitedJSON(r: Response | Request): Promise<unknown> {
  const invalid = () => Error('Unexpected server response.')
  if (!r.body || Number(r.headers.get('content-length')) > maxBytes) throw invalid()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const reader = r.body.getReader()
  let count = 0,
    result = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      count += value.length
      if (count > maxBytes) {
        await reader.cancel()
        throw invalid()
      }
      try {
        result += decoder.decode(value, { stream: true })
      } catch {
        await reader.cancel()
        throw invalid()
      }
    }
    try {
      return wireJSON(result + decoder.decode())
    } catch {
      throw invalid()
    }
  } finally {
    reader.releaseLock()
  }
}
