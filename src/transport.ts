import { wireJSON } from './wire-json.ts'
import { routes, components, type Action, type Operations, type SnapshotWire } from './api.generated.ts'
import { accepts, digestBox, limitedJSON, tag, validateResponse, validToken, maxBytes } from './wire.ts'
type Access = { csrf: string; session: string; route: string }
// A response may arrive after switching accounts. Only the owner of the
// originating session can decide whether the currently visible view must lock.
let onRejection: ((access: Access) => void) | undefined
export function onSessionRejection(handler: (access: Access) => void) {
  onRejection = handler
}
const invalid = () => Error('Could not verify the server response. Reopen the vault.')
function rejected(status: number, retryAfter = 0) {
  const reason: Record<number, string> = {
    401: 'Check your sign-in or verification details.',
    403: 'Sign in again before continuing.',
    409: 'This vault changed on another device. Reopen it before editing.',
    410: 'This message can’t be used. Request a new one.',
    412: 'This vault changed on another device. Reopen it before editing.',
    413: 'This vault exceeds the encrypted size limit. Your saved copy is unchanged.',
    425: 'Waiting for email delivery confirmation. Try again in a few seconds.',
    429: retryAfter
      ? 'Too many attempts. Try again at ' + new Date(Date.now() + retryAfter).toLocaleTimeString() + '.'
      : 'Too many attempts. Try again later.',
    503: 'Service unavailable. Try again later.',
  }
  return Object.assign(Error(reason[status] || 'Could not complete the request.'), {
    status,
    retryAfter,
  })
}
export async function call<K extends Action>(
  action: K,
  body: Operations[K]['input'],
  access?: Access,
): Promise<Operations[K]['output']> {
  const data = await request(action, body, access)
  if (!data) throw invalid()
  return data as Operations[K]['output']
}
export async function readChanges(access: Access, known: SnapshotWire) {
  return (await request('vault/read', {}, access, known)) as Operations['vault/read']['output'] | null
}
async function request(
  action: Action,
  body: Record<string, string>,
  access?: Access,
  known?: SnapshotWire,
) {
  const endpoint = routes[action]
  if (!endpoint || endpoint.secured !== !!access) throw rejected(401)
  const headers: Record<string, string> = {}
  const fields: Record<string, string> = { ...body }
  if (access) {
    fields.route = access.route
    fields.session = access.session
    if (!validToken(access.csrf)) throw rejected(401)
    headers['X-CSRF'] = access.csrf
  }
  for (const [k, name] of Object.entries(endpoint.headers)) {
    if (!validToken(fields[k])) throw rejected(401)
    headers[name] = fields[k]
    delete fields[k]
  }
  if (endpoint.kind) headers['X-Operation-Kind'] = endpoint.kind
  if (!accepts(endpoint.request, fields)) throw rejected(400)
  const sending = endpoint.method !== 'GET'
  if (sending) headers['Content-Type'] = 'application/json'
  const payload = sending ? JSON.stringify(fields) : undefined
  if (payload && new TextEncoder().encode(payload).length > maxBytes) throw rejected(413)
  if (known) headers['If-None-Match'] = tag(known)
  let proposed: SnapshotWire | undefined
  if (action === 'vault/write') {
    const p = wireJSON(fields.snapshot) as SnapshotWire
    if (!accepts(components.Snapshot, p) || p.version < 2) throw invalid()
    headers['If-Match'] = tag(p, -1)
    headers['X-Vault-Epoch'] = String(p.epoch)
    headers['X-Vault-Digest'] = await digestBox(p.box)
    proposed = p
  }
  const r = await fetch(endpoint.path, {
    method: endpoint.method,
    headers,
    body: payload,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(18000),
  })
  if (!r.ok && r.status !== 304) {
    if (r.status === 401 && access) onRejection?.(access)
    const delay = Number(r.headers.get('Retry-After'))
    throw rejected(r.status, Number.isFinite(delay) ? Math.max(0, delay) * 1000 : 0)
  }
  if (!accepts(components.Snapshot.properties.owner, r.headers.get('X-Request-ID'))) throw invalid()
  if (r.status === 304) {
    if (
      !known ||
      r.headers.get('ETag') !== tag(known) ||
      r.headers.get('X-Vault-Digest') !== (await digestBox(known.box))
    )
      throw invalid()
    return null
  }
  if (r.status !== 200 || r.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
    throw invalid()
  const value = await limitedJSON(r)
  if (!validateResponse(action, value, false)) throw invalid()
  const data = value as Record<string, unknown>
  if (action === 'vault/access') {
    const meta = data.access as Omit<SnapshotWire, 'box'>
    if (meta.epoch !== data.epoch || meta.version !== data.version) throw invalid()
  }
  if (action === 'vault/read') {
    const p = data.snapshot as SnapshotWire
    if (
      data.epoch !== p.epoch ||
      data.version !== p.version ||
      data.digest !== (await digestBox(p.box)) ||
      r.headers.get('ETag') !== tag(p) ||
      r.headers.get('X-Vault-Digest') !== data.digest
    )
      throw invalid()
    const revoke = r.headers.get('X-Phooey-Revoke')
    if (revoke) {
      if (!validToken(revoke)) throw invalid()
      data.revoke = revoke
    }
  }
  if (
    proposed &&
    (data.version !== proposed.version ||
      data.epoch !== proposed.epoch ||
      data.digest !== headers['X-Vault-Digest'])
  )
    throw invalid()
  return data
}
