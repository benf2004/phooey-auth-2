// Called only in the web app's main world. There is deliberately no external
// message listener, cross-origin channel, secret export or session capability.
export function liveTab({ current, lock, generate, refresh }) {
  const ids = new WeakMap()
  function token(object) {
    if (!ids.has(object)) ids.set(object, crypto.randomUUID())
    return ids.get(object)
  }
  return (request) => {
    const s = current()
    if (!s) return { state: 'locked' }
    const session = token(s),
      revision = token(s.entries)
    const state = {
      state: 'open',
      session,
      revision,
      label: s.demo ? 'Sample vault' : s.cloud?.email || s.profile.name,
      status: s.demo
        ? 'Sample'
        : s.blocked
          ? 'Review sync'
          : s.pending
            ? 'Pending sync'
            : s.offline || s.disconnected
              ? 'Offline'
              : 'Live',
      until: s.lease?.stop ?? null,
    }
    if (request.op === 'status') return state
    if (request.session !== session) return { state: 'changed' }
    if (request.op === 'lock') {
      lock()
      return { state: 'locked' }
    }
    if (request.op === 'refresh') {
      refresh(s)
      return state
    }
    if (request.op === 'list') {
      return {
        ...state,
        rows: s.entries.map(({ issuer, account, favorite, domains, period }, index) => ({
          issuer,
          account,
          favorite,
          domains: [...(domains || [])],
          period,
          index,
        })),
      }
    }
    // Committed edits and downloads replace the array. Old positions then
    // become invalid, even if a different account occupies the same slot.
    if (
      request.op !== 'codes' ||
      request.revision !== revision ||
      !Array.isArray(request.indices) ||
      request.indices.length > 64
    )
      return { state: 'changed' }
    const now = Date.now()
    const codes = request.indices.map((index) => {
      if (!Number.isInteger(index) || index < 0 || index >= s.entries.length) throw Error()
      const e = s.entries[index]
      return { digits: generate(e, now), end: (Math.floor(now / 1000 / e.period) + 1) * 1000 * e.period }
    })
    return { ...state, codes }
  }
}
