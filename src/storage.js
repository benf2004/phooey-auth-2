import { accessId, newAccess, lockName, matchesAccess } from './lease.js'
import { follows } from './snapshot-wire.ts'
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('phooey-local-preview-1', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('vaults', { keyPath: 'id' })
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(Error('Local storage unavailable.'))
})
export async function profiles() {
  const connection = await db
  return new Promise((resolve, reject) => {
    const request = connection.transaction('vaults').objectStore('vaults').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(Error('Could not load profiles.'))
  })
}
export async function save(profile) {
  const connection = await db
  return new Promise((resolve, reject) => {
    const tx = connection.transaction('vaults', 'readwrite'),
      store = tx.objectStore('vaults')
    tx.onabort = () =>
      reject(Error('Could not save. Check storage or unlock again to load other changes.'))
    tx.oncomplete = () => resolve()
    const get = store.get(profile.id)
    get.onsuccess = () => {
      if ((get.result?.version ?? 0) !== profile.version - 1) {
        tx.abort()
        return
      }
      store.put(profile)
    }
  })
}

// Store the owner index, current download, revision and encrypted outbox in
// one strict transaction. A removed profile retains just a revision fence.
const outbox = new Promise((resolve, reject) => {
  const req = indexedDB.open('phooey-encrypted-outbox-1', 2)
  req.onupgradeneeded = () => {
    const db = req.result
    if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending')
    const profiles = db.createObjectStore('profiles', { keyPath: 'email' })
    profiles.createIndex('owner', 'owner', { unique: true })
    profiles.createIndex('vault', 'vault', { unique: true })
  }
  req.onsuccess = () => {
    req.result.onversionchange = () => req.result.close()
    resolve(req.result)
  }
  req.onblocked = () => reject(Error('Close other preview tabs, then reopen this app.'))
  req.onerror = () => reject(Error('Could not open the encrypted store.'))
})
async function read(store, key, db = outbox) {
  const connection = await db
  return new Promise((resolve, reject) => {
    const q = connection.transaction(store).objectStore(store).get(key)
    q.onsuccess = () => resolve(q.result)
    q.onerror = () => reject(Error('Unable to read this profile.'))
  })
}
export const queue = (vault) => read('pending', vault)
export async function marker(email) {
  const saved = await read('profiles', email)
  return { revision: saved?.revision, id: saved?.id, access: saved?.id ? accessId(saved.id) : null }
}
export function unchanged(expected) {
  return !expected.id || accessId(expected.id) === expected.access
}

// Read the previous development cache only until the first successful migration.
const legacy = new Promise((resolve, reject) => {
  const req = indexedDB.open('phooey-cloud-copies-1', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('copies')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(Error('Cannot open the old browser cache.'))
})
export async function cached(email) {
  const row = await read('profiles', email)
  return row ? row.remote : read('copies', email, legacy)
}
async function removeLegacy(email) {
  const db = await legacy
  return new Promise((resolve, reject) => {
    const tx = db.transaction('copies', 'readwrite')
    tx.objectStore('copies').delete(email)
    tx.oncomplete = resolve
    tx.onabort = () => reject(Error('Cannot clear prior cache.'))
  })
}
function changed() {
  return Object.assign(Error('This profile changed in another tab. Reopen it before editing.'), {
    stale: true,
  })
}
async function atomic(email, vault, mutate) {
  const connection = await outbox
  return new Promise((resolve, reject) => {
    const tx = connection.transaction(['profiles', 'pending'], 'readwrite', { durability: 'strict' })
    const profiles = tx.objectStore('profiles'),
      pending = tx.objectStore('pending')
    const current = profiles.get(email),
      queued = pending.get(vault)
    let outcome, failure
    queued.onsuccess = () => {
      try {
        outcome = mutate(current.result, queued.result, profiles, pending)
      } catch (e) {
        failure = e
        tx.abort()
      }
    }
    tx.oncomplete = () => resolve(outcome)
    tx.onabort = () =>
      reject(failure ?? Error('Could not save this copy. Check browser storage and reopen the vault.'))
  })
}
export async function bind(s, current, expected) {
  const { email, p } = s.cloud
  const state = await atomic(email, p.vault, (old, pending, profiles) => {
    if (
      !current() ||
      old?.revision !== expected.revision ||
      old?.id !== expected.id ||
      !unchanged(expected)
    )
      throw changed()
    if (s.resumed && (s.lease.profile !== expected.id || s.lease.access !== expected.access))
      throw changed()
    if (old?.remote && (old.owner !== p.owner || old.vault !== p.vault || !follows(p, old.remote, true)))
      throw changed()
    if (old?.removed && (s.disconnected || s.resumed)) throw changed()
    if (s.resumed && (!s.localProfile || old?.id !== s.localProfile)) throw changed()
    const metadata = old?.remote
      ? old
      : { id: crypto.randomUUID(), owner: p.owner, vault: p.vault, email }
    const revision = old?.remote?.version === p.version ? old.revision : crypto.randomUUID()
    const access = expected.access ?? newAccess(metadata.id)
    if (!matchesAccess(metadata.id, access)) throw changed()
    const retry = metadata.syncAfter > Date.now() ? metadata.syncAfter : 0
    profiles.put({ ...metadata, revision, remote: p, syncAfter: retry })
    return { revision, id: metadata.id, access, pending, retry }
  })
  s.access = state.access
  s.profile.id = state.id
  s.revision = state.revision
  s.pending = state.pending
  s.holdUntil = s.retryAt = state.retry
  await removeLegacy(email).catch(() => {})
}
export async function syncDeadline(s) {
  const row = await read('profiles', s.cloud.email)
  return row?.id === s.profile.id && row.vault === s.cloud.p.vault ? row.syncAfter || 0 : 0
}
// Rate limits belong to a local profile. Never replace a newer encrypted
// revision or revive a removed profile when a late response arrives.
export async function deferSync(s, until) {
  const { email, p } = s.cloud
  return atomic(email, p.vault, (old, _, profiles) => {
    if (!old?.remote || old.id !== s.profile.id || old.vault !== p.vault || old.owner !== p.owner)
      return until
    const syncAfter = Math.max(old.syncAfter || 0, until)
    profiles.put({ ...old, syncAfter })
    return syncAfter
  })
}
export async function persist(s, remote, pending, current, passwordChange = false) {
  const { email, p } = s.cloud
  const expected = s.revision,
    revision = crypto.randomUUID()
  await atomic(email, p.vault, (old, prior, profiles, queue) => {
    if (
      !current() ||
      old?.id !== s.profile.id ||
      old?.revision !== expected ||
      old?.owner !== remote.owner ||
      old?.vault !== remote.vault ||
      !follows(remote, old.remote, passwordChange) ||
      (passwordChange && (pending || prior || remote.epoch !== old.remote.epoch + 1)) ||
      prior?.operation !== s.pending?.operation
    )
      throw changed()
    profiles.put({ ...old, remote, revision })
    if (pending) queue.put(pending, p.vault)
    else queue.delete(p.vault)
  })
  s.revision = revision
}
export async function forget(email, expected, current) {
  const copy = await cached(email)
  const id = await atomic(email, copy?.vault ?? 'empty', (old, _, profiles, pending) => {
    if (
      !current() ||
      old?.revision !== expected.revision ||
      old?.id !== expected.id ||
      !unchanged(expected)
    )
      throw changed()
    if (copy) pending.delete(copy.vault)
    profiles.put({ email, removed: true, revision: crypto.randomUUID() })
    return old?.id
  })
  if (id) localStorage.removeItem(lockName(id))
  await removeLegacy(email)
  return id
}
