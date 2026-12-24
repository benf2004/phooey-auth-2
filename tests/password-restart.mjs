import { chromium } from 'playwright'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const directory = await mkdtemp(join(tmpdir(), 'pa-restart-'))
const email = crypto.randomUUID() + '@example.test'
const old = 'example password initial 123',
  next = 'example password second 456'
let context, p
async function open(path = '/sign-in') {
  if (context) await context.close()
  context = await chromium.launchPersistentContext(directory, { channel: 'chrome', headless: true })
  p = await context.newPage()
  p.setDefaultTimeout(9000)
  await p.goto(origin + path, { waitUntil: 'domcontentloaded' })
}
const click = (label) => p.getByRole('button', { name: label, exact: true }).first().click()
const set = (key, v) => p.fill('[name=' + key + ']', v)
async function interrupt(commit) {
  const reached = Promise.withResolvers()
  await p.click('#cloudSettings')
  await click('Change password')
  await set('current', old)
  await set('password', next)
  await set('confirm', next)
  await p.route('**/v1/security/password', async (route) => {
    try {
      if (commit) assert.equal((await route.fetch()).status(), 200)
      reached.resolve(route.request().postData())
      // The browser will close with the response still outstanding.
    } catch (e) {
      reached.reject(e)
    }
  })
  await p.click('dialog .primary')
  const timer = setTimeout(() => reached.reject(Error('No staged change')), 9000)
  const body = await reached.promise
  clearTimeout(timer)
  assert.ok(!body.includes(old) && !body.includes(next))
  await open()
  await p.waitForSelector('#access [name=password]')
  await p.getByRole('heading', { name: 'Password change' }).waitFor()
  assert.equal(await p.locator('.row').count(), 0)
  return body
}
try {
  await open('/sign-up')
  await set('email', email)
  await click('Send verification code')
  await p.waitForSelector('[name=code]')
  await set('code', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
  await click('Verify')
  await set('password', old)
  await set('confirm', old)
  await click('Create account')
  await p.waitForSelector('.recovery')
  await p.click('#close')
  await p.click('.add')
  await set('issuer', 'Restart')
  await set('seed', 'JBSWY3DPEHPK3PXP')
  await p.click('dialog .primary')
  await p.waitForFunction(
    () => document.querySelector('.row') && document.querySelector('#status').textContent === 'Synced',
  )
  await interrupt(false)
  await context.setOffline(true)
  await click('Cancel password change')
  await p.getByText(/Cancellation is pending/).waitFor()
  await context.setOffline(false)
  await click('Retry cancellation')
  await p.getByText(/Change canceled/).waitFor()
  await set('password', old)
  await click('Sign in')
  await p.waitForSelector('.row')
  const body = await interrupt(true)
  await p.getByText(/Your password changed/).waitFor()
  await set('password', old)
  await click('Reopen vault')
  await p.getByText(/Enter the new password chosen/).waitFor()
  assert.equal(await p.locator('.row').count(), 0)
  const replay = p.waitForRequest('**/v1/security/password')
  await set('password', next)
  await click('Reopen vault')
  assert.equal((await replay).postData(), body)
  await p.waitForSelector('.recovery')
  assert.equal(await p.textContent('.name'), 'Restart')
  await p.click('#close')
  await p.click('#lock')
  await p.waitForSelector('[name=email]')
  await set('password', next)
  await click('Sign in')
  await p.waitForSelector('.row')
  console.log(
    'Password change survived two full browser restarts, offline cancellation, wrong-password denial and exact replay.',
  )
} finally {
  await context?.close()
}
