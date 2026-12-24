import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { offline, stage, pendingEntries } from '../src/cloud.js'
import { envelope, follows, fields, signedMessage } from '../src/snapshot-wire.ts'
import { snapshotScope } from '../src/shared-core.js'
import { limitedJSON } from '../src/wire.ts'
import { wireJSON } from '../src/wire-json.ts'
import { decrypt } from '../src/snapshot.js'
import { createHash } from 'node:crypto'

const original = JSON.parse(readFileSync(new URL('native/preview-cloud.json', import.meta.url)))
const session = await offline('fixture-2026@example.test', original, 'preview fixture only 123')
const op = stage(session, session.entries)
const signed = JSON.parse(op.snapshot)
const raw = Buffer.from(signed.box, 'base64')
const meta = envelope(raw)
test('earlier development copy upgrades on write and remains readable', async () => {
  assert.equal(session.entries[0].issuer, 'Preview')
  assert.ok(session.entries[0].favorite)
  assert.equal(meta.operation, op.operation)
  assert.equal(signed.version, original.version + 1)
  assert.deepEqual(pendingEntries(session, op), session.entries)
  const reopened = await offline('fixture-2026@example.test', signed, 'preview fixture only 123')
  assert.deepEqual(reopened.entries, session.entries)
  const next = stage(session, session.entries)
  assert.notEqual(next.snapshot, op.snapshot)
  assert.equal(session.cloud.p, original)
  assert.equal(envelope(Buffer.from(original.box, 'base64')), null)
})
test('previous signed vault retains access with its original password and keys', async () => {
  const earlier = JSON.parse(readFileSync(new URL('native/preview-signed.json', import.meta.url)))
  assert.equal(earlier.master.length, 96)
  assert.ok(envelope(Buffer.from(earlier.box, 'base64')))
  const restored = await offline('fixture-2026@example.test', earlier, 'preview fixture only 123')
  assert.deepEqual(restored.entries, session.entries)
  assert.deepEqual(pendingEntries(restored, stage(restored, restored.entries)), session.entries)
})
test('stored Ed25519 proof verifies with WebCrypto and binds all access metadata', async () => {
  const ad = snapshotScope(fields(signed, meta.operation))
  const digest = createHash('sha256').update(meta.ciphertext).digest()
  const verify = await crypto.subtle.importKey(
    'raw',
    Buffer.from(signed.publicKey, 'base64'),
    'Ed25519',
    false,
    ['verify'],
  )
  assert(
    await crypto.subtle.verify('Ed25519', verify, meta.signature, signedMessage(ad, raw.length, digest)),
  )
  for (const patch of [
    { epoch: 2 },
    { version: 99 },
    { owner: crypto.randomUUID() },
    { vault: crypto.randomUUID() },
    ...['publicKey', 'master', 'auth', 'salt'].map((k) => ({
      [k]: (signed[k][0] === 'a' ? 'b' : 'a') + signed[k].slice(1),
    })),
  ]) {
    assert.throws(() => decrypt({ ...signed, ...patch }, session.key, session.cloud.master))
  }
  for (const i of [0, 6, 7, 8, 43, 44, 107, 108, raw.length - 1]) {
    const altered = Buffer.from(raw)
    altered[i] ^= 1
    assert.throws(() =>
      decrypt({ ...signed, box: altered.toString('base64') }, session.key, session.cloud.master),
    )
  }
  assert.throws(() => pendingEntries(session, { ...op, operation: crypto.randomUUID() }))
  assert.throws(() => decrypt(signed, session.key, new Uint8Array(32)))
  assert.throws(() => decrypt(signed, new Uint8Array(32), session.cloud.master))
})
test('snapshot history rejects downgrades and same-version replacement', () => {
  assert.ok(follows(signed, original))
  assert.ok(follows(signed, signed))
  assert.equal(follows({ ...signed, version: 12, box: original.box }, signed, true), false)
  assert.equal(
    follows({ ...signed, box: JSON.parse(stage(session, session.entries).snapshot).box }, signed),
    false,
  )
  assert.equal(follows({ ...signed, version: 4, auth: signed.master }, signed), false)
  assert.equal(follows({ ...signed, version: 4, epoch: 2 }, signed), false)
  assert.ok(follows({ ...signed, version: 4, epoch: 2 }, signed, true))
  assert.equal(follows({ ...signed, version: 4, epoch: 1 }, { ...signed, epoch: 2 }, true), false)
})
test('wire keys cannot be repeated, aliased with escapes or buried past the depth bound', async () => {
  for (const raw of [
    '{"epoch":1,"epoch":1}',
    '{"items":[{"id":"a","id":"b"}]}',
    '{"version":1,"\\u0076ersion":2}',
    '['.repeat(17) + '0' + ']'.repeat(17),
  ]) {
    assert.throws(() => wireJSON(raw))
    await assert.rejects(limitedJSON(new Response(raw)))
  }
  const clean = { items: [{ id: 'a' }, { id: '"x":4,{}[]' }], version: 2 }
  assert.deepEqual(wireJSON(JSON.stringify(clean)), clean)
})
