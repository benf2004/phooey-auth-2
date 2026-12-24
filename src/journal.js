// The local envelope never contains the plaintext password, recovery seed, or vault key.
// The replacement password must unlock the staged snapshot before resubmission.
const connection = new Promise((resolve, reject) => {
  const req = indexedDB.open('phooey-recovery-1', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('journal')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(Error('Recovery storage unavailable.'))
})
export async function journal(change, scope = '') {
  const db = await connection
  const box = 'envelope' + scope,
    keyName = 'device' + scope
  let envelope, key
  if (change && typeof change === 'object') {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(JSON.stringify(change)),
    )
    envelope = { iv, data, id: change.request.operation }
  }
  const row = await new Promise((resolve, reject) => {
    const tx = db.transaction('journal', 'readwrite', { durability: 'strict' }),
      store = tx.objectStore('journal')
    const a = store.get(box),
      b = store.get(keyName)
    tx.oncomplete = () => resolve([a.result, b.result])
    tx.onabort = () => reject(Error('Finish the pending security change first.'))
    if (envelope) {
      store.add(envelope, box)
      store.add(key, keyName)
    }
    if (typeof change === 'string')
      a.onsuccess = () => {
        if (a.result?.id === change) {
          store.delete(box)
          store.delete(keyName)
        }
      }
  })
  if (change !== undefined || !row[0]) return
  const { iv, data } = row[0]
  const value = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, row[1], data)
  return JSON.parse(new TextDecoder().decode(value))
}

export const passwordJournal = (email, change) =>
  journal(change, '/password/' + email.trim().toLowerCase())
