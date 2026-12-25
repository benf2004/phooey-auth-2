// Keep the CDN offline for the entire test. Only observe requested public
// domains. Exercise the same import and clipboard actions as the real list.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import catalog from '../src/catalog.json' with { type: 'json' }
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 760 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const domains = [],
    errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('https://cdn.brandfetch.io/**', async (route) => {
    const request = route.request()
    assert.equal(request.headers().referer, origin + '/')
    assert.equal(new URL(request.url()).searchParams.get('c'), catalog.clientId)
    domains.push(new URL(request.url()).pathname.split('/')[2])
    await route.abort()
  })
  await page.goto(origin + '/#demo')
  await page.waitForSelector('.row[aria-description]')
  const expected = catalog.domains.split(' ').sort()
  for (let n = 0; n < 100 && domains.length < expected.length; n++) await page.waitForTimeout(50)
  assert.deepEqual(domains.slice().sort(), expected)
  const links = Array.from(
    { length: 2992 },
    (_, i) =>
      'otpauth://totp/Zeta' +
      String(i).padStart(4, '0') +
      '%3Aalias' +
      i +
      '?secret=JBSWY3DPEHPK3PXP&digits=7&period=45',
  ).join('\n')
  await page.click('.add')
  await page.getByRole('button', { name: 'Import file, QR image or links' }).click()
  await page.fill('dialog [name=links]', links)
  await page.getByRole('button', { name: 'Review import', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.import-review li').length === 2992)
  await page.getByRole('button', { name: 'Add 2992 accounts' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.row').length === 3000)
  const list = page.locator('.row'),
    last = list.last()
  await list.first().locator('.code').filter({ hasText: /\d/ }).waitFor()
  const rendered = () => page.locator('.row[aria-description]').count()
  assert((await rendered()) < 20)
  assert.equal(await last.locator('.code').textContent(), '')
  await last.scrollIntoViewIfNeeded()
  await last.locator('.code').filter({ hasText: /\d/ }).waitFor()
  assert.match(await last.locator('.code').textContent(), /^\d{4} \d{3}$/)
  assert.equal(await list.first().locator('.code').textContent(), '')
  assert((await rendered()) < 20)
  const measurements = await page.evaluate(async () => {
    const buttons = Array.from(document.querySelectorAll('.row')).slice(-2)
    const samples = []
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
    for (let i = 0; i < 40; i++) {
      const button = buttons[i % 2]
      const before = button.getBoundingClientRect()
      if (before.bottom > innerHeight || before.top < 0) throw Error('Sample not visible')
      const start = performance.now()
      button.querySelector(i % 2 ? '.email' : '.service').click()
      while (!button.classList.contains('success') && performance.now() - start < 1500) await frame()
      await frame()
      samples.push(performance.now() - start)
      if (
        document.querySelectorAll('.row.success').length !== 1 ||
        !button.querySelector('.confirm').getClientRects().length ||
        !document
          .querySelector('#speak')
          .textContent.includes(button.querySelector('.email').textContent) ||
        Math.abs(before.height - button.getBoundingClientRect().height) > 1
      )
        throw Error('Unexpected copy feedback')
    }
    return samples.sort((a, b) => a - b)
  })
  console.log(
    'Web copy feedback, 3,000 accounts, 40 alternating clicks, p95 ms',
    Math.round(measurements[37]),
  )
  await last.locator('.service').click()
  await last.locator('.confirm').waitFor()
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^\d{7}$/)
  await page.fill('input[type=search]', 'Zeta2991')
  assert.equal(await list.count(), 1)
  assert.equal(await last.locator('.service').textContent(), 'Z')
  await page.fill('input[type=search]', 'ALIAS2991')
  assert.equal(await list.count(), 1)
  assert.deepEqual(domains.sort(), expected)
  await page.click('#lock')
  assert.equal(await list.count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    '3,000 rows with the CDN offline. Only visible digits rendered, the final row copied, search worked, the fixed catalog stayed unchanged and lock cleared the list.',
  )
} finally {
  await browser.close()
}
