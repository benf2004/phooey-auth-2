import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const app =
  process.env.FIREFOX_BIN ||
  (process.platform === 'darwin' ? '/Applications/Firefox.app/Contents/MacOS/firefox' : 'firefox')

export async function withFirefox(profile, run) {
  const prefs = {
    'browser.shell.checkDefaultBrowser': false,
    'browser.startup.homepage': 'about:blank',
    'browser.startup.page': 0,
    'browser.aboutwelcome.enabled': false,
    'browser.newtabpage.enabled': false,
    'datareporting.policy.dataSubmissionEnabled': false,
    'app.update.auto': false,
  }
  await writeFile(
    join(profile, 'user.js'),
    Object.entries(prefs)
      .map(([k, v]) => 'user_pref(' + JSON.stringify(k) + ',' + JSON.stringify(v) + ');')
      .join('\n'),
  )

  const child = spawn(app, [
    '--headless',
    '--no-remote',
    '--profile',
    profile,
    '--remote-debugging-port',
    '0',
    'about:blank',
  ])
  let socket
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Firefox did not start')), 12000)
      const read = (data) => {
        const match = String(data).match(
          /WebDriver BiDi listening on ws:\/\/(?:127\.0\.0\.1|localhost):(\d+)/,
        )
        if (match) {
          clearTimeout(timeout)
          resolve('ws://127.0.0.1:' + match[1] + '/session')
        }
      }
      child.stderr.on('data', read)
      child.stdout.on('data', read)
      child.once('error', reject)
      child.once('exit', () => {
        clearTimeout(timeout)
        reject(Error('Firefox closed'))
      })
    })
    socket = new WebSocket(endpoint)
    await once(socket, 'open')
    let seq = 0
    const send = async (method, params = {}) => {
      const n = ++seq
      const response = new Promise((resolve, reject) => {
        const handler = ({ data }) => {
          const answer = JSON.parse(data)
          if (answer.id !== n) return
          socket.removeEventListener('message', handler)
          clearTimeout(timer)
          if (answer.type === 'error') reject(Error(method + ': ' + answer.message))
          else resolve(answer.result)
        }
        const timer = setTimeout(() => reject(Error(method + ' timed out')), 12000)
        socket.addEventListener('message', handler)
      })
      socket.send(JSON.stringify({ id: n, method, params }))
      return response
    }
    const session = await send('session.new', { capabilities: { alwaysMatch: {} } })
    console.log('Test Firefox', session.capabilities.browserVersion)

    await run({ send, socket })
    await send('session.end')
  } finally {
    socket?.close()
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      const stopped = once(child, 'exit')
      child.kill('SIGTERM')
      await stopped
    }
  }
}
