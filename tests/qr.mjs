import { chromium } from 'playwright'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome' })
const path = process.env.PA_QR_IMAGES
if (!path) throw Error('Run bash tests/qr.sh to generate disposable test images.')
const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
p.setDefaultTimeout(8500)
const seed = 'JBSWY3DPEHPK3PXP'
const example =
  'otpauth://totp/Studio%3Amaya%2Bqa%40example.test?digits=7&algorithm=SHA256&secret=' +
  seed +
  '&period=45'
const open = async () => {
  await p.click('.add')
  await p.getByRole('button', { name: 'Import file, QR image or links' }).click()
}
const input = (name) => p.locator('dialog [name=' + name + ']')
const submit = () => p.click('dialog .primary')
const check = async () => {
  await p.getByRole('heading', { name: 'Review account' }).waitFor()
  assert.equal(await input('issuer').inputValue(), 'Studio')
  assert.equal(await input('account').inputValue(), 'maya+qa@example.test')
  assert.equal(await input('domains').inputValue(), '')
  assert.equal(await input('seed').count(), 0)
  assert(!(await p.innerHTML('dialog')).includes(seed))
  await p.getByText('SHA256 · 7 digits · 45s').waitFor()
  assert.equal(await p.locator('.row').count(), 8)
}
const errors = []
p.on('pageerror', (e) => errors.push(e.name))
let leaked = false
p.on('request', (r) => {
  if (r.url().includes(seed) || r.postData()?.includes(seed)) leaked = true
})
try {
  await p.goto('http://127.0.0.1:8794/#demo')
  await p.waitForSelector('.row')
  await open()
  for (const [name, error] of [
    ['blank.png', 'No readable'],
    ['two.png', 'only one'],
    ['unrelated.png', 'TOTP setup link'],
  ]) {
    await input('file').setInputFiles(resolve(path, name))
    await submit()
    await p.locator('#error').filter({ hasText: error }).waitFor()
    assert.equal(await p.locator('.row').count(), 8)
  }
  await input('file').setInputFiles([])
  await input('links').fill(['', example, example, 'bad' + seed, example].join('\n'))
  await submit()
  await p.locator('#error').filter({ hasText: 'Line 4' }).waitFor()
  assert(!(await p.textContent('#error')).includes(seed))
  await input('links').fill(example)
  await submit()
  await check()
  await p.click('#close')
  for (const name of ['setup.png', 'setup.jpg']) {
    await open()
    await input('file').setInputFiles(resolve(path, name))
    await submit()
    await check()
    if (name.endsWith('png')) {
      if (process.env.PA_CAPTURE)
        await p.screenshot({ path: resolve(process.env.PA_CAPTURE, 'QR-Review.png') })
      await p.click('#close')
      assert.equal(await p.locator('.row').count(), 8)
    }
  }
  await input('domains').fill('login.example.test')
  await submit()
  const added = p.locator('.row').filter({ hasText: 'maya+qa@example.test' })
  await added.waitFor()
  await added.locator('.code').filter({ hasText: /\d/ }).waitFor()
  assert(
    await added.evaluate((el) => {
      const box = el.getBoundingClientRect()
      return el.matches(':focus') && box.top >= 0 && box.bottom <= innerHeight + 1
    }),
    'The new account should be focused and visible without a manual scroll.',
  )
  assert.match((await added.locator('.code').textContent()).replace(/\s/g, ''), /^\d{7}$/)
  assert.equal(await p.locator('.row').count(), 9)
  assert(!leaked)
  assert.deepEqual(errors, [])
  console.log(
    'Web QR image and pasted link review, safe errors, cancellation, domain entry, 7 digits and one addition passed.',
  )
} finally {
  await browser.close()
}
