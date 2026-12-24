import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 680 } })
  page.setDefaultTimeout(7500)
  let sends = 0,
    completions = 0
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('request', (r) => {
    if (r.url().endsWith('/v1/signup/send')) sends++
    if (r.url().endsWith('/v1/signup/complete')) completions++
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const field = (name) => page.locator('#access [name=' + name + ']')
  const alert = (pattern) => page.locator('#access .err').filter({ hasText: pattern }).waitFor()
  const fit = async () =>
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  const email = 'studio+mail@example.test'
  await page.goto('http://127.0.0.1:8796/', { waitUntil: 'domcontentloaded' })
  await click('Create account')
  await field('email').fill('two..dots@example.test')
  await click('Send verification code')
  await alert(/valid email/)
  assert.equal(sends, 0)
  const longEmail = 'a'.repeat(64) + '@example.test'
  await field('email').fill(longEmail)
  await click('Send verification code')
  await field('code').waitFor()
  await fit()
  await click('Change email')
  assert.equal(await field('email').inputValue(), longEmail)
  await field('email').fill(email.toUpperCase())
  await click('Send verification code')
  await field('code').waitFor()
  assert.equal(await page.textContent('#access strong'), email)
  await field('code').fill('001234')
  const intercept = (status) =>
    page.route('**/v1/signup/verify', (r) => r.fulfill({ status, json: {} }), { times: 1 })
  await intercept(425)
  await click('Verify')
  await alert(/delivery confirmation/)
  assert.equal(await field('code').inputValue(), '001234')
  await fit()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({
    path: '../../work/check-email.png',
    fullPage: true,
    style: '#access p.muted:not(.destination) {display:none}',
    maskColor: '#e3edf5',
  })
  await intercept(410)
  await click('Verify')
  await alert(/send another code/i)
  for (let i = 0; i < 2; i++) {
    const current = await field('code').elementHandle()
    await click('Send another code')
    await current.waitForElementState('hidden')
    assert.equal(await field('code').inputValue(), '')
  }
  assert.equal(sends, 4)
  await field('code').fill((await page.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
  await click('Verify')
  for (const [p, c] of [
    [14, 14],
    [15, 16],
    [15, 15],
  ]) {
    await field('password').fill('x'.repeat(p))
    await field('confirm').fill('x'.repeat(c))
    await click('Create account')
    await alert(p !== c || p < 15 ? /matching passwords/ : /too common/)
    assert.equal(completions, 0)
  }
  const passphrase = 'Maple river 42🌱'
  assert.equal([...passphrase].length, 15)
  await field('password').fill(passphrase)
  await field('confirm').fill(passphrase)
  await click('Create account')
  await page.waitForSelector('.recovery')
  assert.equal(completions, 1)
  await fit()
  await page.check('input[type=checkbox]')
  await click('Activate code')
  await page.waitForSelector('dialog', { state: 'hidden' })
  await page.click('#secure')
  await field('email').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Phone-width address validation, retries, resend, password confirmation, activation and lock passed.',
  )
} finally {
  await browser.close()
}
