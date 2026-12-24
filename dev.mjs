import { randomBytes } from 'node:crypto'
import { writeFile, open } from 'node:fs/promises'
const value = () => randomBytes(32).toString('hex')
try {
  await writeFile(
    'server/.dev.vars',
    'ROUTE_KEY=' +
      value() +
      '\nLIMIT_KEY=' +
      value() +
      '\nSERVICE_MODE=active\nLOCAL_PREVIEW=1\nAPPLE_TEAM_ID=local\n',
    { flag: 'wx', mode: 0o600 },
  )
} catch (e) {
  if (e.code !== 'EEXIST') throw e
  // Only upgrade the exact loopback template emitted by older preview builds.
  // Preserve existing keys and any explicit maintenance setting.
  const file = await open('server/.dev.vars', 'a+')
  try {
    const previous = await file.readFile('utf8')
    if (
      /^ROUTE_KEY=[a-f0-9]{64}\nLIMIT_KEY=[a-f0-9]{64}\nLOCAL_PREVIEW=1\nAPPLE_TEAM_ID=local\n$/.test(
        previous,
      )
    ) {
      await file.appendFile('SERVICE_MODE=active\n')
    }
  } finally {
    await file.close()
  }
}
