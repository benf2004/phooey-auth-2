import { chromium } from 'playwright'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { entry, generate } from '../src/core.js'
import { fixture, appURL } from './live-fixture.mjs'
const directory = resolve('packages/chrome')
const profile = await mkdtempDisposable(resolve(tmpdir(), 'pa-toolbar-'))
const context = await chromium.launchPersistentContext(profile.path, {
  channel: 'chromium',
  headless: !process.env.PA_VISIBLE,
  args: ['--disable-extensions-except=' + directory, '--load-extension=' + directory],
})
context.setDefaultTimeout(4000)
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).hostname
  const tab = context.pages()[0]
  const root = await context.browser().newBrowserCDPSession()
  const {
    targetInfos: [{ targetId }],
  } = await root.send('Target.getTargets', { filter: [{ type: 'tab' }] })
  const single = '<form><input autocomplete="one-time-code"></form>'
  let html = single
  await tab.addInitScript(() => {
    window.actions = { input: 0, change: 0, submit: 0 }
    for (const type of Object.keys(window.actions))
      addEventListener(type, (e) => {
        window.actions[type]++
        if (type === 'submit') e.preventDefault()
      })
  })
  await context.route(/https?:\/\//, (r) => r.fulfill({ contentType: 'text/html', body: html }))
  await tab.goto('https://example.test')
  const targets = async () => (await root.send('Target.getTargets')).targetInfos
  const locate = async () =>
    (await targets()).find((t) => t.url === 'chrome-extension://' + id + '/popup.html')
  async function until(test, reason) {
    for (let i = 0; i < 90; i++) {
      const value = await test()
      if (value) return value
      await delay(50)
    }
    throw Error(reason)
  }
  const open = async () => {
    await root.send('Extensions.triggerAction', { targetId, id })
    const target = await until(locate, 'popup did not open')
    const { sessionId } = await root.send('Target.attachToTarget', {
      targetId: target.targetId,
      flatten: false,
    })
    let seq = 0
    const send = async (method, params = {}) => {
      const n = ++seq
      const response = new Promise((resolve, reject) => {
        const listener = (e) => {
          if (e.sessionId !== sessionId) return
          const r = JSON.parse(e.message)
          if (r.id !== n) return
          cleanup()
          if (r.error) reject(Error(method + ' failed'))
          else resolve(r.result)
        }
        const cleanup = () => {
          clearTimeout(timer)
          root.off('Target.receivedMessageFromTarget', listener)
        }
        const timer = setTimeout(() => {
          cleanup()
          reject(Error(method + ' timeout'))
        }, 2500)
        root.on('Target.receivedMessageFromTarget', listener)
      })
      await root.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({ id: n, method, params }),
      })
      return response
    }
    const run = async (fn, ...args) => {
      const r = await send('Runtime.evaluate', {
        expression: '(' + String(fn) + ')(...' + JSON.stringify(args) + ')',
        returnByValue: true,
        userGesture: true,
        awaitPromise: true,
      })
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description.slice(0, 130))
      return r.result.value
    }
    const capture = async (name) => {
      if (!process.env.PA_CAPTURE) return
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      await writeFile(resolve(process.env.PA_CAPTURE, name + '.png'), Buffer.from(data, 'base64'))
    }
    await until(() => run(() => document.body?.dataset.ready), 'popup not ready')
    assert(await run(() => document.body.scrollWidth <= innerWidth))
    return { run, capture }
  }

  const row = {
    ...entry({ issuer: 'GitHub', account: 'studio@work.test', seed: 'JBSWY3DPEHPK3PXP' }),
    domains: ['example.test'],
  }
  const accounts = [
    {
      ...row,
      id: crypto.randomUUID(),
      issuer: 'Stripe',
      account: 'team@work.test',
      seed: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
      domains: ['other.test'],
    },
    row,
  ]
  const htmlApp = await fixture(accounts)
  await context.route('https://auth.phooey.foo/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: htmlApp }),
  )
  await context.route('https://cdn.brandfetch.io/**', (r) =>
    process.env.PA_VISIBLE ? r.continue() : r.abort(),
  )
  const close = async (popup) => {
    if (await locate()) await popup.run(() => setTimeout(() => window.close(), 0))
    await until(async () => !(await locate()), 'expected popup to close')
  }
  const first = await open()
  await first.capture('toolbar')
  assert(await first.run(() => !document.querySelector('input[type=file],input[type=password]')))
  await close(first)
  const app = await context.newPage()
  await app.goto(appURL)
  await tab.bringToFront()
  const p = await open()
  await until(() => p.run(() => !!document.querySelector('.row .code')?.textContent), 'live codes')
  await delay(process.env.PA_VISIBLE ? 1800 : 250)
  console.log(
    'Toolbar embedded logos',
    await p.run(() => document.querySelectorAll('.service img').length),
  )
  await p.capture('toolbar-list')
  assert(
    await p.run(() => document.querySelector('article .primary').getBoundingClientRect().height <= 40),
  )
  await p.run(() => document.querySelector('#theme').click())
  await until(
    () => p.run(async () => (await chrome.storage.local.get('theme')).theme === true),
    'saved theme',
  )
  await delay(150)
  await p.capture('toolbar-midnight')
  // Include the password/session checks and clipboard promise. Wait through
  // the frame after the confirmation first appears, before sampling again.
  const latencies = []
  for (let i = 0; i < 40; i++) {
    latencies.push(
      await p.run(async (index) => {
        const row = document.querySelectorAll('.row')[index]
        const frame = () => new Promise((r) => requestAnimationFrame(r))
        const height = row.getBoundingClientRect().height
        const start = performance.now()
        row.querySelector(index ? '.name' : '.seconds').click()
        while (!row.classList.contains('success') && performance.now() < start + 1500) await frame()
        await frame()
        const elapsed = performance.now() - start
        const feedback = document.querySelector('#feedback').textContent
        if (
          document.querySelectorAll('.success').length !== 1 ||
          !row.classList.contains('success') ||
          !feedback.includes(row.querySelector('.email').textContent) ||
          !row.querySelector('.confirm').getClientRects().length ||
          Math.abs(row.getBoundingClientRect().height - height) > 1
        )
          throw Error(
            'Copy check ' +
              JSON.stringify([
                index,
                document.hasFocus(),
                document.querySelectorAll('.success').length,
                feedback.includes(row.querySelector('.email').textContent),
                row.getBoundingClientRect().height - height,
                document.querySelector('#error').textContent.slice(0, 40),
              ]),
          )
        return elapsed
      }, i % 2),
    )
  }
  console.log(
    'Toolbar copy feedback, 40 alternating clicks, p95 ms',
    Math.round(latencies.sort((a, b) => a - b)[37]),
  )
  await delay(175)
  await p.capture('toolbar-copy')
  await p.run(() => document.querySelector('#choose').click())
  await until(() => p.run(() => !!document.querySelector('#choices button')), 'choose tab')
  await p.capture('toolbar-choose')
  await p.run(() => document.querySelector('#choices button').click())
  await until(() => p.run(() => !!document.querySelector('article .primary')), 'reconnect')
  const form = () =>
    tab.evaluate(() => ({
      events: window.actions,
      values: [...document.querySelectorAll('input')].map((e) => e.value),
      focused: document.activeElement === document.querySelector('input:last-of-type'),
    }))
  const check = async (popup, count) => {
    const start = Date.now()
    assert.equal(await popup.run(() => document.querySelector('article .name').textContent), 'GitHub')
    assert.equal(await popup.run(() => document.querySelectorAll('article .primary').length), 1)
    await popup.run(() => document.querySelector('article .primary').click())
    if (count) {
      if (process.env.PA_VISIBLE) {
        await delay(450)
        if (await locate())
          console.log(
            'Fill diagnostic',
            await popup.run(async () => [
              document.hasFocus(),
              (await chrome.windows.getCurrent()).focused,
              document.querySelector('#error').textContent,
              document.querySelector('#site').textContent,
              document.querySelector('#title').textContent,
            ]),
            await tab.evaluate(() => [document.visibilityState, window.actions.input]),
          )
      }
      await until(async () => !(await locate()), 'Fill did not close popup')
      const result = await form()
      assert([generate(row, start), generate(row)].includes(result.values.join('')), 'incorrect code')
      assert.deepEqual(result.events, { input: count, change: count, submit: 0 })
      assert(result.focused)
    } else {
      await until(
        () => popup.run(() => document.querySelector('#error').textContent.includes('Copy')),
        'missing copy fallback',
      )
      assert.equal(await popup.run(() => document.querySelectorAll('article .primary').length), 0)
      const result = await form()
      assert.deepEqual(result.events, { input: 0, change: 0, submit: 0 })
      assert(result.values.every((v) => !v))
      await close(popup)
    }
  }
  await check(p, 1)
  console.log(
    'Real toolbar granted activeTab, prioritized the approved row, filled a fresh code and fired both events without submitting.',
  )
  const visit = async (body = single, url = 'https://example.test/') => {
    html = body
    await tab.goto(url, { waitUntil: 'domcontentloaded' })
    const popup = await open()
    await until(
      () => popup.run(() => document.querySelectorAll('article').length === 2),
      'browser session unlock',
    )
    assert(await popup.run(() => document.body.classList.contains('dark')))
    return popup
  }
  const split =
    '<form>' +
    Array(6).fill('<input style="width:35px" maxlength="1" aria-label="OTP">').join('') +
    '</form>'
  await check(await visit(split), 6)
  const positional =
    '<form><input maxlength="1" autocomplete="one-time-code">' +
    Array.from(
      { length: 5 },
      (_, i) => '<input maxlength="1" aria-label="Digit ' + (i + 2) + ' of 6">',
    ).join('') +
    '</form>'
  await check(await visit(positional), 6)
  await check(await visit(single.replace('<form>', '<form><input aria-label="OTP">')), 1)
  await check(await visit('<label for="verify">Verification code</label><input id="verify">'), 1)
  console.log('Split fields, accessible label and last-digit focus passed.')
  for (const markup of [
    single + single,
    '<form><input aria-label="OTP"><input aria-label="TOTP"></form>',
    '<iframe srcdoc="<input autocomplete=one-time-code>"></iframe>',
    single + '<div style="position:fixed;inset:0;background:white"></div>',
    split.replace('maxlength', 'disabled maxlength'),
    split.replace('OTP', 'Middle initial'),
    split.replace('aria-label="OTP"', 'name="middleInitial"'),
    split.replace('OTP', 'OTP" autocomplete="postal-code'),
    split.replace('maxlength', 'disabled maxlength').replace('</form>', '<input maxlength="1"></form>'),
    '<input aria-label="Verification code" autocomplete="current-password">',
    '<fieldset aria-disabled="true">' + single + '</fieldset>',
    '<input autocomplete="one-time-code" aria-readonly="true">',
  ]) {
    await check(await visit(markup), 0)
  }
  console.log('Ambiguous, iframe, occluded and incomplete groups left untouched.')
  for (const url of [
    'http://example.test/',
    'https://sub.example.test/',
    'https://other.example.test/',
  ]) {
    const popup = await visit(single, url)
    assert.equal(await popup.run(() => document.querySelectorAll('article .primary').length), 0)
    await popup.run(() => document.querySelector('.row').click())
    await until(() => popup.run(() => !!document.querySelector('.success')), 'Copy not available')
    assert((await form()).values.every((v) => !v))
    await close(popup)
  }
  console.log('HTTP and unapproved subdomains showed Copy only. Clipboard success feedback passed.')
  for (const change of ['same-address reload', 'path change', 'history round trip']) {
    const popup = await visit()
    assert.equal(await popup.run(() => document.querySelectorAll('article .primary').length), 1)
    if (change === 'same-address reload') await tab.reload()
    else
      await tab.evaluate((roundTrip) => {
        const url = location.href
        history.pushState(null, '', '/moved')
        if (roundTrip) history.replaceState(null, '', url)
      }, change === 'history round trip')
    if (await locate()) {
      await until(
        () =>
          popup.run(
            () =>
              !document.querySelector('article .primary') &&
              document.querySelector('#site').textContent.includes('Refresh'),
          ),
        'Fill still offered after ' + change,
      )
      assert((await form()).values.every((v) => !v))
      assert.deepEqual((await form()).events, { input: 0, change: 0, submit: 0 })
      await popup.run(() => document.querySelector('#refresh').click())
      await until(
        () => popup.run(() => !!document.querySelector('article .primary')),
        'Refresh did not check the new document',
      )
      await check(popup, 1)
      console.log(change + ' invalidated Fill. Explicit refresh and a new click filled the new page.')
    } else {
      assert((await form()).values.every((v) => !v))
      console.log(change + ' closed the popup without filling.')
    }
  }

  const old = await visit()
  await app.evaluate(() => {
    window.vault.entries = window.vault.entries.map((e) => ({ ...e, domains: [] }))
  })
  await old.run(() => document.querySelector('article .primary')?.click())
  await until(() => old.run(() => !document.querySelector('article .primary')), 'domain revocation')
  assert.deepEqual((await form()).values, [''])
  await close(old)
  const moment = Math.ceil(Date.now() / 30000) * 30000 + 29000
  await app.evaluate(
    ({ row, moment }) => {
      window.vault.entries = [row, { ...row, digits: 7, account: 'seven@example.test' }]
      Date.now = () => moment
    },
    { row, moment },
  )
  const clock = await open()

  await until(
    () =>
      clock.run(
        (expected) => document.querySelector('.code')?.textContent.replace(' ', '') === expected,
        generate(row, moment),
      ),
    'web clock',
  )
  await app.evaluate((moment) => {
    Date.now = () => moment + 1000
  }, moment)
  await clock.run(() => {
    document.querySelectorAll('article .primary')[1].click()
  })
  await until(async () => !(await locate()), 'fresh fill')
  assert.deepEqual((await form()).values, [generate({ ...row, digits: 7 }, moment + 1000)])
  await app.evaluate(() => {
    Date.now = () => new Date().getTime()
  })
  const last = await open()
  await last.run(() => document.querySelector('#lock').click())
  await until(
    () => last.run(() => document.querySelector('#title').textContent === 'Web vault locked'),
    'web lock',
  )
  assert.equal(await app.evaluate(() => window.vault), null)
  await last.capture('toolbar-locked')
  console.log('Live revocation, rollover and locking from the toolbar passed.')
} finally {
  await context.close()
  await profile.remove()
}
