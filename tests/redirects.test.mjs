import assert from 'node:assert/strict'
import test from 'node:test'
import redirects from '../redirects/worker.js'

const request = (path, init) => redirects.fetch(new Request('https://auth2.phooey.foo' + path, init))

test('numbered bookmarks redirect only to their canonical host', () => {
  const response = request('/sign-in/link')
  assert.equal(response.status, 302)
  assert.equal(response.headers.get('location'), 'https://auth.phooey.foo/sign-in/link')
  const file = redirects.fetch(new Request('https://getauth2.phooey.foo/downloads/phooey-chrome.zip'))
  assert.equal(file.headers.get('location'), 'https://getauth.phooey.foo/downloads/phooey-chrome.zip')
  assert.equal(new URL(request('//other.test').headers.get('location')).host, 'auth.phooey.foo')
  assert.equal(redirects.fetch(new Request('https://other.test/')).status, 404)
})

test('retired origins never forward API requests or credentials', () => {
  for (const response of [
    request('/v1/session'),
    request('/api/vault'),
    request('/sign-up', { method: 'POST' }),
    request('/', { headers: { Authorization: 'Bearer fixture' } }),
  ]) {
    assert.equal(response.status, 410)
    assert.equal(response.headers.get('location'), null)
  }
})
