// Run the actual release bundles. Only this test runtime binds the mailbox to
// an in-memory stub. No events or test endpoints are exposed by the Auth app.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { signup } from '../src/cloud.js'
import { messageKey } from '../src/email.ts'
const key = () => randomBytes(32).toString('hex')
const root = (name) => name + '/.cloudflare/output/v1/workers/default/'
const bundle = (name) => readFile(root(name) + 'bundle/index.js', 'utf8')
const config = async (name) => JSON.parse(await readFile(root(name) + 'worker.config.json', 'utf8'))
const auth = await config('server'),
  consumer = await config('mail')
assert.deepEqual(Object.keys(consumer.env).sort(), ['EMAIL_ZONE_ID', 'EVENTS'])
assert.equal(consumer.env.EVENTS.worker, auth.name)
assert.equal(consumer.env.EVENTS.exportName, 'MailEvents')
assert.deepEqual(auth.env.MAIL.allowedSenderAddresses, ['codes@notify2.phooey.foo'])
assert.deepEqual(
  consumer.triggers.map((t) => t.type),
  ['queue'],
)
const queue = consumer.triggers[0].name,
  zoneId = key().slice(0, 32)
let messageId = key(),
  sent,
  fail = false
const updates = []
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: auth.name,
        modules: true,
        script: await bundle('server'),
        compatibilityDate: auth.compatibilityDate,
        compatibilityFlags: auth.compatibilityFlags,
        bindings: { ROUTE_KEY: key(), LIMIT_KEY: key(), LOCAL_PREVIEW: '0', SERVICE_MODE: 'active' },
        durableObjects: Object.fromEntries(
          Object.entries(auth.exports)
            .filter(([, c]) => c.type === 'durable-object')
            .map(([className]) => [className, { className, useSQLite: true }]),
        ),
        serviceBindings: { MAIL: 'synthetic-mailbox' },
      },
      {
        name: consumer.name,
        modules: true,
        script: await bundle('mail'),
        compatibilityDate: consumer.compatibilityDate,
        bindings: { EMAIL_ZONE_ID: zoneId },
        queueConsumers: { [queue]: { maxBatchSize: 1, maxBatchTimeout: 0 } },
        serviceBindings: { EVENTS: 'event-observer' },
      },
      {
        name: 'synthetic-mailbox',
        modules: true,
        compatibilityDate: auth.compatibilityDate,
        script: `import {WorkerEntrypoint} from 'cloudflare:workers'
      export default class extends WorkerEntrypoint {
        async send(message) {
          const response=await this.env.INBOX.fetch('http://synthetic.test/',{method:'POST',body:JSON.stringify(message)})
          return response.json()
        }
      }`,
        queueProducers: { SEND: queue },
        serviceBindings: {
          INBOX: async (req) => {
            sent = await req.json()
            return Response.json(fail ? {} : { messageId })
          },
        },
      },
      {
        name: 'event-observer',
        modules: true,
        compatibilityDate: auth.compatibilityDate,
        script: `import {WorkerEntrypoint} from 'cloudflare:workers'
      export default class extends WorkerEntrypoint {
        async record(id,status) {
          await this.env.ENTRY.record(id,status)
          await this.env.ACTION.fetch('http://synthetic.test/',{method:'POST',body:JSON.stringify({id,status})})
        }
      }`,
        serviceBindings: {
          ENTRY: { name: auth.name, entrypoint: consumer.env.EVENTS.exportName },
          ACTION: async (req) => {
            updates.push(await req.json())
            return new Response('ok')
          },
        },
      },
    ],
  }),
)
const origin = 'https://auth2.phooey.foo'
async function post(path, data, expected = 200) {
  const { route, key, ...fields } = data
  const body = JSON.stringify(fields)
  const r = await mf.dispatchFetch(origin + '/v1/' + path, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      ...(route ? { 'X-Phooey-Route': route, 'X-Phooey-Link': key } : {}),
    },
    body,
  })
  assert.equal(r.status, expected, path + ' expected ' + expected + ', got ' + r.status)
  if (expected === 425) assert.equal(r.headers.get('Retry-After'), '5')
  return r.json()
}
try {
  const producer = await mf.getQueueProducer('SEND', 'synthetic-mailbox')
  const email = 'demo+first@example.test'
  const event = (status, id = messageId, recipient = email) => ({
    type: 'cf.email.sending.message.' + status,
    source: { type: 'email.sending', zoneId, domain: 'notify2.phooey.foo' },
    payload: {
      sender: 'codes@notify2.phooey.foo',
      messageId: id,
      recipient,
      terminal: status !== 'deferred',
      delivery: { status },
      eventId: crypto.randomUUID(),
    },
  })
  async function emit(status, id = messageId, to = email) {
    const count = updates.length,
      expected = await messageKey(id, to)
    await producer.send(event(status, id, to))
    for (let i = 0; i < 200; i++) {
      if (
        updates
          .slice(count)
          .some(
            (u) =>
              u.id === expected &&
              u.status === (['deferred', 'delivered'].includes(status) ? status : 'failed'),
          )
      )
        return
      await wait(25)
    }
    throw Error('Missing queue acknowledgement for ' + status)
  }
  const send = async (to = email) => {
    const r = await post('signup/send', { email: ' ' + to.toUpperCase() + ' ' })
    assert.deepEqual(Object.keys(r), ['handle'])
    assert.equal(sent.to, to)
    const code = sent.text.match(/\b\d{6}\b/)[0]
    for (const version of [sent.text, sent.html]) assert.equal(version.split(code).length, 2)
    assert(!sent.html.includes('https:'))
    return { email: to, handle: r.handle, code }
  }
  const verify = (d, status = 200) => post('signup/verify', d, status)
  const a = await send()
  await post('mail/delivery', { outcome: 'delivered' }, 400)
  await verify({ ...a, ready: 'true', status: 'delivered' }, 400)
  await verify(a, 425)
  await producer.send({
    ...event('delivered'),
    source: { type: 'email.sending', zoneId, domain: 'unrelated.test' },
  })
  await producer.send({
    ...event('delivered'),
    source: { type: 'email.sending', zoneId: key().slice(0, 32), domain: 'notify2.phooey.foo' },
  })
  await producer.send({ ...event('delivered'), type: 'cf.email.sending.message.failed' })
  await producer.send({
    ...event('delivered'),
    payload: { ...event('delivered').payload, sender: 'unrelated@phooey.foo' },
  })
  await emit('delivered', messageId, 'different@example.test')
  await emit('deferred')
  for (let i = 0; i < 6; i++) await verify(a, 425)
  await emit('delivered')
  await emit('delivered')
  await emit('deferred')
  assert.ok((await verify(a)).grant)
  await verify(a, 401)
  console.log(
    'Only confirmed delivery enabled verification. Pending attempts, client status, wrong recipient, zone and domain did not consume the PIN.',
  )
  messageId = key()
  await emit('delivered')
  const b = await send()
  await emit('bounced')
  await emit('delivered')
  await verify(b, 410)
  const old = messageId
  messageId = key()
  await emit('delivered')
  const c = await send()
  await emit('failed', old)
  await verify(b, 401)
  assert.ok((await verify(c)).grant)
  messageId = key()
  await emit('rejected')
  await post('signup/send', { email }, 503)
  messageId = key()
  fail = true
  await post('signup/send', { email }, 503)
  fail = false
  await post('login/link/request', { email }, 429)
  console.log(
    'Confirmed early events, terminal failures, duplicate events, resend isolation, missing provider ID and combined mail limit.',
  )
  messageId = key()
  const another = 'complaint@example.test'
  const d = await send(another)
  await emit('delivered', messageId, another)
  await emit('complained', messageId, another)
  await verify(d, 410)
  messageId = key()
  assert.deepEqual(await post('login/link/request', { email: another }), {})
  assert.match(sent.text, /https:\/\/auth2\.phooey\.foo\/sign-in\/link#[a-f0-9]{64}\.[a-f0-9]{64}/)
  assert(sent.html.includes(sent.text.split('\n\n')[1]))
  await post('signup/send', { email: 'bad..mail@example.test' }, 400)
  console.log('Complaint invalidation, single-use link template and mailbox validation passed.')
  const owner = 'link-owner@example.test'
  messageId = key()
  const ticket = await send(owner)
  await emit('delivered', messageId, owner)
  const verified = await verify(ticket)
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (path, params) => {
      assert.equal(path, '/v1/signup/complete')
      return mf.dispatchFetch(origin + path, {
        method: 'POST',
        body: params.body,
        headers: { ...params.headers, origin },
      })
    }
    await signup(owner, verified, 'disposable test only')
  } finally {
    globalThis.fetch = originalFetch
  }
  async function requestLink() {
    messageId = key()
    assert.deepEqual(await post('login/link/request', { email: owner }), {})
    const [route, secret] = sent.text.split('link#')[1].split('\n')[0].split('.')
    return { route, key: secret }
  }
  const link = await requestLink()
  await post('login/link/redeem', link, 425)
  await emit('delivered', messageId, owner)
  assert.deepEqual(await post('login/link/redeem', link), { email: owner })
  await post('login/link/redeem', link, 401)
  const failedLink = await requestLink()
  await emit('bounced', messageId, owner)
  await post('login/link/redeem', failedLink, 401)
  console.log(
    'Confirmed one-time selection only after delivery, no session, no reuse, bounce disabled the next link.',
  )
} finally {
  await mf.dispose()
}
