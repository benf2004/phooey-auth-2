const hosts = new Map([
  ['auth2.phooey.foo', 'auth.phooey.foo'],
  ['getauth2.phooey.foo', 'getauth.phooey.foo'],
])

export default {
  fetch(request) {
    const url = new URL(request.url)
    const target = hosts.get(url.host)
    if (!target) return new Response(null, { status: 404 })
    if (
      !['GET', 'HEAD'].includes(request.method) ||
      /^\/(api|v1|\.well-known)(\/|$)/i.test(url.pathname) ||
      request.headers.has('Authorization')
    )
      return new Response(null, { status: 410, headers: { 'Cache-Control': 'no-store' } })

    url.protocol = 'https:'
    url.host = target
    return new Response(null, {
      status: 302,
      headers: { Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
    })
  },
}
