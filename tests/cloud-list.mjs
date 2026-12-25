import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const b = await chromium.launch({ channel: 'chrome' })
const email = crypto.randomUUID() + '@example.test'
const password = 'sample account test 1234'
const click = (page, name) => page.getByRole('button', { name, exact: true }).first().click()
const signIn = async (page, password, create = false) => {
  page.setDefaultTimeout(30000)
  await page.goto(origin + (create ? '/sign-up' : '/sign-in'), { waitUntil: 'domcontentloaded' })
  await page.fill('[name=email]', email)
  if (create) {
    await page.click('#access .primary')
    await page.waitForSelector('[name=code]')
    await page.fill('[name=code]', (await page.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
    await page.click('#access .primary')
    await page.fill('[name=confirm]', password)
  }
  await page.fill('[name=password]', password)
  await page.click('#access .primary')
  await page.waitForSelector('#vault')
  if (create) {
    await page.waitForSelector('.recovery')
    await page.click('#close')
  }
}

try {
  const page = await b.newPage()
  async function visibleError() {
    const close = await page.locator('#close').boundingBox()
    assert.ok(close && close.y >= 0 && close.y + close.height <= 568)
    const error = await page.locator('#error').boundingBox()
    assert.ok(
      error && error.y >= 0 && error.y + error.height <= 568,
      'Error must be visible on a short screen. Position ' + JSON.stringify(error),
    )
    assert(await page.locator('dialog').evaluate((el) => el.clientWidth === el.scrollWidth))
  }
  const errors = []
  const writes = []
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().endsWith('/v1/vault')) {
      const raw = request.postDataJSON().snapshot
      writes.push({
        clear: raw.includes('JBSWY3DPEHPK3PXP') || raw.includes('Orchid'),
        signed: JSON.parse(raw).box.startsWith('UEhPT0VZ'),
      })
    }
  })
  await page.route('https://cdn.brandfetch.io/**', (r) => r.abort())
  await signIn(page, password, true)
  assert(await page.locator('#empty .add').isVisible())
  assert(await page.locator('#vault nav').isHidden())
  assert(await page.locator('.tools').isHidden())
  const upload = async (long) => {
    const links = Array.from(
      { length: 3000 },
      (_, i) =>
        'otpauth://totp/Orchid' +
        String(i).padStart(4, '0') +
        '%3A' +
        (long ? 'a'.repeat(192) + 'é'.repeat(8) : 'alias' + i) +
        '?secret=JBSWY3DPEHPK3PXP&digits=7&period=45',
    ).join('\n')
    await page.click('.add')
    await click(page, 'Import file, QR image or links')
    await page.setInputFiles('dialog input[type=file]', {
      name: 'synthetic.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(links),
    })
    await click(page, 'Review import')
    await page.waitForFunction(() => document.querySelectorAll('.import-review li').length === 3000)
    await page.click('.transfer-actions .primary')
  }
  await page.setViewportSize({ width: 320, height: 568 })
  await upload(true)
  await page.locator('#error').filter({ hasText: 'size limit' }).waitFor()
  await visibleError()
  assert.equal(writes.length, 0)
  assert.equal(await page.locator('.row').count(), 0)
  await page.click('#close')
  await upload(false)
  const synced = () =>
    page.waitForFunction(
      () =>
        document.querySelectorAll('.row').length === 3000 &&
        document.querySelector('#status').textContent === 'Synced',
    )
  await synced()
  assert(await page.locator('#vault nav').isVisible())
  assert(await page.locator('.tools').isVisible())
  assert.deepEqual(writes, [{ clear: false, signed: true }])
  await page.click('.add')
  await page.fill('dialog [name=issuer]', 'Over limit')
  await page.fill('dialog [name=seed]', 'JBSWY3DPEHPK3PXP')
  await page.click('dialog .primary')
  await page.locator('#error').filter({ hasText: '3,000' }).waitFor()
  await visibleError()
  if (process.env.PA_CAPTURE)
    await page.screenshot({ path: process.env.PA_CAPTURE + '/capacity-error.png' })
  await page.click('#close')
  await synced()
  assert.equal(writes.length, 1)
  await page.reload()
  await synced()
  await page.fill('input[type=search]', 'alias2999')
  await page
    .locator('.row .code')
    .filter({ hasText: /^\d{4} \d{3}$/ })
    .waitFor()
  assert.equal(await page.locator('.row').count(), 1)
  assert.equal(await page.locator('.row .name').textContent(), 'Orchid2999')
  assert.deepEqual(errors, [])
  assert.equal(writes.length, 1)
  console.log(
    'Chrome rejected the oversize import before upload, synced 3,000 entries once, refused a 3,001st and reopened the final code after reload.',
  )
} finally {
  await b.close()
}
