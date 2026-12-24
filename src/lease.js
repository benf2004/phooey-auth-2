// Locks must also reach a page suspended during a broadcast, a fresh reload
// and an unlock that is still waiting for its first network reply.
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
export const lockName = (profile) => 'pa.lock.' + profile
export function accessId(profile) {
  if (typeof profile !== 'string' || !uuid.test(profile)) throw Error('Reopen this profile.')
  return localStorage.getItem(lockName(profile))
}
export function newAccess(profile) {
  const id = crypto.randomUUID()
  localStorage.setItem(lockName(profile), id)
  return id
}
export function matchesAccess(profile, access) {
  try {
    return typeof access === 'string' && uuid.test(access) && accessId(profile) === access
  } catch {
    return false
  }
}
export function invalidate(profile, access) {
  if (!matchesAccess(profile, access)) return false
  try {
    newAccess(profile)
  } catch {
    try {
      localStorage.removeItem(lockName(profile))
    } catch {}
  }
  return true
}
// Never extend an unlock on refresh, reauthentication or password change.
// A wall clock catches sleep. Elapsed page time also bounds a slow system clock.
const maximum = 15 * 60 * 1000
export function beginLease(s, restored) {
  const profile = restored ? restored.profile : s.profile.id
  const access = restored ? restored.access : s.access
  if (!matchesAccess(profile, access)) return false
  const now = Date.now()
  const until = s.cloud.until
  const stop = restored ? restored.stop : Math.min(until, now + maximum)
  if (
    !Number.isSafeInteger(until) ||
    !Number.isSafeInteger(stop) ||
    stop > until ||
    stop > now + maximum ||
    stop <= now ||
    (restored && (!Number.isSafeInteger(restored.seen) || restored.seen > now))
  )
    return false
  s.lease = { profile, access, stop, seen: now, elapsedStop: performance.now() + stop - now }
  return true
}
export function withinLease(s) {
  const t = s.lease,
    now = Date.now()
  if (
    !t ||
    t.profile !== s.profile.id ||
    !matchesAccess(t.profile, t.access) ||
    now < t.seen ||
    now >= t.stop ||
    performance.now() >= t.elapsedStop
  ) {
    if (t) t.stop = 0
    return false
  }
  t.seen = now
  return true
}
export function leaseFields(s) {
  const { stop, seen, elapsedStop } = s.lease
  s.lease.stop = Math.min(stop, Math.floor(Date.now() + elapsedStop - performance.now()))
  return { seen, stop: s.lease.stop, profile: s.lease.profile, access: s.lease.access }
}
