import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import { resolve } from 'node:path'
import { once } from 'node:events'
const root = process.cwd()
process.chdir(resolve(root, 'server'))

const checks = [
  ['node', 'tests/sync.mjs'],
  ['node', 'tests/rotation.mjs'],
  ['node', 'tests/profiles.mjs'],
  ['node', 'tests/profile-picker.mjs'],
  ['node', 'tests/recovery-reminder.mjs'],
  ['node', 'tests/cloud.mjs'],
  ['node', 'tests/snapshot-service.mjs'],
  ['node', 'tests/verification.mjs'],
  ['node', 'tests/transfers.mjs'],
  ['node', 'tests/cloud-browser.cjs'],
  ['node', 'tests/password-restart.mjs'],
  ['node', 'tests/tab-lifetime.mjs'],
  ['node', 'tests/lock-races.mjs'],
  ['node', 'tests/browser.cjs'],
  ['node', 'tests/row-actions.mjs'],
  ['node', 'tests/cloud-list.mjs'],
]
if (process.platform === 'darwin') checks.push(['bash', 'tests/cloud-interop.sh'])
if (process.argv[2] && !checks.some(([, file]) => file === process.argv[2]))
  throw Error('Unknown integration suite. Choose one of ' + checks.map(([, file]) => file).join(', '))
for (const [cmd, file] of checks) {
  if (process.argv[2] && file !== process.argv[2]) continue
  const app = await createServer({ mode: 'integration' })
  try {
    await app.listen()
    const child = spawn(cmd, [file], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, PA_INTEGRATION: '1' },
    })
    const [code] = await once(child, 'exit')
    if (code !== 0) throw Error('Failed ' + file)
  } finally {
    await app.close()
  }
}
