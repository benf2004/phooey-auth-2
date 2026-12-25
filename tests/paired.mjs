// Use only a disposable iPhone simulator. The Worker keeps its data in memory.
// The second loopback port coordinates these two UI test runners. No production
// app route, provisioning, real email, camera or real credentials are involved.
import { nativeRestart } from './native-restart.mjs'
import { chromium } from 'playwright'
import { createServer as http } from 'node:http'
import { createServer as vite } from 'vite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { mkdtempDisposable, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const root = process.cwd()
const backupOnly = process.argv.includes('--backup-only')
const onlyConflicts = process.argv.includes('--conflicts-only')
const recoveryFile = process.argv.includes('--recovery-only')
const restart = process.argv.includes('--restart-only') ? nativeRestart() : null
const syncOnly = process.argv.includes('--sync-only')
assert(
  [backupOnly, onlyConflicts, syncOnly, restart, recoveryFile].filter(Boolean).length <= 1,
  'Select one paired scenario or the complete suite.',
)
const [, , device, derived] = process.argv
assert(
  /^[0-9a-f-]{36}$/i.test(device) && derived,
  'Pass a booted iPhone simulator UUID and an Xcode DerivedData directory.',
)
const project = resolve(derived)
const origin = 'http://127.0.0.1:8796'
const email = 'paired-' + randomUUID().slice(0, 8) + '@example.test'
const password = 'sample vault only 1234'
await promisify(execFile)(process.execPath, ['extension/build.mjs', '--integration'])
const directory = resolve('packages/integration/chrome')
await using profile = await mkdtempDisposable(join(tmpdir(), 'paired-chrome-'))
process.chdir(resolve('server'))
// Pause a single simulator challenge before it reaches the disposable
// Worker. This middleware exists only in the paired UI test process.
let pauseRecovery = false,
  preparations = 0,
  activations = 0
const challenge = Promise.withResolvers(),
  resumeChallenge = Promise.withResolvers()
const worker = await vite({ mode: 'integration' })
let context, bridge
try {
  const local = worker.httpServer
  const handlersBeforeTest = local.listeners('request')
  assert(handlersBeforeTest.length > 0)
  for (const handler of handlersBeforeTest) local.off('request', handler)
  local.on('request', (req, res) => {
    const next = () => {
      for (const handler of handlersBeforeTest) handler.call(local, req, res)
    }
    if (req.headers['x-client'] !== 'apple') return next()
    if (restart && req.url === '/v1/vault') return restart.intercept(req, res, next)
    if (req.url === '/v1/recovery/prepare' && (pauseRecovery || recoveryFile)) preparations++
    if (recoveryFile && req.url === '/v1/recovery/activate') {
      activations++
      if (activations === 1) {
        req.resume()
        req.once('end', () => res.destroy())
        return
      }
    }
    if (req.url !== '/v1/security/recovery-challenge') return next()
    if (req.headers['x-test-probe'] === 'ready') return res.writeHead(204).end()
    if (!pauseRecovery) return next()
    challenge.resolve()
    const timer = setTimeout(() => resumeChallenge.resolve(), 14500)
    resumeChallenge.promise.then(() => {
      clearTimeout(timer)
      if (!res.destroyed && !res.writableEnded) next()
    })
  })
  await worker.listen()
  const probe = await fetch(origin + '/v1/security/recovery-challenge', {
    method: 'POST',
    headers: { 'x-client': 'apple', 'x-test-probe': 'ready' },
  })
  assert.equal(probe.status, 204, 'The paired test cannot pause the challenge')
  context = await chromium.launchPersistentContext(profile.path, {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + directory, '--load-extension=' + directory],
  })
  context.setDefaultTimeout(8000)
  const web = context.pages()[0]
  const click = (name) => web.getByRole('button', { name, exact: true }).first().click()
  const synced = async (count) => {
    await web.waitForFunction(
      (count) =>
        document.querySelectorAll('.row').length === count &&
        document.querySelector('#status').textContent === 'Synced',
      count,
    )
  }
  let downloads = 0
  web.on('download', () => downloads++)
  const download = async () => {
    await web.click('#settings')
    await click('Import and export')
    await click('Save encrypted backup')
    if (!downloads) {
      await web.fill('dialog [name=password]', 'incorrect test password')
      await web.fill('dialog [name=again]', 'incorrect test password')
      await click('Download backup')
      await web.getByText('Check your vault password.').waitFor()
      assert.equal(downloads, 0)
    }
    await web.fill('dialog [name=password]', password)
    await web.fill('dialog [name=again]', password)
    const next = web.waitForEvent('download')
    await click('Download backup')
    const file = await next
    const buffer = await readFile(await file.path())
    assert(!buffer.includes('studio@example.test'))
    await file.delete()
    return { name: 'sample.json', mimeType: 'application/json', buffer }
  }
  const extension = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const popup = await context.newPage()
  await web.bringToFront()
  await web.goto(origin + '/sign-up', { waitUntil: 'domcontentloaded' })
  await web.fill('[name=email]', email)
  await web.click('#access .primary')
  await web.waitForSelector('[name=code]')
  await web.fill('[name=code]', (await web.textContent('#access p:last-of-type')).match(/\d{6}/)[0])
  await web.click('#access .primary')
  await web.fill('[name=confirm]', password)
  await web.fill('[name=password]', password)
  await web.click('#access .primary')
  await web.waitForSelector('.recovery')
  await web.click('#close')
  await web.click('.add')
  await web.fill('[name=issuer]', 'GitHub')
  await web.fill('[name=account]', 'studio@example.test')
  await web.fill('[name=seed]', 'JBSWY3DPEHPK3PXP')
  await web.click('dialog .primary')
  await synced(1)
  const rotated = 'updated vault only 4567'
  if (backupOnly) {
    await web.click('#settings')
    await click('Edit GitHub studio@example.test')
    await web.fill('dialog [name=domains]', 'login.example.test')
    await click('Save changes')
    await synced(1)
    await web.click('#settings')
    await click('Favorite GitHub studio@example.test')
    await web.waitForSelector('.row .name svg')
    await web.click('#close')
    await synced(1)
    await web.click('.add')
    await web.fill('dialog [name=issuer]', 'Archive')
    await web.fill('dialog [name=account]', 'hidden@example.test')
    await web.fill('dialog [name=seed]', 'JBSWY3DPEHPK3PXQ')
    await web.click('dialog .primary')
    await synced(2)
    await web.click('#stars')
    await web.fill('input[type=search]', 'studio')
    await web.waitForFunction(() => document.querySelectorAll('.row').length === 1)
  }
  const before = backupOnly ? await download() : null
  if (backupOnly) {
    await web.click('#cloudSettings')
    await click('Change password')
    for (const [name, value] of Object.entries({
      current: password,
      password: rotated,
      confirm: rotated,
    }))
      await web.fill('dialog [name=' + name + ']', value)
    await click('Change password')
    await web.waitForSelector('.recovery')
    await web.click('#close')
    await web.click('#all')
    await web.fill('input[type=search]', '')
    await synced(2)
    await web.click('#settings')
    await click('Remove GitHub studio@example.test')
    await click('Remove account')
    await web.waitForSelector('dialog .manage')
    await web.click('#close')
    await synced(1)
    await web.click('.add')
    await click('Import file, QR image or links')
    await web.setInputFiles('dialog input[type=file]', before)
    await click('Review import')
    await web.fill('dialog [name=password]', rotated)
    await click('Review accounts')
    await web.getByText('Cannot open this backup.', { exact: false }).waitFor()
    await web.fill('dialog [name=password]', password)
    await click('Review accounts')
    await web.getByText('AutoFill · login.example.test').waitFor()
    await click('Add 1 account')
    await synced(2)
    await web.waitForSelector('.row .name svg')
    console.log(
      'Filtered backup opened in the web app after password change. Favorite and domain restored.',
    )
  }
  await popup.goto('chrome-extension://' + new URL(extension.url()).host + '/popup.html')
  await popup.waitForSelector('body[data-ready]')
  const liveEntry = async (account, favorite = false) => {
    await popup.waitForFunction(
      ({ account, favorite }) =>
        document.querySelectorAll('.row').length === 1 &&
        document.querySelector('.email')?.textContent === account &&
        document.querySelector('.name')?.textContent === 'GitHub' + (favorite ? ' ★' : ''),
      { account, favorite },
    )
  }
  await popup.waitForSelector('#codes')
  if (backupOnly) {
    assert.deepEqual((await popup.locator('.email').allTextContents()).sort(), [
      'hidden@example.test',
      'studio@example.test',
    ])
    console.log('The live toolbar mirrored both entries after the web app restored them.')
  } else await liveEntry('studio@example.test')
  await web.bringToFront()
  if (!backupOnly) console.log('Extension connected to the live web vault without a file.')
  let stage = backupOnly ? 'backup' : 'start'
  const handlers = {
    backup: async () => {
      stage = 'finish'
      return before.buffer.toString('utf8')
    },
    start: async () => {
      if (recoveryFile) {
        stage = 'file-saved'
        return 'recovery-' + email
      }
      if (restart) {
        stage = 'committed'
        return 'restart-' + email
      }
      stage = 'await-challenge'
      pauseRecovery = true
      return email
    },
    'file-saved': async () => {
      assert.equal(preparations, 1)
      assert.equal(activations, 0)
      await web.click('#cloudSettings')
      await web.getByText('A code is waiting for activation.', { exact: true }).waitFor()
      await web.click('#close')
      stage = 'file-active'
      console.log(
        'Cancel and retry saved one file. The browser confirmed that recovery remained inactive.',
      )
    },
    'file-active': async () => {
      assert.equal(preparations, 1)
      assert.equal(activations, 2)
      await web.click('#cloudSettings')
      await web.getByText('Recovery code active', { exact: true }).waitFor()
      await web.click('#close')
      stage = 'file-reset'
      console.log(
        'After relaunch the same file survived a dropped activation request. Browser confirmed activation on explicit retry.',
      )
    },
    'file-reset': async () => {
      if (await web.locator('#cloudSettings').isVisible()) await web.click('#cloudSettings')
      await web.waitForSelector('#vault', { state: 'hidden' })
      await web.waitForSelector('[name=password]')
      assert.equal(await web.locator('.row').count(), 0)
      await web.fill('[name=password]', 'next sample vault 9876')
      await click('Sign in')
      await synced(1)
      assert.equal(await web.textContent('.row .name'), 'GitHub')
      await web.click('#cloudSettings')
      await web.getByText('No active recovery code', { exact: true }).waitFor()
      await web.click('#close')
      console.log(
        'Recovery consumed the code and revoked the browser. New password reopened the original account.',
      )
      stage = 'finish'
    },
    committed: async () => {
      await restart.committed()
      stage = 'disconnected'
    },
    disconnected: async () => {
      restart.disconnect()
      stage = 'reconnected'
    },
    reconnected: async () => {
      restart.reconnect()
      stage = 'paused'
    },
    paused: async () => {
      restart.paused()
      stage = 'restored'
    },
    restored: async () => {
      restart.restored()
      stage = 'verified'
    },
    verified: async () => {
      restart.verify()
      await web.click('#cloudSettings')
      await click('Sync now')
      await web.waitForSelector('.row .name svg')
      await synced(1)
      await web.click('#settings')
      await click('Edit GitHub studio@example.test')
      assert.equal(await web.inputValue('dialog [name=domains]'), 'login.example.test')
      await liveEntry('studio@example.test', true)
      stage = 'finish'
      console.log('The web vault has exactly one favorite with the approved domain.')
    },
    'await-challenge': async () => {
      let timeout
      try {
        await Promise.race([
          challenge.promise,
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(Error('No Apple challenge')), 9000)
          }),
        ])
      } finally {
        clearTimeout(timeout)
      }
      stage = 'dismissed'
    },
    dismissed: async () => {
      resumeChallenge.resolve()
      await web.waitForTimeout(950)
      assert.equal(preparations, 0)
      pauseRecovery = false
      stage = 'revoke-apple'
      console.log('Leaving iPhone Account security during the challenge sent no recovery preparation.')
    },
    'revoke-apple': async () => {
      await web.click('#cloudSettings')
      await click('Signed-in devices')
      const device = web.locator('dialog .manage').filter({ hasText: 'Apple device' })
      await device.waitFor()
      assert.equal(await device.count(), 1)
      await device.getByRole('button', { name: 'Sign out', exact: true }).click()
      await device.waitFor({ state: 'detached' })
      await web.click('#close')
      await web.waitForSelector('.row')
      stage = 'compare'
      console.log('Revoked the active simulator session from the signed-in browser.')
    },
    compare: async () => (await web.textContent('.row .code')).replace(/\s/g, ''),
    edited: async () => {
      for (let i = 0; i < 4; i++) {
        await web.click('#cloudSettings')
        await click('Sync now')
        if ((await web.locator('.name svg').first().isVisible()) && i > 0) break
        await web.waitForTimeout(500)
      }
      await web.waitForSelector('.row .name svg')
      await web.click('#settings')
      await click('Edit GitHub studio@example.test')
      assert.equal(await web.inputValue('dialog [name=domains]'), 'login.example.test')
      await web.fill('dialog [name=account]', 'office@example.test')
      await click('Save changes')
      await synced(1)
      await web.waitForSelector('.row .name svg')
      await liveEntry('office@example.test', true)
      stage = 'confirmed'
      console.log(
        'iPhone changes reached the web favorite and approved domain fields. The web rename synced.',
      )
    },
    confirmed: async () => {
      await web.click('#settings')
      await click('Remove GitHub office@example.test')
      await click('Remove account')
      await web.waitForSelector('dialog .manage', { state: 'hidden' })
      await web.click('#close')
      await synced(0)
      stage = 'removed'
      console.log('The iPhone confirmed the renamed favorite. Browser removal synced.')
    },
    removed: async () => {
      await popup.getByText('No codes yet.', { exact: false }).waitFor()
      assert.equal(await popup.locator('.row').count(), 0)
      stage = 'finish'
      console.log('iPhone and the live extension received removal without a file.')
    },
    finish: async () => {
      stage = 'done'
    },
  }
  let failure
  bridge = http(async (req, res) => {
    res.setHeader('cache-control', 'no-store')
    if (
      req.headers['x-phooey-test'] !== 'web-phone-v1' ||
      req.method !== 'POST' ||
      req.headers.origin ||
      (req.url !== '/conflicts' &&
        req.url !== '/' + stage &&
        !(stage === 'compare' && req.url === '/edited'))
    ) {
      res.writeHead(404).end()
      return
    }
    try {
      console.log('Simulator reached ' + req.url.slice(1))
      if (req.url === '/conflicts') return res.end('OK')
      const result = await handlers[req.url.slice(1)]()
      res.end(result ?? 'OK')
    } catch (e) {
      failure = e
      console.error('Browser step failed:', stage, e.name)
      res.writeHead(500).end()
    }
  })
  bridge.listen(8797, '127.0.0.1')
  await once(bridge, 'listening')
  try {
    await promisify(execFile)(
      'xcodebuild',
      [
        '-project',
        'PhooeyAuth.xcodeproj',
        '-scheme',
        'PhooeyAuth',
        '-configuration',
        'Debug',
        '-destination',
        'platform=iOS Simulator,id=' + device,
        '-derivedDataPath',
        project,
        '-parallel-testing-enabled',
        'NO',
        '-test-timeouts-enabled',
        'YES',
        '-default-test-execution-time-allowance',
        '155',
        '-maximum-test-execution-time-allowance',
        '180',
        '-collect-test-diagnostics',
        'never',
        'CODE_SIGN_IDENTITY=-',
        'CODE_SIGNING_ALLOWED=YES',
        'CODE_SIGNING_REQUIRED=YES',
        ...(syncOnly || restart || recoveryFile
          ? []
          : [
              backupOnly
                ? '-only-testing:PhooeyAuthUITests/CodeListTests/testBackupAfterRotation'
                : '-only-testing:PhooeyAuthUITests/CodeListTests/testConflictReview',
            ]),
        ...(backupOnly ? ['-only-testing:PhooeyAuthUITests/CodeListTests/testTransferReview'] : []),
        ...(onlyConflicts || backupOnly
          ? []
          : ['-only-testing:PhooeyAuthUITests/CodeListTests/testWebAndPhone']),
        'test',
      ],
      { cwd: resolve(root, 'ios'), timeout: 360000, maxBuffer: 24 * 1024 * 1024 },
    )
  } catch (error) {
    if (failure) throw failure
    console.error(
      error.stdout
        .split('\n')
        .filter((l) => l.includes('error:') || l.includes('Test Case'))
        .slice(-5)
        .join('\n'),
    )
    throw Error('Paired UI test failed at ' + stage)
  }
  if (!backupOnly && !syncOnly && !restart && !recoveryFile)
    console.log('iPhone merge and reload controls passed.')
  if (!onlyConflicts) {
    assert.equal(stage, 'done', 'The native test did not complete all steps')
    assert.equal(downloads, backupOnly ? 1 : 0)
    console.log('Web, iPhone simulator and live extension passed.')
  }
} finally {
  restart?.close()
  resumeChallenge.resolve()
  bridge?.close()
  bridge?.closeAllConnections()
  await context?.close()
  await worker.close()
}
