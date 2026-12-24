import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveTab } from '../src/live-tab.js'
const secret = 'test-only-secret'
const row = { issuer: 'Example', account: 'Me', seed: secret, domains: ['example.test'], period: 30 }
function setup() {
  let current = { profile: { name: 'Test' }, entries: [row], key: secret }
  const ask = liveTab({
    current: () => current,
    lock: () => {
      current = null
    },
    generate: (e) => (e === row ? '012345' : '654321'),
    refresh() {},
  })
  return {
    ask,
    edit: () => (current.entries = [{ ...row, domains: [] }]),
    switchTab: () => (current = { ...current }),
  }
}
test('live tab returns display metadata and current digits only', () => {
  const { ask } = setup()
  const { session, revision } = ask({ op: 'status' })
  assert.equal(ask({ op: 'list' }).state, 'changed')
  const list = ask({ op: 'list', session })
  assert(!JSON.stringify(list).includes(secret))
  assert.deepEqual(list.rows[0].domains, ['example.test'])
  const request = { op: 'codes', session, revision, indices: [0] }
  assert.equal(ask(request).codes[0].digits, '012345')
  assert(!JSON.stringify(ask(request)).includes(secret))
  assert.equal(ask({ ...request, indices: Array(65).fill(0) }).state, 'changed')
  assert.throws(() => ask({ ...request, indices: [-1] }))
  assert.equal(ask({ ...request, op: 'export' }).state, 'changed')
})
test('edits, switching profiles and locking invalidate earlier requests', () => {
  const { ask, edit, switchTab } = setup()
  const request = { ...ask({ op: 'status' }), op: 'codes', indices: [0] }
  edit()
  assert.equal(ask(request).state, 'changed')
  const next = { ...ask({ op: 'status' }), op: 'codes', indices: [0] }
  assert.equal(ask(next).codes[0].digits, '654321')
  switchTab()
  assert.equal(ask(next).state, 'changed')
  assert.equal(ask({ ...next, op: 'lock' }).state, 'changed')
  const { session } = ask({ op: 'status' })
  assert(session)
  ask({ session, op: 'lock' })
  assert.equal(ask(next).state, 'locked')
})
