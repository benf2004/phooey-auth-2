import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

if (!process.env.PA_INTEGRATION) throw Error('Use the isolated integration runner.')
const b = await chromium.launch({ channel: 'chrome' })
try {
  const p = await b.newPage({ viewport: { width: 1024, height: 800 } })
  p.setDefaultTimeout(7500)
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const type = (name, value) => p.fill('[name=' + name + ']', value)
  const hidden = () => p.locator('dialog').waitFor({ state: 'hidden' })
  const email = 'maya@example.test'
  const password = crypto.randomUUID()
  let prepared = 0,
    activated = 0,
    proofs = 0
  const errors = []
  p.on('pageerror', (e) => errors.push(e.name))
  p.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path === '/v1/recovery/prepare') prepared++
    if (path === '/v1/recovery/activate') activated++
    if (path === '/v1/session/reauth') proofs++
  })
  async function signup(account) {
    await p.goto('http://127.0.0.1:8796/sign-up')
    await type('email', account)
    await click('Send verification code')
    await p.waitForSelector('[name=code]')
    await type('code', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
    await click('Verify')
    await type('confirm', password)
    await type('password', password)
    await click('Create account')
  }
  await signup(email)
  const code = await p.inputValue('.recovery')
  const download = p.waitForEvent('download')
  await click('Download text file')
  const saved = await download
  const data = await readFile(await saved.path(), 'utf8')
  await saved.delete()
  assert(data.includes(code) && data.includes('Activate') && data.includes('private'))
  assert.equal(activated, 0)
  // Simulate the five-minute boundary in the client. Proofs, sessions and slot
  // checks still run against the actual local Worker.
  const stale = () => p.clock.setFixedTime(new Date(Date.now() + 360000))
  await stale()
  await p.check('dialog input[type=checkbox]')
  await click('Activate code')
  await p.waitForFunction(
    () =>
      document.querySelector('dialog [name=current],dialog .err:not(:empty),#error:not(:empty)') ||
      !document.querySelector('dialog').open,
  )
  if (!(await p.locator('dialog [name=current]').count()))
    throw Error(
      'Password prompt missing. View ' +
        (await p.textContent('dialog h2')) +
        ' ' +
        (await p.locator('dialog .err').allTextContents()).join(' '),
    )
  assert.equal(
    await p.locator('.recovery').count(),
    1,
    'The password prompt discarded the only open copy.',
  )
  const preserved = async () => {
    assert((await p.inputValue('.recovery')) === code)
    assert(await p.isChecked('dialog input[type=checkbox]'))
    assert.equal(prepared, 1)
  }
  await preserved()
  await type('current', 'incorrect password for this test')
  await click('Activate code')
  await p.locator('dialog .err').filter({ hasText: 'Check your current password' }).waitFor()
  await preserved()
  assert.equal(await p.inputValue('dialog [name=current]'), '')
  assert.equal(activated, 0)
  await p.route('**/v1/recovery/activate', (r) => r.abort(), { times: 1 })
  await type('current', password)
  await click('Activate code')
  await p
    .locator('dialog .err')
    .filter({ hasText: /try again/i })
    .waitFor()
  await preserved()
  assert.equal(proofs, 2)
  assert.equal(activated, 1)
  // The simulated wall clock remains ahead of the Worker on retry.
  await click('Activate code')
  await p.locator('dialog [name=current]').waitFor()
  await preserved()
  await type('current', password)
  await click('Activate code')
  await hidden()
  assert.equal(activated, 2)
  assert.equal(prepared, 1)
  console.log(
    'Password refresh, wrong-password retry and failed activation preserved the original code.',
  )
  const relogin = async (secret = code) => {
    await p.click('#lock')
    await p.clock.setFixedTime(new Date())
    await p.waitForSelector('[name=password]')
    assert.equal(await p.locator('.recovery').count(), 0)
    assert(
      !(await p.evaluate(
        (code) =>
          [document.body.innerHTML, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some(
            (v) => v.includes(code),
          ),
        secret,
      )),
    )
    const check = p.waitForResponse((r) => r.url().endsWith('/v1/security'))
    await type('password', password)
    await click('Sign in')
    await p.waitForSelector('#vault')
    await check
  }
  await relogin()
  assert.equal(await p.locator('.recovery-offer:visible').count(), 0)
  await p.click('#cloudSettings')
  await p.getByText('Recovery code active', { exact: true }).waitFor()
  await p.click('#close')
  await p.click('#lock')
  await signup('studio@example.test')
  const second = await p.inputValue('.recovery')
  assert(second !== code)
  await p.click('#close')
  await relogin(second)
  const offer = p.getByRole('button', { name: 'Finish recovery setup' })
  await offer.waitFor()
  const fit = async () =>
    assert(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('.recovery-offer button')].every(
            (b) => !b.clientWidth || (b.clientHeight >= 44 && b.scrollWidth <= b.clientWidth),
          ),
      ),
    )
  const capture = async (name) => {
    if (!process.env.PA_CAPTURE) return
    assert.equal(await p.locator('.recovery').count(), 0)
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: process.env.PA_CAPTURE + '/Recovery-' + name + '.png', fullPage: true })
  }
  await fit()
  await capture('Desktop')
  await click('Dismiss recovery reminder')
  await offer.waitFor({ state: 'hidden' })
  await relogin(second)
  await p.setViewportSize({ width: 320, height: 700 })
  await offer.waitFor()
  await click('Switch to Midnight')
  await fit()
  await capture('Mobile')
  await offer.click()
  await p.getByText('studio@example.test', { exact: true }).first().waitFor()
  await capture('Activate')
  await type('code', code)
  await click('Activate code')
  await p.locator('dialog .err').filter({ hasText: 'Check the profile' }).waitFor()
  assert.equal(activated, 2)
  const loadFile = async (contents) => {
    const picker = p.waitForEvent('filechooser')
    await click('Choose recovery file')
    await (
      await picker
    ).setFiles({
      name: 'phooey-recovery.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(contents),
    })
  }
  const mobileFile =
    'phooey! auth recovery code\r\n\r\n' +
    second +
    '\r\n\r\nKeep this file private and separate from your email.'
  for (const bad of [
    Buffer.alloc(8193, 97),
    mobileFile + '\n' + code,
    'other file\n' + code,
    mobileFile + '\0',
    Buffer.from([255]),
    second.slice(0, -1),
  ]) {
    await loadFile(bad)
    await p.locator('dialog .err').filter({ hasText: 'one valid recovery code' }).waitFor()
    assert.equal(await p.inputValue('[name=code]'), '')
    assert.equal(activated, 2)
  }
  await loadFile('\ufeff' + mobileFile)
  await p.getByText('Recovery file loaded', { exact: true }).waitFor()
  assert.equal(await p.inputValue('[name=code]'), second)
  assert.equal(await p.locator('[name=code]').getAttribute('type'), 'password')
  assert.equal(await p.inputValue('dialog input[type=file]'), '')
  assert.equal(activated, 2)
  assert(await p.locator('dialog').evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  await click('Activate code')
  await hidden()
  await offer.waitFor({ state: 'hidden' })
  assert.equal(activated, 3)
  assert.equal(prepared, 2)
  console.log(
    'The saved file survived lock and dismissal. Another profile’s code was rejected without an activation request.',
  )
  await p.click('#secure')
  await p.setViewportSize({ width: 1024, height: 800 })
  await p.route('**/v1/recovery/prepare', (r) => r.abort(), { times: 1 })
  await signup('personal@example.test')
  await p.getByText('Couldn’t prepare a recovery code. Check your connection and try again.').waitFor()
  await p.click('#close')
  await relogin()
  await click('Set up recovery')
  await p.getByText('No active recovery code', { exact: true }).waitFor()
  await click('Set up recovery code')
  await p.waitForSelector('.recovery')
  assert.equal(prepared, 4)
  assert.equal(activated, 3)
  await stale()
  await p.check('dialog input[type=checkbox]')
  await click('Activate code')
  await p.waitForSelector('dialog [name=current]')
  const arrived = p.waitForRequest((r) => r.url().endsWith('/v1/session/reauth/start')),
    release = Promise.withResolvers()
  const before = proofs
  await p.route(
    '**/v1/session/reauth/start',
    async (r) => {
      await release.promise
      await r.continue()
    },
    { times: 1 },
  )
  await type('current', password)
  await click('Activate code')
  await arrived
  await p.click('#close')
  await p.click('#cloudSettings')
  const done = p.waitForResponse((r) => r.url().endsWith('/v1/session/reauth/start'))
  release.resolve()
  assert.equal((await done).status(), 200)
  await p.waitForTimeout(800)
  assert.equal(proofs, before, 'A closed recovery view still refreshed password verification.')
  assert.equal(activated, 3)
  assert.equal(await p.textContent('dialog h2'), 'Account and security')
  assert.equal(await p.locator('.recovery').count(), 0)
  console.log(
    'Closing the dialog during a delayed reauthentication challenge prevented password proof and activation.',
  )
  await p.click('#close')
  await p.click('#lock')
  assert.equal(await p.locator('.recovery-offer button').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Missing preparation was offered again after password sign-in. Lock cleared the reminder.')
} finally {
  await b.close()
}
