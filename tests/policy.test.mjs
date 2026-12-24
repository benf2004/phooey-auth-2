import assert from 'node:assert/strict'
import test from 'node:test'
import { authenticationRequest, networkIdentity, serving } from '../server/policy.ts'

test('Edge addresses normalize equivalent inputs and reject invalid production identities', () => {
  const id = (ip) => networkIdentity(ip, false)
  assert.equal(id('2001:0DB8:0:0:0:0:0:0001'), id('2001:db8::1'))
  assert.equal(id('::ffff:192.0.2.1'), id('192.0.2.1'))
  assert.equal(id('::FFFF:c000:201'), id('192.0.2.1'))
  assert.notEqual(id('::1'), id('::2'))
  for (const invalid of [
    null,
    '',
    '::1#',
    '[::1]',
    '1.2.3',
    '01.2.3.4',
    'localhost',
    'fe80::1%3',
    '1.2.3.256',
    '1.2.3.4,1.2.3.5',
  ])
    assert.throws(() => id(invalid))
  assert.equal(networkIdentity(null, true), 'local')
})

test('Only the intended routes use the lower authentication ceiling', () => {
  for (const path of [
    'signup/send',
    'login/link/redeem',
    'login/password/start',
    'session/reauth',
    'session/reauth/start',
    'security/recovery-challenge',
    'recovery/prove',
  ])
    assert(authenticationRequest('/v1/' + path, null))
  assert(authenticationRequest('/v1/operations/status', 'recovery'))
  for (const path of [
    'session',
    'security',
    'logout',
    'security/password',
    'vault',
    'operations/status',
  ])
    assert(!authenticationRequest('/v1/' + path, 'password'))
})

test('Cloud access requires the active deployment setting', () => {
  for (const mode of [undefined, '', 'Active', 'paused', '0']) assert(!serving(mode, false))
  assert(serving('active', false))
  assert(!serving('paused', true))
  assert(serving(undefined, true))
})
