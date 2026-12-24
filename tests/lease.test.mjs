import test from 'node:test'
import assert from 'node:assert/strict'
import {
  beginLease,
  withinLease,
  leaseFields,
  lockName,
  newAccess,
  invalidate,
  matchesAccess,
} from '../src/lease.js'

// Each test gets isolated storage. Do not touch any actual browser profile.
function browser(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const records = new Map()
  const store = {
    getItem: (k) => records.get(k) ?? null,
    setItem: (k, v) => records.set(k, v),
    removeItem: (k) => records.delete(k),
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  return store
}
function session() {
  const id = crypto.randomUUID()
  const s = { profile: { id }, access: newAccess(id), cloud: { until: Date.now() + 900000 } }
  assert(beginLease(s))
  return s
}
test('an earlier lock cannot invalidate a later unlock or another profile', (t) => {
  browser(t)
  const a = session(),
    b = session()
  const saved = leaseFields(a)
  assert(invalidate(a.profile.id, a.access))
  assert(!withinLease(a))
  assert(!beginLease(a, saved))
  const replacement = localStorage.getItem(lockName(a.profile.id))
  assert(!invalidate(a.profile.id, a.access))
  assert(matchesAccess(a.profile.id, replacement))
  assert(withinLease(b))
})
test('a reload reuses the original deadline and requires both local identifiers', (t) => {
  const storage = browser(t)
  const a = session()
  const saved = leaseFields(a)
  const next = { cloud: a.cloud, profile: a.profile }
  assert(beginLease(next, saved))
  assert(withinLease(next))
  assert(leaseFields(next).stop <= saved.stop)
  for (const override of [
    { profile: crypto.randomUUID() },
    { access: undefined },
    { access: crypto.randomUUID() },
    { stop: a.cloud.until + 1 },
    { seen: Date.now() + 60000 },
  ]) {
    assert(!beginLease({ cloud: a.cloud }, { ...saved, ...override }))
  }
  storage.removeItem(lockName(a.profile.id))
  assert(!beginLease({ cloud: a.cloud }, saved))
  assert(!withinLease(next))
})
test('an unavailable marker closes the current view and a failed rotation removes the previous marker', (t) => {
  const storage = browser(t)
  const a = session(),
    b = session()
  storage.setItem = () => {
    throw Error('Storage is full')
  }
  assert(invalidate(a.profile.id, a.access))
  assert.equal(storage.getItem(lockName(a.profile.id)), null)
  assert(!withinLease(a))
  const read = storage.getItem
  storage.getItem = () => {
    throw Error('Storage disabled')
  }
  assert(!withinLease(b))
  storage.getItem = read
  assert(!withinLease(b))
})
