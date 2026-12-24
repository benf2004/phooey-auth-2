// Exercise the production code path inside Miniflare. Never send the fixture
// requests outside this process. No email provider is bound.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { worker } from './worker-runtime.mjs'

const origin = 'https://auth2.phooey.foo'
const key = () => randomBytes(32).toString('hex')
const env = { ROUTE_KEY: key(), LIMIT_KEY: key(), LOCAL_PREVIEW: '0', SERVICE_MODE: 'active' }
const left = 900000 - (Date.now() % 900000)
if (left < 15000) await wait(left + 100)
const runtime = worker(env)
const ip = '2001:db8::8'
async function check(path, expected, address = ip, body, headers = {}) {
  const response = await runtime.dispatchFetch(origin + '/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { origin, 'CF-Connecting-IP': address, 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  await response.arrayBuffer()
  if (expected !== null)
    assert.equal(response.status, expected, path + ' expected ' + expected + ' saw ' + response.status)
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'))
    assert(seconds >= 1 && seconds <= 900)
  }
  return response.status
}
try {
  await check('session', 403, ip, null, { origin: 'https://other.example.test' })
  for (let n = 0; n < 6; n++) await Promise.all(Array.from({ length: 16 }, () => check('session', 401)))
  await check('vault', 401)
  await check('security', 401)
  // Request 100 reaches normal validation. The next request is over budget.
  await check('signup/send', 400)
  await check('login/password/start', 429, '2001:0DB8:0:0:0:0:0:8', null, {
    'X-Forwarded-For': '192.0.2.7',
  })
  await check('session/reauth', 429)
  await check('recovery/start', 429)
  await check('session', 401, '2001:db8::9')
  for (let n = 0; n < 30; n++) await Promise.all(Array.from({ length: 16 }, () => check('session', 401)))
  const burst = await Promise.all(Array.from({ length: 24 }, () => check('session', null)))
  assert.equal(burst.filter((n) => n === 401).length, 17)
  assert.equal(burst.filter((n) => n === 429).length, 7)
  await check('session', 429)
  console.log(
    'Shared budget passed at 100 and 600, including a concurrent boundary, origin rejection and IPv6 normalization.',
  )
  const address = (n) => '192.0.2.' + (n + 1)
  for (let i = 0; i < 11; i++) {
    await check('login/password/start', i < 10 ? 200 : 429, address(i), {
      email: i % 2 ? ' CASE@example.test ' : 'case@example.test',
    })
  }
  const route = key(),
    slot = crypto.randomUUID()
  const statuses = await Promise.all(
    Array.from({ length: 24 }, (_, i) =>
      check('recovery/start', null, address(i), { slot }, { 'X-Phooey-Route': route }),
    ),
  )
  assert.equal(statuses.filter((n) => n === 200).length, 20)
  assert.equal(statuses.filter((n) => n === 429).length, 4)
  await check('recovery/start', 200, address(1), { slot }, { 'X-Phooey-Route': key() })
  console.log('Account limits passed across distinct networks, including concurrent recovery starts.')
} finally {
  await runtime.dispose()
}
for (const setting of [{ SERVICE_MODE: 'paused' }, { SERVICE_MODE: undefined }, { LIMIT_KEY: '' }]) {
  const config = { ...env, ...setting }
  if (!config.SERVICE_MODE) delete config.SERVICE_MODE
  const closed = worker(config)
  try {
    const result = await closed.dispatchFetch(origin + '/v1/session', { headers: { origin } })
    assert.equal(result.status, 503)
  } finally {
    await closed.dispose()
  }
}
