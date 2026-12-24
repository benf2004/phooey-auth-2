import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { routes } from '../src/api.generated.ts'
import { limitedJSON, tag, digestBox, maxBytes } from '../src/wire.ts'
import { call, readChanges } from '../src/transport.ts'

const auth = { route: 'a'.repeat(64), session: 'b'.repeat(64), csrf: 'c'.repeat(64) }
const snapshot = {
  owner: crypto.randomUUID(),
  vault: crypto.randomUUID(),
  epoch: 1,
  version: 2,
  salt: 'a'.repeat(24),
  master: 'b'.repeat(96),
  auth: 'c'.repeat(96),
  publicKey: 'd'.repeat(44),
  box: Buffer.alloc(41, 4).toString('base64'),
}
const digest = await digestBox(snapshot.box)
const response = { digest, version: 2, epoch: 1, snapshot, email: 'work@example.test' }
const metadata = { 'X-Request-ID': crypto.randomUUID(), ETag: tag(snapshot), 'X-Vault-Digest': digest }
test('OpenAPI operations and generated endpoints match unambiguously', async () => {
  const api = JSON.parse(await readFile(new URL('../api/openapi.json', import.meta.url)))
  const endpoints = new Set()
  for (const [key, route] of Object.entries(routes)) {
    const id = [route.method, route.path, route.kind].join(' ')
    assert(!endpoints.has(id))
    endpoints.add(id)
    const op = api.paths[route.path.slice(3)][route.method.toLowerCase()]
    assert.equal(route.kind ? op['x-kinds'][route.kind] : op['x-action'], key)
    assert(!('session' in route.request.properties))
    assert(!('capability' in route.request.properties))
    if (route.method === 'GET') assert(!op.requestBody)
  }
  const operations = Object.values(api.paths).flatMap((m) => Object.values(m))
  assert.equal(new Set(operations.map((op) => op.operationId)).size, 31)
  assert.deepEqual(
    new Set(
      operations.flatMap((op) => (op['x-kinds'] ? Object.values(op['x-kinds']) : [op['x-action']])),
    ),
    new Set(Object.keys(routes)),
  )
})
test('Protocol checks reject extra response fields and inconsistent or missing revision evidence', async (t) => {
  const net = t.mock.method(global, 'fetch', async () => Response.json(response, { headers: metadata }))
  const read = () => call('vault/read', {}, auth)
  assert.deepEqual(await read(), response)
  for (const changed of [
    { version: 3 },
    { digest: 'd'.repeat(64) },
    { epoch: 0 },
    { token: 'unexpected' },
    { snapshot: { ...snapshot, box: 'x' } },
    { snapshot: { ...snapshot, owner: undefined } },
  ]) {
    net.mock.mockImplementation(async () =>
      Response.json({ ...response, ...changed }, { headers: metadata }),
    )
    await assert.rejects(read, /verify/)
  }
  for (const headers of [
    metadata,
    { ...metadata, ETag: tag(snapshot, -1) },
    { ...metadata, 'X-Vault-Digest': 'f'.repeat(64) },
    { ...metadata, 'X-Request-ID': '' },
  ]) {
    net.mock.mockImplementation(async () => new Response(null, { status: 304, headers }))
    if (headers === metadata) assert.equal(await readChanges(auth, snapshot), null)
    else await assert.rejects(readChanges(auth, snapshot), /verify/)
    await assert.rejects(read, /verify/)
  }
})
test('Vault writes keep credentials out of JSON and verify the returned ciphertext digest', async (t) => {
  const request = {
    operation: crypto.randomUUID(),
    signature: 'a'.repeat(88),
    snapshot: JSON.stringify(snapshot),
  }
  t.mock.method(global, 'fetch', async (url, init) => {
    assert.equal(url, '/v1/vault')
    assert.equal(init.method, 'PUT')
    assert.deepEqual(JSON.parse(init.body), request)
    assert.equal(init.headers['X-Phooey-Session'], auth.session)
    assert.equal(init.headers['If-Match'], tag(snapshot, -1))
    assert.equal(init.headers['X-Vault-Digest'], digest)
    return Response.json({ version: 2, epoch: 1, digest: 'e'.repeat(64) }, { headers: metadata })
  })
  await assert.rejects(call('vault/write', request, auth), /verify/)
})
test('UTF-8 response limit holds even without a declared length', async () => {
  const boundary = '"' + 'é'.repeat((maxBytes - 2) / 2) + '"'
  assert.equal((await limitedJSON(new Response(boundary))).length, (maxBytes - 2) / 2)
  await assert.rejects(limitedJSON(new Response(boundary + ' ')))
  await assert.rejects(
    limitedJSON(new Response('{}', { headers: { 'Content-Length': String(maxBytes + 1) } })),
  )
  await assert.rejects(limitedJSON(new Response(new Uint8Array([34, 255, 34]))))
})
