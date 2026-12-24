import test from 'node:test'
import assert from 'node:assert/strict'
import { entry, generate, remaining } from '../src/core.js'
import { create, open, seal } from '../src/vault.js'
import { Secret } from 'otpauth'
const data = { issuer: 'Example', account: 'Test', seed: 'JBSWY3DPEHPK3PXP' }
test('RFC 6238 SHA-1, SHA-256 and SHA-512 at 59s', () => {
  for (const [algorithm, n, expected] of [
    ['SHA1', 20, '94287082'],
    ['SHA256', 32, '46119246'],
    ['SHA512', 64, '90693936'],
  ]) {
    const seed = Secret.fromUTF8('1234567890'.repeat(7).slice(0, n)).base32
    assert.equal(generate(entry({ ...data, seed, digits: 8, algorithm }), 59000), expected)
  }
})
test('rollover, zero padding and invalid inputs', () => {
  assert.equal(generate(entry(data), 59000), '996554')
  assert.equal(generate(entry({ ...data, digits: 7 }), 240000), '0964230')
  assert.equal(remaining(entry(data), 60000), 30)
  for (const bad of [{ seed: 'bad' }, { period: 121 }, { digits: 5 }, { algorithm: 'MD5' }])
    assert.throws(() => entry({ ...data, ...bad }))
})
test('round trip, wrong password and authenticated metadata', async () => {
  const password = 'test password 1234'
  const { key, profile } = await create('Work', password)
  const rows = [entry(data)],
    next = seal(profile, key, rows)
  assert.deepEqual((await open(next, password)).entries, rows)
  assert.ok(!JSON.stringify(next).includes(data.seed))
  await assert.rejects(open(next, 'wrong'))
  await assert.rejects(open({ ...next, id: crypto.randomUUID() }, password))
  next.box[0] ^= 1
  await assert.rejects(open(next, password))
})
import { domains, exportLinks, parseLines, merge } from '../src/portable.js'
import { pack, unpack } from '../src/backup.js'
test('exact domains, URI encoding, merge and atomic invalid input', () => {
  assert.deepEqual(domains('Example.com, example.com'), ['example.com'])
  for (const v of [
    'example.com.',
    '*.example.com',
    'localhost',
    '127.0.0.1',
    'example.com/x',
    'K.example',
    'example.com:443',
    'a..com',
    'a-.com',
    'https://example.com',
    'example.com,',
  ])
    assert.throws(() => domains(v))
  const a = entry({ ...data, account: 'a+b:c@work.test' })
  const [b] = parseLines(exportLinks([a]))
  assert.equal(a.account, b.account)
  assert.equal(merge([a], [b]).length, 1)
  assert.throws(() => parseLines(exportLinks([a]) + '\r\ninvalid'), /Line 2/)
})
test('portable file v2 and changed identity', async () => {
  const rows = [{ ...entry(data), favorite: true, domains: ['example.com'] }],
    password = 'test password 1234'
  const text = await pack(rows, crypto.randomUUID(), password)
  assert.deepEqual(await unpack(text, password), rows)
  await assert.rejects(
    unpack(JSON.stringify({ ...JSON.parse(text), backupId: crypto.randomUUID() }), password),
  )
})

import { combine } from '../src/cloud.js'
import { validate } from '../src/portable.js'
test('three-way merge preserves concurrent additions and reports delete/edit conflicts', () => {
  const a = { ...entry(data), domains: [] },
    b = { ...entry(data), issuer: 'Second', domains: [] }
  assert.deepEqual(combine([a], [a, b], [{ ...a, favorite: true }]), {
    entries: [{ ...a, favorite: true }, b],
    issues: [],
  })
  const result = combine([a], [], [{ ...a, favorite: true }])
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].left.favorite, true)
  assert.equal(result.issues[0].right, undefined)
})
test('identity, capacity, invalid backup and file limits', async () => {
  const a = { ...entry(data), domains: [] }
  assert.throws(() => validate([a, a]))
  assert.throws(() => validate(Array(3001).fill(a)))
  assert.throws(() => parseLines('x'.repeat(2500001)))
  await assert.rejects(unpack('x'.repeat(2500001), 'only for tests 123'))
  const line = exportLinks([a])
  assert.equal(parseLines(line.replace('totp/', 'TOTP/').replace('period=30', 'period='))[0].period, 30)
  for (const period of ['0', '10.5', '121'])
    assert.throws(() => parseLines(line.replace('period=30', 'period=' + period)))
  assert.equal(merge([], [a, a]).length, 2)
})
test('independent algorithms and period boundaries across all supported code widths', () => {
  for (const period of [15, 120])
    for (const algorithm of ['SHA1', 'SHA256', 'SHA512'])
      for (const digits of [6, 7, 8]) {
        const e = entry({ ...data, algorithm, digits, period })
        assert.equal(generate(e, period * 1000 - 1), generate(e, 0))
        assert.equal(generate(e, period * 1000).length, digits)
        assert.equal(remaining(e, period * 1000 - 1), 1)
        assert.equal(remaining(e, period * 1000), period)
      }
})

test('entry timestamps survive backup, old undated entries remain stable and UUID case is normalized', async () => {
  const item = { ...entry(data), domains: [], modifiedAt: 1735603200123 }
  assert.deepEqual(validate([{ ...item, id: item.id.toUpperCase() }]), [item])
  const legacy = { ...item }
  delete legacy.modifiedAt
  assert.deepEqual(validate([legacy]), [legacy])
  assert.throws(() => validate([{ ...item, modifiedAt: -1 }]))
  const restored = await unpack(
    await pack([item], crypto.randomUUID(), 'testing password 123'),
    'testing password 123',
  )
  assert.equal(restored[0].modifiedAt, item.modifiedAt)
  assert.equal(
    combine([item], [{ ...item, modifiedAt: 1 }], [{ ...item, favorite: true }]).issues.length,
    0,
  )
})

import { requireNewPassword } from '../src/password-policy.js'
test('new passwords use Unicode code points, whole-value screening and exact input bytes', async () => {
  assert.throws(() => requireNewPassword('Maple river 4🌱'), /15 characters/)
  assert.throws(() => requireNewPassword('X'.repeat(15)), /too common/)
  assert.throws(() => requireNewPassword('PHOOEY AUTH PASSWORD'), /too common/)
  assert.throws(() => requireNewPassword('123456789012345'), /too common/)
  for (const value of [
    'Maple river 42🌱',
    'word '.repeat(30),
    'phooey auth password is only part of this phrase',
  ])
    requireNewPassword(value)
  const secret = '  Maple river 42🌱 '
  const { profile } = await create('Case', secret)
  await assert.rejects(open(profile, secret.trim()))
  await open(profile, secret)
})

test('backup readers reject duplicate metadata, unexpected fields and invalid identities', async () => {
  const pass = 'disposable password 21'
  const text = await pack([], crypto.randomUUID(), pass)
  assert.deepEqual(await unpack(text, pass), [])
  for (const field of ['"version":2', '"\\u0076ersion":2', '"unused":true', '"salt":null']) {
    const attempt = new Uint8Array(32).fill(23)
    let success = false
    await assert.rejects(
      unpack('{' + field + ',' + text.slice(1), pass, {
        key: attempt,
        onKey: () => {
          success = true
        },
      }),
      /Cannot open/,
    )
    assert.equal(success, false)
    assert.ok(attempt.every((x) => x === 0))
    await assert.rejects(unpack('{' + field + ',' + text.slice(1), pass), /Cannot open/)
  }
  await assert.rejects(pack([], 'invalid', pass))
})
test('local preview validates identities, optional domains and envelope sizes', async () => {
  const pass = 'testing password 742'
  const { key, profile } = await create('Local', pass)
  const row = entry(data)
  for (const bad of [
    [row, row],
    [{ ...row, domains: null }],
    [{ ...row, domains: ['*.example.com'] }],
    [{ ...row, seed: 'bad' }],
  ]) {
    assert.throws(() => seal(profile, key, bad))
  }
  for (const patch of [
    { keyId: crypto.randomUUID() },
    { auth: profile.master },
    { salt: new Uint8Array(256) },
    { version: 0 },
    { header: null },
    { box: new Uint8Array(1499918) },
  ])
    await assert.rejects(open({ ...profile, ...patch }, pass), /Unable to open/)
  const rows = [row, { ...entry(data), domains: ['example.com'] }]
  assert.deepEqual((await open(seal(profile, key, rows), pass)).entries, rows)
  key.fill(0)
})
