import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const base = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(10000)
  const page = async (path = '/sign-in') => {
    const p = await ctx.newPage()
    await p.goto(base + path, { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('[name=email]')
    return p
  }
  const first = await page('/sign-up')
  const email = crypto.randomUUID() + '@example.test'
  const password = 'test account password 123'
  const click = (p, text) => p.getByRole('button', { name: text, exact: true }).first().click()
  const input = (p, name, value) => p.fill('[name=' + name + ']', value)
  const resume = async (p) => {
    await p.waitForSelector('#vault')
    await p.waitForFunction(() => !!sessionStorage.getItem('pa.resume'))
    return p.evaluate(() => JSON.parse(sessionStorage.getItem('pa.resume')))
  }
  const locked = async (p) => {
    await p.waitForSelector('[name=email]')
    assert.equal(await p.locator('.row').count(), 0)
    assert.equal(await p.locator('dialog[open]').count(), 0)
    assert.equal(await p.evaluate(() => sessionStorage.getItem('pa.resume')), null)
  }
  const login = async (p) => {
    await input(p, 'email', email)
    await input(p, 'password', password)
    await click(p, 'Sign in')
    return resume(p)
  }
  await input(first, 'email', email)
  await click(first, 'Send verification code')
  await first.waitForSelector('[name=code]')
  await input(first, 'code', (await first.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
  await click(first, 'Verify')
  await input(first, 'password', password)
  await input(first, 'confirm', password)
  await click(first, 'Create account')
  await first.waitForSelector('.recovery')
  await first.click('#close')
  const before = await resume(first)
  assert.ok(before.stop <= before.until && before.stop <= before.seen + 900000)
  const copy = await page()
  let attempts = 0
  copy.on('request', (r) => {
    if (r.url().endsWith('/session/resume')) attempts++
  })
  await copy.evaluate((data) => sessionStorage.setItem('pa.resume', JSON.stringify(data)), before)
  await copy.reload({ waitUntil: 'domcontentloaded' })
  await locked(copy)
  assert.equal(attempts, 0)
  await first.reload({ waitUntil: 'domcontentloaded' })
  const after = await resume(first)
  assert.ok(after.handle !== before.handle, 'One-use handle must rotate')
  assert.equal(after.until, before.until)
  assert.ok(after.stop <= before.stop, 'Local deadline must never advance')
  console.log(
    'A concurrent tab stayed locked. Same-tab reload rotated the handle and preserved the deadline.',
  )
  await login(copy)
  await copy.click('#lock')
  await Promise.all([locked(first), locked(copy)])
  console.log('Manual lock concealed both windows for the same saved profile.')
  await login(first)
  await first.route('**/v1/security', (r) => r.fulfill({ status: 401, json: { error: 'Expired' } }), {
    times: 1,
  })
  await first.click('#cloudSettings')
  await locked(first)
  console.log(
    'Opening security settings after a session rejection immediately locked the affected profile.',
  )
  const lease = await login(first)
  await first.clock.setFixedTime(new Date(lease.stop - 2000))
  await click(first, 'Add account')
  await input(first, 'issuer', 'Private text')
  await first.clock.setFixedTime(new Date(lease.stop))
  await first.evaluate(() => window.dispatchEvent(new Event('focus')))
  await locked(first)
  assert.equal(await first.locator('dialog input').count(), 0)
  await first.reload({ waitUntil: 'domcontentloaded' })
  await locked(first)
  const another = await page()
  const record = await login(another)
  await another.clock.setFixedTime(new Date(record.seen - 5000))
  await another.evaluate(() => window.dispatchEvent(new Event('focus')))
  await locked(another)
  console.log('Expiry cleared the open form and resume state. A backward clock also locked the vault.')
} finally {
  await browser.close()
}
