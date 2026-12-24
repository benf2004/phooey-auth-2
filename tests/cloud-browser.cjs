const pw = require('playwright'),
  assert = require('assert/strict')
;(async () => {
  const b = await pw.chromium.launch({ channel: 'chrome', headless: true })
  const p = await b.newPage({
    viewport: { width: 1210, height: 850 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  p.setDefaultTimeout(7500)
  p.on('pageerror', (e) => console.log(e.message.slice(0, 160)))
  p.on('response', (r) => {
    if (r.url().includes('/v1/')) console.log(new URL(r.url()).pathname, r.status())
  })
  try {
    const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
    const input = (name, value) => p.fill('[name="' + name + '"]', value)
    const email = crypto.randomUUID().slice(0, 7) + '@example.test',
      password = 'test password only 123'
    await p.goto('http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794') + '/', {
      waitUntil: 'domcontentloaded',
    })
    await p.waitForSelector('[name=email]')

    await click('Create account')
    await input('email', email)
    await click('Send verification code')
    await p.waitForSelector('[name=code]')
    await input('code', (await p.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
    await click('Verify')
    await input('confirm', password)
    await input('password', password)
    await click('Create account')

    await p.waitForSelector('.recovery')
    const code = await p.inputValue('.recovery')
    assert.match(code, /^PHOOEY2-/)
    await p.check('input[type=checkbox]')
    await click('Activate code')
    await p.waitForSelector('dialog', { state: 'hidden' })
    await click('Add account')
    await input('issuer', 'GitHub')
    await input('account', 'studio@example.test')
    await input('seed', 'JBSWY3DPEHPK3PXP')
    await p.click('dialog .primary')
    await p.waitForSelector('dialog', { state: 'hidden' })
    await p.waitForSelector('.row')
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.row')
    await p.click('#lock')
    await p.reload({ waitUntil: 'domcontentloaded' })
    await input('email', email)
    await input('password', password)
    await click('Sign in')
    await p.waitForSelector('.row')
    await p.click('.profile')
    await click(email)
    assert.equal(await p.inputValue('[name=email]'), email)
    assert.equal(await p.locator('.row').count(), 0)
    await click('Use recovery code')
    await p.route(
      '**/v1/recovery/commit',
      async (route) => {
        await route.fetch()
        await route.abort()
      },
      { times: 1 },
    )
    const select = p.waitForEvent('filechooser')
    await click('Choose recovery file')
    await (
      await select
    ).setFiles({
      name: 'phooey-recovery.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('phooey! auth recovery code\n\n' + code + '\n\nKeep this file private.'),
    })
    await p.getByText('Recovery file loaded', { exact: true }).waitFor()
    assert.equal(await p.inputValue('[name=code]'), code)
    await input('password', password + '1')
    await input('confirm', password + '1')
    await click('Reset password')
    await p.getByText('Resume reset').waitFor()
    await p.reload({ waitUntil: 'domcontentloaded' })
    await click('Use recovery code')
    await input('password', password + '1')
    await click('Resume reset')
    await p.waitForSelector('.row')
    assert.equal(await p.textContent('.name'), 'GitHub')
    await p.waitForSelector('.recovery')
    await p.click('#close')
    await p.click('#lock')
    await p.waitForSelector('[name=email]')
    await p.context().setOffline(true)
    await input('password', password + '1')
    await click('Sign in')
    await p.waitForSelector('.row')
    assert.equal(await p.textContent('#status'), 'Offline')
    await click('Add account')
    await input('issuer', 'Offline')
    await input('seed', 'JBSWY3DPEHPK3PXP')
    await p.click('dialog .primary')
    await p.waitForSelector('dialog', { state: 'hidden' })
    assert.equal(await p.textContent('#status'), 'Pending sync')
    await p.click('#lock')
    await p.context().setOffline(false)
    await input('password', password + '1')
    await click('Sign in')
    await p.waitForFunction(() => document.querySelector('#status').textContent === 'Synced')
    assert.equal(await p.locator('.row').count(), 2)
    await p.click('#cloudSettings')
    await click('Change password')
    await input('current', password + '1')
    await input('password', password + '2')
    await input('confirm', password + '2')
    await p.route(
      '**/v1/security/password',
      async (route) => {
        await route.fetch()
        await route.abort()
      },
      { times: 1 },
    )
    await p.click('dialog .primary')
    await p.waitForSelector('.recovery')
    await p.click('#close')
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.row')
    assert.equal(await p.locator('.row').count(), 2)
    console.log(
      'Browser cloud flows, offline sync, interrupted password change and reloading the rotated profile passed',
    )
  } catch (e) {
    console.log(e.message.slice(0, 200))
    console.log(await p.locator('.err').allTextContents())
    process.exitCode = 1
  } finally {
    await b.close()
  }
})()
