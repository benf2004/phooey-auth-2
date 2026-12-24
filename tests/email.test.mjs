import test from 'node:test'
import assert from 'node:assert/strict'
import { canonicalEmail, messageKey } from '../src/email.ts'
import { notice } from '../mail/events.ts'
import { verification, selection } from '../server/messages.ts'
test('Account addresses preserve dots and tags and reject malformed or oversized mailboxes', () => {
  assert.equal(canonicalEmail('  Code.One+Work@Sub.Example.TEST '), 'code.one+work@sub.example.test')
  const label = 'a'.repeat(63)
  const max = label + 'x@' + label + '.' + label + '.' + 'a'.repeat(61)
  assert.equal(canonicalEmail(max), max)
  for (const value of [
    undefined,
    {},
    max + 'b',
    'a..b@example.test',
    '.code@example.test',
    'name@-example.test',
    'name@localhost',
    'a@a.b',
    'a@a..test',
    'c\nr@example.test',
    'a@' + label + 'x.test',
    label + 'xx@example.test',
    'a@b@test.test',
    'ɗ@test.test',
  ])
    assert.equal(canonicalEmail(value), undefined)
})
test('Consumer emits only delivery state and a recipient-bound, normalized digest', async () => {
  const zone = 'f'.repeat(32)
  for (const status of ['delivered', 'deferred', 'failed', 'bounced', 'complained', 'rejected']) {
    const raw = {
      type: 'cf.email.sending.message.' + status,
      source: { type: 'email.sending', domain: 'notify2.phooey.foo', zoneId: zone },
      payload: {
        sender: 'codes@notify2.phooey.foo',
        terminal: status !== 'deferred',
        messageId: '<id@test>',
        recipient: 'Alice@Example.test',
        delivery: { status, debug: 'do not carry' },
      },
    }
    const id = await messageKey('<id@test>', 'alice@example.test')
    assert.notEqual(id, await messageKey('<id@test>', 'a.lice@example.test'))
    assert.deepEqual(await notice(raw, zone), {
      id,
      outcome: ['delivered', 'deferred'].includes(status) ? status : 'failed',
    })
    raw.payload.terminal = !raw.payload.terminal
    assert.equal(await notice(raw, zone), undefined)
  }
  await assert.rejects(() => notice({}, ''))
})
test('Templates allow a single six-digit code or fixed-origin link and no third-party assets', () => {
  const email = 'code@example.test'
  const m = verification(email, '001234')
  for (const content of [m.text, m.html]) {
    assert.equal(content.split('001234').length, 2)
    assert(!content.includes(email))
    assert(!content.includes('https:'))
  }
  assert.throws(() => verification(email, '0012345'))
  assert.throws(() => selection(email, 'https://unrelated.test/'))
})
