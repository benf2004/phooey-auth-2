import { chromium } from 'playwright'
import assert from 'node:assert/strict'
if (!process.env.PA_INTEGRATION) throw Error('Use a temporary Worker')
const origin = 'http://127.0.0.1:8796'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const ctx = await browser.newContext()
  ctx.setDefaultTimeout(9500)
  async function open() {
    const p = await ctx.newPage()
    await p.goto(origin + '/sign-in', { waitUntil: 'domcontentloaded' })
    await p.waitForSelector('[name=email]')
    return p
  }
  const click = (p, label) => p.getByRole('button', { name: label, exact: true }).first().click()
  const fill = (p, name, value) => p.fill('[name=' + name + ']', value)
  const ready = async (p) => {
    await p.waitForSelector('#vault')
    await p.waitForFunction(() => !!sessionStorage.getItem('pa.resume'))
    return p.evaluate(() => JSON.parse(sessionStorage.getItem('pa.resume')))
  }
  async function create(p, issuer) {
    const account = {
      email: crypto.randomUUID() + '@example.test',
      password: crypto.randomUUID(),
      issuer,
    }
    await click(p, 'Create account')
    await fill(p, 'email', account.email)
    await click(p, 'Send verification code')
    await p.waitForSelector('[name=code]')
    await fill(p, 'code', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
    await click(p, 'Verify')
    await fill(p, 'password', account.password)
    await fill(p, 'confirm', account.password)
    await click(p, 'Create account')
    await p.waitForSelector('.recovery')
    await p.click('#close')
    await ready(p)
    await p.click('.add')
    await fill(p, 'issuer', issuer)
    await fill(p, 'seed', 'JBSWY3DPEHPK3PXP')
    await p.click('dialog .primary')
    await p.waitForSelector('.row')
    await p.waitForFunction(() => document.querySelector('#status').textContent === 'Synced')
    return account
  }
  async function submit(p, account) {
    await fill(p, 'email', account.email)
    await fill(p, 'password', account.password)
    await click(p, 'Sign in')
  }
  async function login(p, account) {
    await submit(p, account)
    await ready(p)
    assert.equal(await p.textContent('.row .name'), account.issuer)
  }
  async function hold(p, path) {
    const arrived = Promise.withResolvers(),
      release = Promise.withResolvers()
    const timeout = setTimeout(() => arrived.reject(Error('No response for ' + path)), 9000)
    await p.route(
      '**/v1/' + path,
      async (r) => {
        try {
          const response = await r.fetch({ headers: { ...(await r.request().allHeaders()), origin } })
          assert.equal(response.status(), 200)
          arrived.resolve()
          await release.promise
          await r.fulfill({ response })
        } catch (e) {
          arrived.reject(e)
        } finally {
          clearTimeout(timeout)
        }
      },
      { times: 1 },
    )
    return { arrived: arrived.promise, release: release.resolve }
  }
  async function locked(p) {
    await p.waitForFunction(
      () =>
        document.querySelector('#vault:not([hidden])') ||
        (document.querySelector('#access [name=email]') &&
          !document.querySelector('#access button.primary:disabled')),
    )
    assert(await p.locator('#vault').isHidden(), 'A late reply reopened a locked vault')
    assert.equal(await p.locator('.row,dialog[open]').count(), 0)
    assert.equal(await p.evaluate(() => sessionStorage.getItem('pa.resume')), null)
    assert.equal(await p.inputValue('[name=password]'), '')
  }
  const first = await open(),
    a = await create(first, 'Studio')
  const peer = await open(),
    other = await open(),
    b = await create(other, 'Personal')
  const delayed = await hold(peer, 'login/password/finish')
  await submit(peer, a)
  await delayed.arrived
  await first.click('#lock')
  delayed.release()
  await locked(peer)
  await locked(first)
  await ready(other)
  assert.equal(await other.textContent('.row .name'), b.issuer)
  console.log('A lock during password sign-in canceled the late result and left the other account open.')
  await login(first, a)
  await login(peer, a)
  const resume = await hold(peer, 'vault')
  await peer.reload({ waitUntil: 'domcontentloaded' })
  await resume.arrived
  await first.click('#lock')
  resume.release()
  await locked(peer)
  await locked(first)
  await ready(other)
  console.log('A lock during same-tab reload prevented the in-flight snapshot from opening.')
  await login(first, a)
  const old = await ready(first)
  await first.close()
  await login(peer, a)
  await peer.click('#lock')
  await locked(peer)
  const restored = await open()
  let attempts = 0
  restored.on('request', (r) => {
    if (r.url().endsWith('/session/resume')) attempts++
  })
  await restored.evaluate((record) => sessionStorage.setItem('pa.resume', JSON.stringify(record)), old)
  await restored.reload({ waitUntil: 'domcontentloaded' })
  await locked(restored)
  assert.equal(attempts, 0)
  console.log(
    'A tab that missed the broadcast needed a password without sending the prior resume handle.',
  )
  await login(peer, a)
  const switched = await hold(restored, 'login/password/finish')
  await submit(restored, a)
  await switched.arrived
  await click(restored, 'Switch profile')
  await click(restored, b.email)
  await login(restored, b)
  const complete = restored.waitForResponse((r) => r.url().endsWith('/login/password/finish'))
  switched.release()
  await complete
  await restored.waitForTimeout(250)
  assert.equal(await restored.textContent('.row .name'), b.issuer)
  assert.equal((await ready(restored)).profile, (await ready(other)).profile)
  console.log('Changing profiles mid-sign-in discarded the previous response.')

  const commits = []
  peer.on('request', (r) => {
    if (/\/v1\/recovery\/(prepare|activate)$/.test(r.url())) commits.push(r.url().split('/').pop())
  })
  async function cancelDuringChallenge(action) {
    const pending = await hold(peer, 'security/recovery-challenge')
    await click(peer, action)
    await pending.arrived
    await peer.click('#close')
    await peer.click('#cloudSettings')
    const finished = peer.waitForResponse((r) => r.url().endsWith('/security/recovery-challenge'))
    pending.release()
    await finished
    await peer.waitForTimeout(300)
    assert.deepEqual(commits, [], 'The dismissed dialog submitted a security change.')
    assert.equal(await peer.textContent('dialog h2'), 'Account and security')
    assert.equal(await peer.locator('.recovery').count(), 0)
  }
  await peer.click('#cloudSettings')
  await cancelDuringChallenge('Set up recovery code')
  await click(peer, 'Set up recovery code')
  await peer.waitForSelector('.recovery')
  assert.deepEqual(commits.splice(0), ['prepare'])
  await peer.check('dialog input[type=checkbox]')
  await cancelDuringChallenge('Activate code')
  console.log(
    'Closing recovery during either challenge prevented submission and left the next dialog unchanged.',
  )
} finally {
  await browser.close()
}
