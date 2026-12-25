import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const browser = await chromium.launch({ channel: 'chrome' })
const email = crypto.randomUUID() + '@example.test',
  password = 'sample vault only 1234'
const service = async (page, name) => {
  await page.click('.add')
  await page.fill('[name=issuer]', name)
  await page.fill('[name=seed]', 'JBSWY3DPEHPK3PXP')
  await page.click('dialog .primary')
  await page.waitForSelector('dialog', { state: 'hidden', timeout: 3500 })
}
async function synced(p, count) {
  await p.waitForFunction(
    (n) =>
      document.querySelectorAll('.row').length === n &&
      document.getElementById('status').textContent === 'Synced',
    count,
    { timeout: 9000 },
  )
}
async function open(p, create = false) {
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => console.error(e.message.substring(0, 160)))
  await p.goto(origin + (create ? '/sign-up' : '/sign-in'), { waitUntil: 'domcontentloaded' })
  await p.fill('[name=email]', email)
  if (create) {
    await p.click('#access .primary')
    await p.waitForSelector('[name=code]')
    await p.fill('[name=code]', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
    await p.click('#access .primary')
    await p.fill('[name=confirm]', password)
  }
  await p.fill('[name=password]', password)
  await p.click('#access .primary')
  await p.waitForSelector('#vault')
  if (create) {
    await p.waitForSelector('.recovery')
    await p.click('#close')
  }
}
try {
  const context = await browser.newContext()
  const p = await context.newPage()
  await open(p, true)
  const posted = Promise.withResolvers(),
    release = Promise.withResolvers()
  const sent = []
  p.on('request', (r) => {
    if (r.method() === 'PUT' && r.url().endsWith('/v1/vault')) sent.push(r.postDataJSON())
  })
  await p.route(
    '**/v1/vault',
    async (route) => {
      const committed = await route.fetch({
        headers: { ...(await route.request().allHeaders()), origin },
      })
      assert.equal(committed.status(), 200)
      posted.resolve()
      await release.promise
      await route.abort()
    },
    { times: 1 },
  )
  await service(p, 'First')
  await posted.promise
  await service(p, 'Second')
  await service(p, 'Third')
  assert.equal(await p.locator('.row').count(), 3)
  assert.equal(sent.length, 1)
  assert.equal(await p.textContent('#status'), 'Pending sync')
  assert.deepEqual(Object.keys(sent[0]).sort(), ['operation', 'signature', 'snapshot'])
  // Crash after the server committed but before the browser stored an acknowledgment.
  const failed = p.waitForEvent(
    'requestfailed',
    (r) => r.method() === 'PUT' && r.url().endsWith('/v1/vault'),
  )
  release.resolve()
  await failed
  await p.reload({ waitUntil: 'domcontentloaded' })
  await synced(p, 3)
  assert.equal(sent.length, 3)
  assert.deepEqual(sent[0], sent[1])
  assert.notEqual(sent[1].operation, sent[2].operation)
  assert.equal(JSON.parse(sent[2].snapshot).version, JSON.parse(sent[0].snapshot).version + 1)
  console.log(
    'Lost reply, three concurrent local revisions, restart, exact replay and one successor passed',
  )
  const secondary = await browser.newContext()
  const other = await secondary.newPage()
  await open(other)
  await synced(other, 3)
  await service(other, 'Remote')
  await synced(other, 4)
  await service(p, 'Local')
  await p.waitForSelector('dialog[open]')
  assert.equal(await p.textContent('dialog h2'), 'Review changes')
  await p.getByRole('button', { name: 'Reload from cloud' }).click()
  const downloaded = Promise.withResolvers()
  const allowReply = Promise.withResolvers()
  await p.route(
    '**/v1/vault',
    async (route) => {
      const response = await route.fetch({
        headers: { ...(await route.request().allHeaders()), origin },
      })
      downloaded.resolve()
      await allowReply.promise
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const discard = p.getByRole('button', { name: 'Discard changes and lock' })
  await discard.click()
  await downloaded.promise
  assert.equal(await discard.isDisabled(), true)
  await p.getByRole('button', { name: 'Cancel', exact: true }).click()
  assert.equal(await p.textContent('dialog h2'), 'Review changes')
  const received = p.waitForEvent(
    'requestfinished',
    (r) => r.method() === 'GET' && r.url().endsWith('/v1/vault'),
  )
  allowReply.resolve()
  await received
  // Wait for the downloaded response and the following IndexedDB task.
  await p.waitForTimeout(250)
  assert.equal(await p.textContent('dialog h2'), 'Review changes')
  assert.equal(await p.textContent('#status'), 'Review changes')
  assert.equal(await p.locator('.name').filter({ hasText: 'Local' }).count(), 1)
  await p.getByRole('button', { name: 'Merge changes' }).click()
  await synced(p, 5)
  assert.deepEqual(await p.locator('.name').allTextContents(), [
    'First',
    'Local',
    'Remote',
    'Second',
    'Third',
  ])
  console.log('Separate browser conflict, canceled reload and explicit merge passed')
  await service(other, 'Obsolete')
  await other.waitForSelector('dialog[open]')
  await other.getByRole('button', { name: 'Reload from cloud' }).click()
  await other.getByRole('button', { name: 'Discard changes and lock' }).click()
  await other.waitForSelector('[name=password]')
  assert.equal(await other.locator('.row').count(), 0)
  await open(other)
  await synced(other, 5)
  assert.equal(await other.locator('.name').filter({ hasText: 'Obsolete' }).count(), 0)
  console.log('Explicit discard downloads the verified version and locks before reopening')
  // Another tab shares the same IndexedDB revisions, but has its own session.
  const tab = await p.context().newPage()
  await open(tab)
  await synced(tab, 5)
  await service(p, 'Saved in first tab')
  await synced(p, 6)
  await tab.click('.add')
  await tab.fill('[name=issuer]', 'Outdated tab')
  await tab.fill('[name=seed]', 'JBSWY3DPEHPK3PXP')
  await tab.click('dialog .primary')
  await tab.waitForSelector('#error:not(:empty)')
  assert.match(await tab.textContent('#error'), /another tab/)
  await tab.close()
  console.log('A stale tab could not replace the committed local revision')

  const reading = Promise.withResolvers(),
    releaseRead = Promise.withResolvers()
  await other.route(
    '**/v1/vault',
    async (route) => {
      const remote = await route.fetch({ headers: { ...(await route.request().allHeaders()), origin } })
      reading.resolve()
      await releaseRead.promise
      await route.fulfill({ response: remote })
    },
    { times: 1 },
  )
  await other.click('#cloudSettings')
  await other.getByRole('button', { name: 'Sync now' }).click()
  await reading.promise
  await service(other, 'While downloading')
  releaseRead.resolve()
  await other.getByRole('button', { name: 'Merge changes' }).waitFor()
  assert.ok((await other.locator('.name').allTextContents()).includes('While downloading'))
  await other.getByRole('button', { name: 'Merge changes' }).click()
  await synced(other, 7)
  console.log('Late download preserved a newer local edit and required explicit review')

  const neighbor = await other.context().newPage()
  await open(neighbor)
  await synced(neighbor, 7)
  let premature = 0
  await neighbor.route('**/v1/vault', (route) => {
    premature++
    return route.abort()
  })
  const networkFailures = []
  await other.route('**/v1/vault', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    networkFailures.push(Date.now())
    if (networkFailures.length === 1) {
      await route.fulfill({ status: 429, headers: { 'Retry-After': '5' }, body: '{}' })
    } else await route.continue()
  })
  await service(other, 'Retry safely')
  await other
    .waitForResponse((r) => r.url().endsWith('/v1/vault') && r.status() === 429, { timeout: 500 })
    .catch(() => {})
  await other.locator('#notice').filter({ hasText: 'Sync will retry at' }).waitFor()
  await neighbor.evaluate(() => window.dispatchEvent(new Event('online')))
  await neighbor.locator('#status').filter({ hasText: 'Sync paused' }).waitFor({ timeout: 1800 })
  assert.equal(premature, 0)
  await neighbor.close()
  await other.click('#cloudSettings')
  await other
    .locator('dialog')
    .getByText(/Changes saved here. Sync will retry at/)
    .waitFor()
  await other.getByRole('button', { name: 'Review pending changes' }).click()
  await other.reload({ waitUntil: 'domcontentloaded' })
  await other.waitForSelector('#vault')
  await other.waitForFunction(() => document.querySelectorAll('.row').length === 8)
  assert.equal(await other.textContent('#status'), 'Saved here')
  await other.click('#cloudSettings')
  await other
    .locator('dialog')
    .getByText(/Changes saved here. Sync will retry at/)
    .waitFor()
  await other.getByRole('button', { name: 'Review pending changes' }).click()
  await synced(other, 8)
  assert.equal(networkFailures.length, 2)
  assert.ok(networkFailures[1] - networkFailures[0] >= 4990)
  console.log('Retry-After survived another tab reconnecting, two manual attempts and a page reload')
  const mobile = await browser.newPage({ viewport: { width: 320, height: 680 } })
  await open(mobile)
  await synced(mobile, 8)
  async function editFirst(page, issuer, domain) {
    await page.getByRole('button', { name: 'Manage accounts', exact: true }).click()
    await page.getByRole('button', { name: 'Edit First', exact: true }).click()
    await page.fill('dialog [name=issuer]', issuer)
    await page.fill('dialog [name=domains]', domain)
  }
  await editFirst(mobile, 'On this device', 'mobile.example.test')
  await editFirst(other, 'Online service', 'cloud.example.test')
  await other.getByRole('button', { name: 'Save changes' }).click()
  await synced(other, 8)
  await mobile.getByRole('button', { name: 'Save changes' }).click()
  await mobile.waitForSelector('dialog select')
  const message = await mobile.textContent('dialog')
  for (const name of ['On this device', 'mobile.example.test', 'Online service', 'cloud.example.test'])
    assert(message.includes(name))
  assert(!message.includes('JBSWY3DPEHPK3PXP'))
  assert(await mobile.locator('dialog').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  await mobile.getByRole('button', { name: 'Merge changes' }).click()
  assert.match(await mobile.textContent('#error'), /Choose a version/)
  await mobile.selectOption('dialog select', 'both')
  await mobile.getByRole('button', { name: 'Merge changes' }).click()
  await synced(mobile, 9)
  await mobile.click('#manage')
  await mobile.getByRole('button', { name: 'Edit Online service', exact: true }).click()
  assert.equal(await mobile.inputValue('dialog [name=domains]'), '')
  await mobile.click('#close')
  await mobile.click('#manage')
  await mobile.getByRole('button', { name: 'Edit On this device', exact: true }).click()
  assert.equal(await mobile.inputValue('dialog [name=domains]'), 'mobile.example.test')
  await mobile.close()
  console.log('Narrow conflict comparison, required choice and independent domain approvals passed')
  await other.click('#cloudSettings')
  await other.context().setOffline(true)
  await other.getByRole('button', { name: 'Sign out of this browser', exact: true }).click()
  await other.waitForSelector('#access input[name=email]')
  assert.equal(await other.locator('.row').count(), 0)
  const tickets = () =>
    other.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('pa.logout.'))
        .map((k) => Object.keys(JSON.parse(localStorage[k])).sort()),
    )
  assert.deepEqual(await tickets(), [['revoke', 'route', 'session', 'until']])
  const sentRevoke = other.waitForResponse((r) => r.url().endsWith('/logout/pending') && r.ok())
  await other.context().setOffline(false)
  await sentRevoke
  await other.waitForFunction(() => !Object.keys(localStorage).some((k) => k.startsWith('pa.logout.')))
  console.log('Offline sign-out locked immediately and sent only the revocation ticket after reconnect')
} finally {
  await browser.close()
}
