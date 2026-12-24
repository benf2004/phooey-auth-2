// Maintain the wire contract here. Build the checked-in OpenAPI document and
// both clients with npm run contract. Signed transcript names are immutable.
const string = (maxLength = 4096, minLength = 1) => ({ type: 'string', minLength, maxLength })
const token = { ...string(64, 64), pattern: '^[a-f0-9]{64}$' }
const uuid = { ...string(36, 36), pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$' }
const uint = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }
const positive = { ...uint, minimum: 1 }
const bool = { type: 'boolean' }
const choice = (...values) => ({ type: 'string', enum: values })
const digits = { ...string(16), pattern: '^[0-9]+$' }
const hex = { ...string(512), pattern: '^[a-f0-9]+$' }
const sig = string(88, 88)
const keyRecord = 'k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048]'
const keyEnvelope = (pair = false) => ({
  ...string(pair ? 405 : 202, 96),
  pattern: '^(?:[A-Za-z0-9+/]{96}|' + keyRecord + (pair ? '[.]' + keyRecord : '') + ')$',
})
const obj = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
})
const ref = (name) => ({ $ref: '#/components/schemas/' + name })
const schemas = {
  Access: obj({
    owner: uuid,
    vault: uuid,
    epoch: positive,
    version: positive,
    salt: string(24, 24),
    master: keyEnvelope(),
    auth: keyEnvelope(true),
    publicKey: string(44, 44),
  }),
  Device: obj({ id: token, kind: choice('web', 'apple'), created: positive, until: positive }),
  Sealed: obj({ enc: sig, ct: string() }),
  Error: obj({ error: string(180) }),
}
schemas.Snapshot = obj({ ...schemas.Access.properties, box: string(2000000, 56) })
const envelope = {
  snapshot: ref('Snapshot'),
  session: token,
  revoke: token,
  until: positive,
  csrf: token,
  token,
}
const info = obj({
  version: positive,
  epoch: positive,
  until: positive,
  freshUntil: positive,
  recovery: bool,
  prepared: bool,
})
const proof = { handle: token, A: hex, M1: hex }
const challenge = { owner: uuid, kdf: string(24, 24), salt: hex, B: hex, handle: token }
const credentials = { snapshot: string(2004000), salt: hex, verifier: hex, signature: sig }
const change = {
  ...credentials,
  operation: uuid,
  nonce: token,
  revision: digits,
  replacement: sig,
  responseKey: sig,
}
const approval = { version: digits, revision: digits, slot: string(), nonce: token, signature: sig }
const status = obj({ status: choice('committed', 'pending', 'canceled', 'expired') })
const receipt = obj({ sealed: ref('Sealed') })
const stamp = { epoch: positive, version: positive, digest: token }
const email = string(320)
const names = {
  route: 'X-Phooey-Route',
  session: 'X-Phooey-Session',
  capability: 'X-Phooey-Capability',
  grant: 'X-Phooey-Grant',
  key: 'X-Phooey-Link',
  revoke: 'X-Phooey-Revoke',
}
const paths = {}
const header = (name, schema, required = true) => ({ name, in: 'header', schema, required })
const validation = {
  'X-Request-ID': { schema: uuid, required: true },
  'Cache-Control': { schema: choice('no-store'), required: true },
  'Referrer-Policy': { schema: choice('no-referrer'), required: true },
}
const revisionHeaders = {
  ...validation,
  ETag: { schema: string(110), required: true },
  'X-Vault-Digest': { schema: token, required: true },
}
const json = (schema) => ({ 'application/json': { schema } })
function operation(id, action, body, reply, auth = 'session', credentials = [], options = {}) {
  const method = options.method ?? 'post',
    path = '/' + (options.path ?? action)
  const headers = [
    ...(auth === 'session' ? ['route', 'session'] : auth === 'route' ? ['route'] : []),
    ...credentials,
  ]
  const parameters = headers.map((k) => header(names[k], token))
  parameters.push(header('X-Client', choice('apple'), false))
  if (auth === 'session') parameters.push(header('X-CSRF', token))
  if (action === 'vault/read') parameters.push(header('If-None-Match', string(110), false))
  if (method === 'put')
    parameters.push(
      header('If-Match', string(110)),
      header('X-Vault-Digest', token),
      header('X-Vault-Epoch', digits),
    )
  if (options.kinds) parameters.push(header('X-Operation-Kind', choice('password', 'recovery')))
  const responseHeaders =
    action === 'vault/read' ? { ...revisionHeaders, 'X-Phooey-Revoke': { schema: token } } : validation
  const binding = {
    operationId: id,
    'x-action': action,
    'x-fields': Object.fromEntries(headers.map((k) => [k, names[k]])),
    summary: options.summary ?? id.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()),
    parameters,
    security:
      auth === 'session'
        ? [
            { nativeBearer: [], csrf: [] },
            { browserSession: [], csrf: [] },
          ]
        : [],
    responses: {
      200: { description: 'Success', headers: responseHeaders, content: json(reply) },
      default: {
        description:
          'Refused or unavailable. Preserve local data. Retry-After is in seconds for 425 and 429.',
        headers: { ...validation, 'Retry-After': { schema: digits } },
        content: json(ref('Error')),
      },
    },
  }
  if (method !== 'get') binding.requestBody = { required: true, content: json(obj(body)) }
  if (options.kinds) binding['x-kinds'] = options.kinds
  if (action === 'vault/read')
    binding.responses[304] = {
      description: 'Live authorized session. Same encrypted version and epoch.',
      headers: revisionHeaders,
    }
  if (method === 'put')
    for (const [code, description] of Object.entries({
      409: 'Operation or account conflict',
      412: 'Stale revision',
      428: 'Missing precondition',
    }))
      binding.responses[code] = { ...binding.responses.default, description }
  if (!paths[path]) paths[path] = {}
  paths[path][method] = binding
}
const send = { email }
operation(
  'sendVerification',
  'signup/send',
  send,
  obj({ handle: token, testCode: string(6, 6) }, ['testCode']),
  'public',
)
operation(
  'verifyEmail',
  'signup/verify',
  { email, handle: token, code: string(6, 6) },
  obj({ route: token, owner: uuid, grant: token, existing: bool }, ['existing', 'owner', 'grant']),
  'public',
)
operation(
  'createAccount',
  'signup/complete',
  { email, ...credentials },
  obj(envelope, ['token']),
  'public',
  ['grant'],
)
operation('startLogin', 'login/start', send, obj({ ...challenge, route: token }), 'public', [], {
  path: 'login/password/start',
})
operation('finishLogin', 'login/finish', proof, obj({ ...envelope, M2: hex }, ['token']), 'route', [], {
  path: 'login/password/finish',
})
operation('sendLink', 'login/link/request', send, obj({ testLink: string() }, ['testLink']), 'public')
operation('selectAccount', 'login/link/redeem', {}, obj({ email }), 'route', ['key'])
for (const [action, reply] of Object.entries({
  session: info,
  security: info,
  sessions: obj({ sessions: { type: 'array', items: ref('Device'), maxItems: 10 } }),
}))
  operation(action, action, null, reply, 'session', [], { method: 'get' })
operation('startReauthentication', 'security/reauth/start', {}, obj(challenge), 'session', [], {
  path: 'session/reauth/start',
})
operation(
  'reauthenticate',
  'security/reauth/finish',
  proof,
  obj({ M2: hex, revision: uint, version: positive, epoch: positive, until: positive }),
  'session',
  [],
  { path: 'session/reauth' },
)
const tab = { share: token, until: positive, epoch: positive }
operation('sealTab', 'session/seal', { next: token }, obj(tab))
operation(
  'resumeTab',
  'session/resume',
  { handle: token, next: token },
  obj({ ...tab, previous: token }),
)
operation('forgetTab', 'session/forget', {}, obj({}))
operation('revokeSession', 'sessions/revoke', { id: token }, obj({}))
operation('signOut', 'logout', {}, obj({}))
operation('finishSignOut', 'logout/pending', {}, obj({}), 'route', ['session', 'revoke'])
operation(
  'readVault',
  'vault/read',
  null,
  obj({ snapshot: ref('Snapshot'), email, ...stamp }),
  'session',
  [],
  {
    method: 'get',
    path: 'vault',
    summary: 'Read the encrypted vault or check a previously verified revision',
  },
)
operation('readAccess', 'vault/access', null, obj({ access: ref('Access'), ...stamp }), 'session', [], {
  method: 'get',
})
operation(
  'writeVault',
  'vault/write',
  { operation: uuid, signature: sig, snapshot: credentials.snapshot },
  obj(stamp),
  'session',
  [],
  {
    method: 'put',
    path: 'vault',
    summary: 'Commit the next signed snapshot or repeat the identical operation',
  },
)
operation(
  'reservePassword',
  'security/password/reserve',
  { operation: uuid, cap: token, responseKey: sig, epoch: digits, revision: digits, version: digits },
  obj({ nonce: token }),
)
operation('changePassword', 'security/password', change, receipt, 'session', ['capability'])
operation(
  'authorizeRecovery',
  'security/recovery-challenge',
  { intent: choice('prepare', 'activate'), version: digits },
  obj({ nonce: token, revision: uint }),
)
operation('prepareRecovery', 'recovery/prepare', approval, obj({}))
operation('activateRecovery', 'recovery/activate', { ...approval, proof: sig }, obj({}))
operation('startRecovery', 'recovery/start', { slot: uuid }, obj({ nonce: token }), 'route')
operation(
  'proveRecovery',
  'recovery/prove',
  {
    slot: uuid,
    generation: digits,
    nonce: token,
    operation: uuid,
    cap: token,
    responseKey: sig,
    proof: sig,
  },
  obj({ revision: uint, snapshot: ref('Snapshot'), wrapped: keyEnvelope(), email }),
  'route',
)
operation('commitRecovery', 'recovery/commit', { ...change, proof: sig, slot: uuid }, receipt, 'route', [
  'capability',
])
for (const verb of ['status', 'cancel'])
  operation(
    verb + 'Operation',
    'operations/' + verb,
    { operation: uuid },
    status,
    'route',
    ['capability'],
    { kinds: { password: 'security/password/' + verb, recovery: 'recovery/' + verb } },
  )
export default {
  openapi: '3.1.1',
  info: {
    title: 'Phooey Auth',
    version: '1.0.0',
    description:
      'The vault payload is encrypted on the client. The service also processes account identifiers, authentication proofs and sync metadata. Body limits are 2,100,000 UTF-8 bytes. Browser state uses a dynamic __Host-pa-{session} cookie. Apple requests omit cookies and send X-Client apple. Operational capabilities are scoped headers. Requests use the exact origin and accept no query parameters. See API.md for conditional writes and replay.',
  },
  servers: [{ url: 'https://auth2.phooey.foo/v1' }],
  paths,
  components: {
    schemas,
    securitySchemes: {
      nativeBearer: { type: 'http', scheme: 'bearer' },
      csrf: { type: 'apiKey', in: 'header', name: 'X-CSRF' },
      browserSession: { type: 'apiKey', in: 'cookie', name: '__Host-pa-{session}' },
    },
  },
}
