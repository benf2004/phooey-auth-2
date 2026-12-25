import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { unpack } from '../src/backup.js'
import { chromium } from 'playwright'

if (!process.env.PA_INTEGRATION) throw Error('Use the isolated integration runner.')
const browser = await chromium.launch({ channel: 'chrome' })
const p = await browser.newPage()
p.setDefaultTimeout(9000)
const names = ['Personal', 'Studio']
const profiles = names.map((name) => ({
  name,
  email: name.toLowerCase() + '-' + crypto.randomUUID().slice(0, 8) + '@example.test',
  password: crypto.randomUUID(),
}))
const [a, b] = profiles
const click = (name) => p.getByRole('button', { name, exact: true }).click()
const fill = (key, value) => p.fill('[name=' + key + ']', value)
const status = (label) =>
  p.waitForFunction((label) => document.getElementById('status').textContent === label, label)
const visible = async (...expected) => {
  await p.waitForSelector('.row')
  assert.deepEqual((await p.locator('.row .name').allTextContents()).sort(), expected.sort())
}
async function add(name) {
  await p.click('.add')
  await fill('issuer', name)
  await fill('seed', 'JBSWY3DPEHPK3PXP')
  await p.click('dialog .primary')
  await p.waitForSelector('dialog', { state: 'hidden' })
}
async function create(profile) {
  await click('Create account')
  await fill('email', profile.email)
  await click('Send verification code')
  await p.waitForSelector('[name=code]')
  await fill('code', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
  await click('Verify')
  await fill('confirm', profile.password)
  await fill('password', profile.password)
  await click('Create account')
  profile.code = await p.inputValue('.recovery')
  await p.check('dialog input[type=checkbox]')
  await click('Activate code')
  await p.waitForSelector('dialog', { state: 'hidden' })
  await add(profile.name)
  await status('Synced')
  await visible(profile.name)
}
async function unlock(profile) {
  assert.equal(await p.inputValue('[name=email]'), profile.email)
  await fill('password', profile.password)
  await click('Sign in')
  await p.waitForSelector('.row')
}
const forget = () =>
  p
    .locator('.manage')
    .filter({ hasText: a.email })
    .getByRole('button', { name: /^Remove .* from this browser$/ })
    .click()
try {
  await p.goto('http://127.0.0.1:8796/sign-in', { waitUntil: 'domcontentloaded' })
  await create(a)
  await p.click('.profile')
  await create(b)
  await p.click('.profile')
  await click(a.email)
  let recoveryRequests = 0
  p.on('request', (request) => {
    if (request.url().includes('/v1/recovery/')) recoveryRequests++
  })
  await click('Use recovery code')
  await fill('code', b.code)
  await fill('password', a.password + '1')
  await fill('confirm', a.password + '1')
  await click('Reset password')
  await p.locator('#access .err').filter({ hasText: 'different profile' }).waitFor()
  assert.equal(recoveryRequests, 0)
  await click('Return to sign in')
  await unlock(a)
  await visible(a.name)
  await p.click('#cloudSettings')
  await click('Sign out of this browser')
  await p.waitForSelector('[name=email]')
  await p.context().setOffline(true)
  await unlock(a)
  await status('Offline')
  await visible(a.name)
  await add('Offline')
  await status('Pending sync')
  // This is the first export in this browser. The origin and CDN are unavailable.
  const scripts = []
  p.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url().split('/').pop())
  })
  await p.click('#settings')
  await click('Import and export')
  await click('Save encrypted backup')
  await fill('password', a.password)
  await fill('again', a.password)
  const download = p.waitForEvent('download', { timeout: 4500 }).catch(() => null)
  await click('Download backup')
  const file = await download
  assert(file, 'Offline backup unavailable. Additional scripts requested: ' + scripts.join(', '))
  const bytes = await readFile(await file.path(), 'utf8')
  await file.delete()
  const restored = await unpack(bytes, a.password)
  assert.deepEqual(restored.map((e) => e.issuer).sort(), ['Offline', a.name])
  await p.click('.add')
  await click('Import file, QR image or links')
  await fill('links', bytes)
  await click('Review import')
  await fill('password', a.password)
  await click('Review accounts')
  await p.getByText('Added 0 accounts').waitFor()
  await click('Done')
  await p.click('.add')
  await click('Import file, QR image or links')
  const blank = await p.evaluate(() => {
    const image = document.createElement('canvas')
    image.width = image.height = 256
    const ctx = image.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 256, 256)
    return image.toDataURL().split(',')[1]
  })
  await p
    .locator('dialog input[type=file]')
    .setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') })
  await click('Review import')
  await p.locator('#error').filter({ hasText: 'No readable' }).waitFor()
  await p.click('#close')
  assert.deepEqual(scripts, [])
  await status('Pending sync')
  console.log('Offline first export includes unsynced edits and requires no additional scripts.')
  await p.click('.profile')
  await click(b.email)
  await p.context().setOffline(false)
  await unlock(b)
  await visible(b.name)
  await p.click('.profile')
  await click(a.email)
  await unlock(a)
  await status('Synced')
  await visible(a.name, 'Offline')
  await p.click('.profile')
  await forget()
  await click('Cancel')
  await forget()
  await click('Remove from browser')
  await p.getByRole('button', { name: a.email, exact: true }).waitFor({ state: 'detached' })
  await click(b.email)
  await unlock(b)
  await visible(b.name)
  await p.click('.profile')
  await click('Use another account')
  await fill('email', a.email)
  await p.context().setOffline(true)
  await fill('password', a.password)
  await click('Sign in')
  await p.waitForSelector('#access .err:not(:empty)')
  assert.equal(await p.locator('.row').count(), 0)
  await p.context().setOffline(false)
  await unlock(a)
  await status('Synced')
  await visible(a.name, 'Offline')
  console.log(
    'Two browser profiles, recovery isolation, sign-out, pending edits, removal and return passed',
  )
} finally {
  await browser.close()
}
