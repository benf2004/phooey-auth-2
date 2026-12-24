import s from 'libsodium-wrappers-sumo'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  protectKey,
  revealKey,
  currentKeys,
  dataKey,
  passwordMaster,
  storedSigningKey,
} from '../src/key-envelopes.js'
import { follows } from '../src/snapshot-wire.ts'
await s.ready
const bytes = () => s.randombytes_buf(32),
  base = (n) => s.to_base64(s.randombytes_buf(n), s.base64_variants.ORIGINAL)
const id = () => crypto.randomUUID(),
  token = () => s.to_hex(bytes())
const password = bytes(),
  master = bytes(),
  seed = bytes(),
  key = bytes()
const p = {
  owner: id(),
  vault: id(),
  epoch: 3,
  salt: base(16),
  publicKey: base(32),
  version: 7,
  box: 'UEhPT0VZ',
}
p.master = protectKey(p, 'password', master, password)
const auth = protectKey(p, 'auth', key, master),
  signing = protectKey(p, 'signing', seed, master)
p.auth = auth + '.' + signing
test('each access record checks its purpose and stable identity across edits', () => {
  assert(currentKeys(p))
  assert.equal(p.master.length, 202)
  assert.equal(p.auth.length, 405)
  assert(s.memcmp(passwordMaster(p, password), master))
  assert(s.memcmp(dataKey({ ...p, version: 8 }, master), key))
  assert(s.memcmp(storedSigningKey(p, master), seed))
  assert.notEqual(protectKey(p, 'auth', key, master), auth)
  for (const patch of [
    { epoch: 4 },
    { owner: id() },
    { vault: id() },
    { salt: base(16) },
    { publicKey: base(32) },
    { auth: signing + '.' + auth },
  ]) {
    const q = { ...p, ...patch }
    assert.throws(() => dataKey(q, master))
    assert.throws(() => storedSigningKey(q, master))
  }
  assert.throws(() => passwordMaster(p, bytes()))
})
test('key parser rejects noncanonical encoding, mixed generations and downgrade', () => {
  const old = { ...p, master: base(72), auth: base(72), version: 9, epoch: 4 }
  assert.equal(currentKeys(old), false)
  assert(!follows(old, p, true))
  for (const patch of [
    { master: old.master },
    { auth: old.auth },
    { auth: p.auth + '=' },
    { master: p.master.slice(0, -1) + 'B' },
    { auth: p.auth.replace('.k1.', '/k1.') },
  ]) {
    assert.throws(() => currentKeys({ ...p, ...patch }))
  }
  assert.throws(() => revealKey(p, 'password', old.master, password))
  const altered = p.master.slice(0, 36) + (p.master[36] === 'A' ? 'B' : 'A') + p.master.slice(37)
  assert.throws(() => passwordMaster({ ...p, master: altered }, password))
})
test('recovery, device and tab records bind every slot identifier and expiration', () => {
  for (const [purpose, slot] of [
    ['recovery', [id(), '4']],
    ['device', [id(), id()]],
    ['tab', [token(), token(), token(), '1798089843000']],
  ]) {
    const record = protectKey(p, purpose, master, key, ...slot)
    assert(s.memcmp(revealKey(p, purpose, record, key, ...slot), master))
    assert.throws(() => revealKey(p, 'auth', record, key))
    assert.throws(() => revealKey(p, purpose, record, key, ...slot.slice(1)))
    for (const [i, element] of slot.entries()) {
      const other =
        element.length === 64 ? token() : element.length === 36 ? id() : String(Number(element) + 1)
      assert.throws(() => revealKey(p, purpose, record, key, ...slot.with(i, other)))
    }
  }
})
