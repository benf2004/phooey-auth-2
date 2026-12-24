import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createServer } from 'vite'
const [, , device, bundle] = process.argv
if (!/^[a-f0-9-]{36}$/i.test(device) || !bundle?.endsWith('/PhooeyAuth.app')) {
  throw Error('Provide a booted disposable simulator UDID and path to the Debug PhooeyAuth.app')
}
const run = promisify(execFile)
const sim = (action, ...args) => run('xcrun', ['simctl', action, ...args], { timeout: 60000 })
const id = 'foo.phooey.auth'
const path = resolve(bundle)
process.chdir(resolve('server'))
const server = await createServer({ mode: 'integration' })
try {
  await sim('install', device, path)
  const { stdout } = await sim('get_app_container', device, id, 'data')
  for (const [flag, expected] of [
    ['-test-local-create', 'Local profile created without the Worker.'],
    ['-test-local-restore', 'Local clipboard, export and two independent locked imports passed.'],
    [
      '-test-local-unlock',
      'Wrong password and interrupted unlock left the import locked. Conversion passed.',
    ],
    ['-test-local-reopen', 'Both local profiles survived relaunch and remained independent.'],
    ['-test-local-scan', 'Offline QR decoding and code settings passed.'],
    ['-test-local-fill', 'AutoFill isolation, cancellation, exact matching and fresh code passed.'],
    [
      '-test-local-capacity',
      '3,000 encrypted entries, 60,000 approvals and permission removal passed.',
    ],
    ['-test-local-access', 'Device binding, stale access, password retry and export checks passed.'],
    ['-test-storage', 'Sync, settings cancellation, recovery, password change and sign-out passed.'],
    ['-test-profiles', 'Two cloud profiles, offline changes, removal and re-sign-in passed.'],
    ['-test-conflicts', 'Conflict choices, reload and password change with pending edits passed.'],
    ['-test-password-stage', 'Password change saved. Ready for restart.'],
    ['-test-password-commit', 'Password change committed. Ready for restart.'],
    ['-test-password-reopen', 'Password change passed across three app launches.'],
  ]) {
    if (flag === '-test-storage') await server.listen()
    const nonce = randomUUID().toUpperCase()
    const file = resolve(stdout.trim(), 'Library/Caches/pa-test-' + nonce)
    await sim('launch', '--terminate-running-process', device, id, flag, '-test-worker', nonce)
    let message
    for (let attempt = 0; attempt < 240; attempt++) {
      await delay(500)
      try {
        message = await readFile(file, 'utf8')
        await unlink(file)
        break
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
    }
    if (message !== expected) throw Error(flag + ': ' + (message ?? 'Timed out waiting for simulator'))
    console.log(message)
  }
} finally {
  await server.close()
}
