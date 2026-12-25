import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { unpack } from '../src/backup.js'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const b = await chromium.launch({ channel: 'chrome' })
const email = crypto.randomUUID() + '@example.test'
const old = 'sample vault password 1234',
  current = 'another sample password 4567'
const click = (page, name) => page.getByRole('button', { name, exact: true }).first().click()
const signIn = async (page, password, create = false) => {
  page.setDefaultTimeout(9500)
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
async function add(page, name) {
  await page.click('.add')
  await page.fill('dialog [name=issuer]', name)
  await page.fill('dialog [name=seed]', 'JBSWY3DPEHPK3PXP')
  await page.click('dialog .primary')
  await page.waitForSelector('dialog', { state: 'hidden' })
}
try {
  const a = await b.newPage(),
    peer = await b.newPage()
  await signIn(a, old, true)
  await add(a, 'Original')
  await a.waitForFunction(() => document.querySelector('#status').textContent === 'Synced')
  await signIn(peer, old)
  await peer.waitForSelector('.row')
  await a.context().setOffline(true)
  await add(a, 'Queued')
  await add(a, 'Newest')
  assert.equal(await a.textContent('#status'), 'Pending sync')
  await a.click('#lock')
  await a.waitForSelector('#access [name=password]')
  await peer.click('#cloudSettings')
  await click(peer, 'Change password')
  for (const [name, value] of Object.entries({ current: old, password: current, confirm: current }))
    await peer.fill('dialog [name=' + name + ']', value)
  await click(peer, 'Change password')
  await peer.waitForSelector('.recovery')
  await peer.click('#close')
  await a.context().setOffline(false)
  let uploads = 0
  a.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/v1/vault')) uploads++
  })
  await signIn(a, current)
  await a.waitForSelector('dialog [name=old]')
  assert.equal(await a.textContent('dialog h2'), 'Unsynced edits')
  await click(a, 'Reload from cloud')
  await click(a, 'Cancel')
  await click(a, 'Later')
  await a.click('#cloudSettings')
  await a.fill('dialog [name=old]', current)
  await click(a, 'Download backup')
  await a.waitForSelector('dialog form .err:not(:empty)')
  await a.fill('dialog [name=old]', old)
  const next = a.waitForEvent('download')
  await click(a, 'Download backup')
  const file = await next
  const text = await readFile(await file.path(), 'utf8')
  await file.delete()
  assert(!text.includes('Queued'))
  assert.deepEqual((await unpack(text, old)).map((e) => e.issuer).sort(), [
    'Newest',
    'Original',
    'Queued',
  ])
  await add(peer, 'After review')
  await peer.waitForFunction(() => document.querySelector('#status').textContent === 'Synced')
  await click(a, 'Reload from cloud')
  await a.route('**/v1/vault', (route) => route.abort(), { times: 1 })
  await click(a, 'Discard changes and lock')
  await a.waitForSelector('#error:not(:empty)')
  await click(a, 'Cancel')
  await a.waitForSelector('dialog [name=old]')
  await click(a, 'Reload from cloud')
  await click(a, 'Discard changes and lock')
  await a.waitForSelector('#access [name=password]')
  assert.equal(await a.locator('.row').count(), 0)
  await signIn(a, current)
  await a.waitForSelector('.row')
  assert.deepEqual(await a.locator('.name').allTextContents(), ['After review', 'Original'])
  assert.equal(uploads, 0)
  assert.equal(await a.textContent('#status'), 'Synced')
  // Recover only the missing edits from the export taken with the previous password.
  await a.click('.add')
  await click(a, 'Import file, QR image or links')
  await a
    .locator('dialog [type=file]')
    .setInputFiles({ name: 'unsynced.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  await click(a, 'Review import')
  await a.fill('dialog [name=password]', current)
  await click(a, 'Review accounts')
  await a.getByText('Cannot open this backup.', { exact: false }).waitFor()
  assert.equal(await a.locator('.import-review').count(), 0)
  await a.fill('dialog [name=password]', old)
  await click(a, 'Review accounts')
  await a.getByText(/1 already here/).waitFor()
  assert.equal(await a.locator('dialog strong').first().textContent(), email)
  assert.deepEqual((await a.locator('.import-review strong').allTextContents()).sort(), [
    'Newest',
    'Queued',
  ])
  assert.equal(uploads, 0)
  await click(a, 'Add 2 accounts')
  await a.waitForFunction(
    () =>
      document.querySelectorAll('.row').length === 4 &&
      document.querySelector('#status').textContent === 'Synced',
  )
  assert.equal(uploads, 1)
  await peer.click('#cloudSettings')
  await click(peer, 'Sync now')
  await peer.waitForFunction(() => document.querySelectorAll('.row').length === 4)
  assert.deepEqual((await peer.locator('.name').allTextContents()).sort(), [
    'After review',
    'Newest',
    'Original',
    'Queued',
  ])
  console.log(
    'Previous-password import merged two missing edits in a single upload and preserved both current entries on the peer.',
  )
  console.log(
    'Remote password change, two pending writes, previous-password export, canceled and failed reloads, latest verified adoption and lock passed.',
  )
} finally {
  await b.close()
}
