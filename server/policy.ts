// Only the value supplied by the Cloudflare edge is passed here.
export function networkIdentity(address: string | null, loopback: boolean) {
  if (!address && loopback) return 'local'
  if (!address || address.length > 45 || !/^[a-fA-F0-9.:]+$/.test(address)) throw Error()
  if (!address.includes(':')) {
    const parts = address.split('.')
    if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255))
      throw Error()
    return address
  }
  const host = new URL('http://[' + address + ']/').hostname
  const mapped = /^\[::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})\]$/.exec(host)
  if (!mapped) return host
  const a = parseInt(mapped[1], 16),
    b = parseInt(mapped[2], 16)
  return [a >> 8, a & 255, b >> 8, b & 255].join('.')
}

export function authenticationRequest(path: string, kind: string | null) {
  return (
    /^\/v1\/(signup|login|recovery)\//.test(path) ||
    /^\/v1\/session\/reauth(?:\/|$)/.test(path) ||
    path === '/v1/security/recovery-challenge' ||
    (kind === 'recovery' && /^\/v1\/operations\/(status|cancel)$/.test(path))
  )
}

export function serving(mode: string | undefined, local: boolean) {
  return mode === 'active' || (local && mode === undefined)
}
