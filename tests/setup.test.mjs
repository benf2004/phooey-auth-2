import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { exportLinks, parseLines, merge } from '../src/portable.js'

const seed = 'JBSWY3DPEHPK3PXP'
const begin = 'otpauth://totp/'
const link = begin + 'Demo?secret=' + seed
const withMetadata =
  'otpauth://TOTP/Example%20Team:  alex+test@example.test?issuer=Example%20Team&secret=' +
  seed.toLowerCase() +
  '&codeDisplay=%7B%22trashed%22%3Atrue%2C%22pinned%22%3Atrue%7D'
const valid = [
  [link, 'Demo', ''],
  [link + '&issuer=Example', 'Example', 'Demo'],
  [withMetadata, 'Example Team', 'alex+test@example.test'],
  [
    begin + 'team%2B1%40example.test?period=&issuer=Work+Team&secret=' + seed,
    'Work Team',
    'team+1@example.test',
  ],
  [begin + 'A%20B%3Aa%3Ab?secret=' + seed + '&issuer=A%20B', 'A B', 'a:b'],
  [begin + 'Dana:Office?issuer=Personal&secret=' + seed, 'Personal', 'Dana:Office'],
  [begin + 'Dev%3A%20Ops%3Aa%3Ab?issuer=Dev%3A%20Ops&secret=' + seed, 'Dev: Ops', 'a:b'],
  [begin + 'Test%3ATest%3Aaccount?secret=' + seed, 'Test', 'Test:account'],
  [begin + 'Example/a/../b?secret=' + seed, 'Example/a/../b', ''],
  [begin + '%E2%98%80%3Amaya%40home.test?secret=' + seed, '☀', 'maya@home.test'],
  [begin + 'Demo?secret=jbsw-y3dp%20ehpk3pxp&trash=true&image=https%3A%2F%2Fexample.test', 'Demo', ''],
  [link + 'ZZ======', 'Demo', '', seed + 'ZY'],
  [
    'OTPAUTH://TOTP/Example%3AQA?algorithm=SHA-256&digits=7&secret=' + seed + '&period=45',
    'Example',
    'QA',
    seed,
    7,
    45,
    'SHA256',
  ],
  [link + '&period=120&algorithm=sha512&digits=8', 'Demo', '', seed, 8, 120, 'SHA512'],
]
const invalid = [
  link.replace('/totp/', '/hotp/'),
  'https://example.test',
  link.replace('Demo', 'Demo%FF'),
  link.replace('Demo', '%zz'),
  link.replace('Demo', 'a%00x'),
  link.replace('Demo', ''),
  link + '#',
  link.replace(seed, 'BAD'),
  link + '0',
  link + 'AAA',
  link + seed + 'AAA',
  link + 'AA===',
  link + 'AA=======',
  link + '%2B',
  ...[
    'secret=' + seed,
    'SECRET=' + seed,
    'issuer=one&Issuer=two',
    'counter=1',
    'type=hotp',
    't0=5',
    'encoder=steam',
    'offset=0',
    'algorithm=S-H-A1',
    'algorithm=md5',
    'algorithm=',
    'digits=07',
    'digits=%2B7',
    'digits=5',
    'period=0',
    'period=29.5',
    'period=121',
    'period=%2B30',
    'issuer=%ff',
  ].map((tail) => link + '&' + tail),
]
test('OTP template and backslash-terminated authenticator exports', () => {
  const template = readFileSync(new URL('../src/otp-template.txt', import.meta.url), 'utf8').trim()
  const source = [template, withMetadata, link + '&digits=7', link + '&period=45', link]
  for (const newline of ['\n', '\r', '\r\n']) {
    const text = '\ufeff' + source.map((line) => line + '\\  ').join(newline)
    const rows = parseLines(text)
    assert.equal(rows.length, 5)
    assert.equal(rows[0].issuer, 'Example Service')
    assert.equal(rows[0].account, 'alex@example.test')
    assert.equal(rows[1].favorite, false)
    assert.equal(rows[1].account, 'alex+test@example.test')
    assert.equal(rows[2].digits, 7)
    assert.equal(rows[3].period, 45)
    assert.equal(rows[4].seed, seed)
    assert.equal(exportLinks(rows), exportLinks(parseLines(source.join(newline))))
    assert.throws(() => parseLines(text + newline + link + 'AAA\\'), /Line 6 .*Base32/)
  }
})
test('setup link labels, settings, Base32 canonicalization and reimport', () => {
  const rows = valid.map(
    ([text, issuer, account, key = seed, digits = 6, period = 30, algorithm = 'SHA1']) => {
      const [row] = parseLines(text)
      assert.deepEqual(
        [row.issuer, row.account, row.seed, row.digits, row.period, row.algorithm],
        [issuer, account, key, digits, period, algorithm],
      )
      assert.deepEqual(row.domains, [])
      return row
    },
  )
  for (const row of rows) {
    const [again] = parseLines(exportLinks([row]))
    for (const field of ['issuer', 'account', 'seed', 'digits', 'period', 'algorithm'])
      assert.equal(again[field], row[field])
  }
  // Reproducible mixed dataset. This generator is only used for synthetic test labels.
  let state = 4211987
  const choose = (items) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return items[state % items.length]
  }
  const expanded = valid.map(([text], index) => ({ text, ...rows[index] }))
  while (expanded.length < 3000) {
    const i = expanded.length
    const e = {
      issuer: choose(['Dev: Ops', '備用', 'Café ☕', 'A & B', '🏷️', 'A/B', 'Test+Team', 'Smith’s']),
      account: choose(['', 'a:b:c', '☎️', 'alice+tag@example.test', 'a/b/c', '%00', '◇']) + i,
      algorithm: choose(['SHA1', 'SHA256', 'SHA512']),
      digits: choose([6, 7, 8]),
      period: 15 + (state % 106),
      seed: seed.repeat(choose([1, 2, 4, 8, 16])),
    }
    expanded.push({ text: exportLinks([e]), ...e })
  }
  const full = expanded.map((e) => e.text).join('\r\n')
  const batch = parseLines(full)
  assert.equal(batch.length, 3000)
  assert.equal(new Set(batch.map((e) => e.id)).size, 3000)
  assert.throws(() => parseLines(full + '\n' + link), /3,000/)
  const destination = [batch[0]]
  assert.throws(() => merge(destination, Array(3000).fill(batch[1])), /Too many/)
  assert.equal(destination.length, 1)
  const composed = { ...batch[0], issuer: 'Café' }
  assert.equal(merge([composed], [{ ...composed, issuer: 'Cafe\u0301' }]).length, 1)
  if (process.env.PA_SETUP_FIXTURES)
    writeFileSync(process.env.PA_SETUP_FIXTURES, JSON.stringify({ valid: expanded, invalid }))
})
test('invalid TOTP link on the fourth line rejects the complete batch and omits the key', () => {
  for (const raw of invalid)
    for (const newline of ['\n', '\r', '\r\n']) {
      assert.throws(
        () => parseLines([link, '', link, raw, link].join(newline)),
        (error) => error.message.includes('Line 4 ') && !error.message.includes(seed),
      )
    }
})
