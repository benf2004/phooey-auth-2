// Run the compiled popup and isolated-world scripts in a disposable headless Firefox.
// Programmatic action.openPopup does not grant activeTab. Only this temporary test
// manifest includes three synthetic page permissions. No content crosses the network.
import { mkdtempDisposable, readFile, writeFile, cp, appendFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { fixture as liveFixture, appURL } from './live-fixture.mjs'
import { entry, generate } from '../src/core.js'
import { withFirefox } from './firefox-driver.mjs'
await using directory = await mkdtempDisposable(join(tmpdir(), 'pa-test-firefox-'))
const profile = directory.path
const id = 'auth@phooey.foo'
const fixture = join(profile, 'toolbar')
await cp(resolve('packages/firefox'), fixture, { recursive: true })
const manifest = JSON.parse(await readFile(join(fixture, 'manifest.json'), 'utf8'))
assert.deepEqual(manifest.host_permissions, ['https://auth2.phooey.foo/*'])
manifest.host_permissions = [
  ...manifest.host_permissions,
  'https://example.test/*',
  'https://sub.example.test/*',
  'http://example.test/*',
]
await appendFile(
  join(fixture, 'background.js'),
  `
const opened = new Set()
browser.tabs.onUpdated.addListener((id,info,tab)=>{
  if(!tab.url || info.status!=='complete' || !tab.active || opened.has(tab.url) || !new RegExp('^/[0-9]+$').test(new URL(tab.url).pathname)) return
  opened.add(tab.url)
  setTimeout(()=>browser.action.openPopup().catch(e=>browser.tabs.create({active:false,url:browser.runtime.getURL('result.html#blocked-'+encodeURIComponent(e.message))})),400)
})
`,
)
await writeFile(join(fixture, 'manifest.json'), JSON.stringify(manifest))

const row = {
  ...entry({ issuer: 'Example', account: 'studio@example.test', seed: 'JBSWY3DPEHPK3PXP' }),
  domains: ['example.test'],
}
const web = await liveFixture([row])
async function exercise() {
  const $ = (q) => document.querySelector(q)
  const pause = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, name) => {
    for (let n = 0; n < 100; n++) {
      if (fn()) return
      await pause(50)
    }
    throw Error(name)
  }
  const report = async (state) => {
    await browser.tabs.create({ url: browser.runtime.getURL('result.html#' + state), active: false })
    window.close()
  }
  try {
    await until(() => document.body.dataset.ready, 'popup')
    await pause(250)
    await until(() => $('.row'), 'unlock')
    if (!$('article .primary')) {
      if ($('#site').textContent.includes('unavailable')) return report('unavailable')
      $('.row').click()
      await until(() => $('.success') || $('#error').textContent, 'copy')
      await report($('.success') ? 'copy-only' : 'copy-failed')
      return
    }

    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    const nav = new URL(tab.url).searchParams.get('history')
    if (nav) {
      if (nav.startsWith('reload')) {
        const ready = new Promise((resolve) => {
          function onUpdate(id, info) {
            if (id !== tab.id || info.status !== 'complete') return
            browser.tabs.onUpdated.removeListener(onUpdate)
            resolve()
          }
          browser.tabs.onUpdated.addListener(onUpdate)
        })
        await browser.tabs.reload(tab.id)
        await ready
      } else
        await browser.scripting.executeScript({
          target: { tabId: tab.id, frameIds: [0] },
          func: (mode) => {
            const url = location.href
            history.pushState(null, '', '/next-step')
            if (mode === 'back') history.replaceState(null, '', url)
          },
          args: [nav],
        })
      await until(() => !$('article .primary') && $('#site').textContent.includes('Refresh'), 'stale')
      if (!nav.endsWith('refresh')) return report('changed')
      $('#refresh').click()
      await until(() => !!$('article .primary'), 'refresh')
    }
    $('article .primary').click()
    await until(() => $('#error').textContent, 'not-closed')
    await report($('#error').textContent.includes('Copy') ? 'rejected' : 'wrong-error')
  } catch (e) {
    await report('error-' + e.name)
  }
}
await writeFile(join(fixture, 'result.html'), '<title>Test outcome</title>')
await appendFile(join(fixture, 'popup.html'), '<script defer src="test.js"></script>')
await writeFile(join(fixture, 'test.js'), '(' + exercise.toString() + ')()')
await withFirefox(profile, async ({ send, socket }) => {
  const test = await send('webExtension.install', { extensionData: { type: 'path', path: fixture } })
  assert.equal(test.extension, id)
  const { context } = (await send('browsingContext.getTree')).contexts[0]
  const run = async (expression) =>
    (await send('script.evaluate', { expression, target: { context }, awaitPromise: true })).result.value
  await send('session.subscribe', { events: ['network.beforeRequestSent'] })
  const app = (await send('browsingContext.create', { type: 'tab', background: true })).context
  await send('network.addIntercept', { phases: ['beforeRequestSent'], contexts: [context, app] })
  let html = ''
  socket.addEventListener('message', ({ data }) => {
    const e = JSON.parse(data)
    if (e.method !== 'network.beforeRequestSent' || !e.params.isBlocked) return
    send('network.provideResponse', {
      request: e.params.request.request,
      statusCode: 200,
      headers: [{ name: 'Content-Type', value: { type: 'string', value: 'text/html' } }],
      body: { type: 'string', value: e.params.request.url === appURL ? web : html },
    })
  })

  await send('browsingContext.navigate', { context: app, url: appURL, wait: 'complete' })
  await send('browsingContext.activate', { context })
  const single = '<form><input autocomplete="one-time-code"></form>'
  const split =
    '<form>' +
    Array(6).fill('<input style="width:35px" maxlength="1" aria-label="OTP">').join('') +
    '</form>'
  const cases = [
    [single, 1],
    [split, 6],
    [
      '<form><input maxlength="1" autocomplete="one-time-code">' +
        Array.from(
          { length: 5 },
          (_, i) => '<input maxlength="1" aria-label="Digit ' + (i + 2) + ' of 6">',
        ).join('') +
        '</form>',
      6,
    ],
    ['<input aria-label="OTP">' + single, 1],
    [split.replace('OTP', 'Middle initial'), 'rejected'],
    [split.replace('aria-label="OTP"', 'name="middleInitial"'), 'rejected'],
    [split.replace('OTP', 'OTP" autocomplete="postal-code'), 'rejected'],
    [
      split
        .replace('maxlength', 'disabled maxlength')
        .replace('</form>', '<input maxlength="1"></form>'),
      'rejected',
    ],
    ['<input aria-label="OTP" autocomplete="current-password">', 'rejected'],
    ['<input autocomplete="one-time-code" aria-disabled="true">', 'rejected'],
    ['<input autocomplete="one-time-code" aria-readonly="true">', 'rejected'],
    [single, 'changed', 'https://example.test/', 'reload'],
    [single, 1, 'https://example.test/', 'reload-refresh'],
    [single, 'changed', 'https://example.test/', 'path'],
    [single, 'changed', 'https://example.test/', 'back'],
    [single, 1, 'https://example.test/', 'refresh'],
    ['<label>2FA code <input></label>', 1],
    [single + single, 'rejected'],
    ['<iframe srcdoc="<input autocomplete=one-time-code>"></iframe>', 'rejected'],
    [single + '<div style="position:fixed;inset:0;background:white"></div>', 'rejected'],
    [split.replace('maxlength', 'disabled maxlength'), 'rejected'],
    [single, 'copy-only', 'https://sub.example.test/'],
    [single, 'copy-only', 'http://example.test/'],
  ]
  for (const [index, [markup, expected, origin = 'https://example.test/', nav]] of cases.entries()) {
    html =
      markup +
      '<script>window.stats=[0,0,0];["input","change","submit"].forEach((key,i)=>addEventListener(key,e=>{stats[i]++;if(i===2)e.preventDefault()}))</script>'
    await send('browsingContext.navigate', {
      context,
      url: origin + index + (nav ? '?history=' + nav : ''),
      wait: 'complete',
    })
    await send('browsingContext.activate', { context })
    const start = Date.now()
    const values = '[...document.querySelectorAll("input")].map(n=>n.value).join("")'
    let state, report
    for (let i = 0; i < 80; i++) {
      report = (await send('browsingContext.getTree')).contexts.find((c) =>
        c.url.includes('result.html#'),
      )
      if (report) {
        state = report.url.split('#')[1]
        break
      }
      if (await run(values + '.length===6')) {
        state = 'filled'
        break
      }
      await wait(100)
    }
    const filled = typeof expected === 'number'
    assert.equal(state, filled ? 'filled' : expected, 'Firefox case ' + index + ' got ' + state)
    if (filled) {
      assert([generate(row, start), generate(row)].includes(await run(values)))
      assert(
        await run('document.activeElement===[...document.querySelectorAll("input")].at(-1)'),
        'Expected focus on the final box in Firefox case ' + index,
      )
      if (expected === 1)
        assert(
          await run('[...document.querySelectorAll("input")].slice(0,-1).every(n=>!n.value)'),
          'Only the preferred field should change.',
        )
    } else assert.equal(await run(values), '')
    const count = filled ? expected : 0
    assert.equal(await run('JSON.stringify(stats)'), JSON.stringify([count, count, 0]))
    if (report) await send('browsingContext.close', { context: report.context })
    await wait(100)
  }
  await send('webExtension.uninstall', { extension: id })
  console.log(
    'Firefox popup passed single, split, label, ambiguous, iframe, covered, disabled, subdomain, HTTP, same-address reload, history changes and explicit refresh checks.',
  )
})
