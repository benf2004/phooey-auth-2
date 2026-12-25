import { fixture, appURL } from './live-fixture.mjs'
import { entry, generate } from '../src/core.js'
import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { markDocument, insertCode } from '../extension/fill.js'
const directory = resolve('packages/chrome')
const profile = await mkdtempDisposable(resolve(tmpdir(), 'pa-chrome-'))
const launch = () =>
  chromium.launchPersistentContext(profile.path, {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + directory, '--load-extension=' + directory],
  })
let context = await launch()
context.setDefaultTimeout(7000)
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const path = 'chrome-extension://' + new URL(worker.url()).hostname + '/popup.html'
  const page = await context.newPage()
  page.on('pageerror', (e) => console.error(e.message.slice(0, 120)))
  const ready = async (p = page) => p.waitForSelector('body[data-ready]')
  const locked = async (p = page) => {
    await ready(p)
    await p.waitForSelector('#open')
    assert.equal(await p.locator('.row,input[type=file],input[type=password]').count(), 0)
  }
  const row = entry({ issuer: 'Live', account: 'team@example.test', seed: 'JBSWY3DPEHPK3PXP' })
  const second = { ...row, issuer: 'Work', seed: 'JBSWY3DPEHPK3PXQ', digits: 8 }
  const html = await fixture([row], 'Personal')
  const otherHtml = await fixture([second], 'Business')
  await context.route('https://cdn.brandfetch.io/**', (r) => r.abort())
  await context.route('https://auth.phooey.foo/**', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: r.request().url().endsWith('/other') ? otherHtml : html,
    }),
  )
  await context.route('https://auth.phooey.foo.example.test/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: html }),
  )
  await worker.evaluate(async () => {
    await chrome.storage.local.set({ backup: { text: 'unused legacy ciphertext' } })
  })
  const unrelated = context.pages()[0]
  await unrelated.goto('https://auth.phooey.foo.example.test/')
  await page.goto(path)
  await locked()
  await page.evaluate(() => {
    chrome.tabs.create = async ({ url }) => {
      document.body.dataset.destination = url
    }
    window.close = () => {}
  })
  await page.click('#open')
  await page.waitForFunction(() => !!document.body.dataset.destination)
  assert.equal(await page.getAttribute('body', 'data-destination'), appURL)
  await page.close()
  const app = await context.newPage()
  await app.goto(appURL)
  const live = await context.newPage()
  await live.goto(path)
  await live.bringToFront()
  await live.waitForSelector('.code:not(:empty)')
  const digits = async () => (await live.textContent('.code')).replace(' ', '')
  assert([generate(row), generate(row, Date.now() - 1000)].includes(await digits()))
  await live.click('#refresh')
  await app.waitForFunction(() => window.refreshed)
  await app.evaluate(() => {
    window.vault.entries = window.vault.entries.map((r) => ({ ...r, issuer: 'Renamed', favorite: true }))
  })
  await live.getByText('Renamed ★').waitFor()
  await app.evaluate(() => {
    window.vault.entries = []
  })
  await live.getByText('No codes yet.', { exact: false }).waitFor()
  await app.evaluate((row) => {
    window.vault.entries = [row]
  }, row)
  await live.getByText('Live', { exact: true }).last().waitFor()
  await live.waitForSelector('.row')
  await app.evaluate(() => {
    window.vault = { ...window.vault }
  })
  await live
    .locator('.row')
    .click()
    .catch(() => {})
  await locked(live)
  assert.equal(await live.locator('.success').count(), 0)
  const other = await context.newPage()
  await other.goto(appURL + 'other')
  await live.bringToFront()
  await live.reload()
  await live.waitForSelector('#choices button')
  assert.equal(await live.locator('#choices button').count(), 2)
  assert.equal(await live.locator('.row').count(), 0)
  await live.getByRole('button', { name: 'Business' }).click()
  await live.waitForSelector('.code:not(:empty)')
  assert.equal(await live.textContent('.name'), 'Work')
  assert.equal((await digits()).length, 8)
  await other.close()
  await locked(live)
  await live.click('#retry')
  await live.waitForSelector('#choices button')
  assert.equal(await live.locator('.row').count(), 0)
  await live.getByRole('button', { name: 'Use Personal, Live' }).click()
  await live.waitForSelector('.row')
  await app.evaluate(() => {
    window.vault = null
  })
  await locked(live)
  await app.close()
  await live.click('#retry')
  await locked(live)
  await worker.evaluate(async () => {
    const local = await chrome.storage.local.get(null)
    if (
      JSON.stringify(local) !== JSON.stringify({ backup: { text: 'unused legacy ciphertext' } }) ||
      Object.keys(await chrome.storage.session.get(null)).length
    )
      throw Error('Unexpected persisted data')
  })
  console.log(
    'Web open, exact app origin, live edits, deletion, switching, independent tabs, lock, close, refresh and absence of retained credentials passed.',
  )
  const test = await context.newPage()
  const origin = 'https://example.test'
  await test.route(origin + '/**', (r) => r.fulfill({ contentType: 'text/html', body: '<form></form>' }))
  await test.goto(origin)
  const fields = [
    '<input autocomplete="one-time-code">',
    Array(6).fill('<input maxlength="1" aria-label="OTP">').join(''),
    '<input aria-label="OTP"><input placeholder="Verification code">',
    '<input disabled autocomplete="one-time-code">',
    '<input readonly autocomplete="one-time-code">',
    '<div style="opacity:0"><input autocomplete="one-time-code"></div>',
    '<input autocomplete="one-time-code" maxlength="5">',
    Array(5).fill('<input maxlength="1" aria-label="OTP">').join(''),
    '<input autocomplete="one-time-code"><input autocomplete="one-time-code">',
  ]
  for (const [i, html] of fields.entries()) {
    await test.setContent('<form>' + html + '</form>')
    const token = crypto.randomUUID()
    await test.evaluate(
      ({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, location.href),
      {
        fn: String(markDocument),
        origin,
        token,
      },
    )
    const fill = () =>
      test.evaluate(({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, '012345'), {
        fn: String(insertCode),
        origin,
        token,
      })
    assert.equal(await fill(), i < 2)
    assert.equal(await fill(), false)
    assert.equal(
      await test.locator('input').evaluateAll((nodes) => nodes.map((x) => x.value).join('')),
      i < 2 ? '012345' : '',
    )
  }
  await test.setContent('<form><input autocomplete="one-time-code"></form>')
  const navigateToken = crypto.randomUUID()
  assert.equal(
    await test.evaluate(
      ({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, location.href),
      { fn: String(markDocument), origin, token: navigateToken },
    ),
    true,
  )
  await test.evaluate(() => history.pushState(null, '', '/other-page'))
  assert.equal(
    await test.evaluate(({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, '123456'), {
      fn: String(insertCode),
      origin,
      token: navigateToken,
    }),
    false,
  )
  assert.equal(await test.inputValue('input'), '')
  const otp = '<input maxlength="1" aria-label="OTP">'
  const cases = [
    ['path round trip', '<input autocomplete="one-time-code">', true],
    ['unlabeled initial', otp.repeat(5) + '<input maxlength="1" name="middleInitial">'],
    ['postal identifier', otp.repeat(5) + '<input maxlength="1" id="zip">'],
    ['unrelated initial', otp.repeat(5) + '<input maxlength="1" aria-label="Middle initial">'],
    [
      'unrelated field',
      otp.repeat(3) + '<input name="postal" autocomplete="postal-code" maxlength="1">' + otp.repeat(2),
    ],
    [
      'incomplete split',
      otp.repeat(5) + '<input maxlength="1" disabled aria-label="OTP"><input maxlength="1">',
    ],
    ['contradictory type', '<input autocomplete="current-password" aria-label="OTP">'],
    ['aria disabled', '<input autocomplete="one-time-code" aria-disabled="true">'],
    ['aria readonly', '<input autocomplete="one-time-code" aria-readonly="true">'],
  ]
  const unexpected = []
  for (const [name, html, moved] of cases) {
    await test.setContent('<form>' + html + '</form>')
    const token = crypto.randomUUID()
    await test.evaluate(
      ({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, location.href),
      { fn: String(markDocument), origin, token },
    )
    if (moved)
      await test.evaluate(() => {
        const original = location.href
        history.pushState(null, '', '/step-2')
        history.replaceState(null, '', original)
      })
    const filled = await test.evaluate(
      ({ fn, origin, token }) => (0, eval)('(' + fn + ')')(origin, token, '012345'),
      { fn: String(insertCode), origin, token },
    )
    if (filled || (await test.locator('input').evaluateAll((nodes) => nodes.some((n) => n.value))))
      unexpected.push(name)
  }
  assert.deepEqual(unexpected, [], 'Navigation or an unsuitable field must cancel insertion.')
  console.log('Single, split, ambiguous, hidden, disabled, navigation and one-use checks passed')
  await context.close()
  context = await launch()
  context.setDefaultTimeout(7000)
  const boot = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  assert.equal(
    await boot.evaluate(async () => !!(await chrome.storage.session.get('unlock')).unlock),
    false,
  )
  const restarted = await context.newPage()
  await restarted.goto(path)
  await locked(restarted)
  console.log('Full Chromium restart showed no codes without an unlocked tab.')
} finally {
  await context.close()
  await profile.remove()
}
