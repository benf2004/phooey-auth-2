import { build } from 'esbuild'
import { mkdir, copyFile, writeFile, rename, access } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
// Build from explicit file lists into a fresh archive. Never update an old ZIP
// in place, which could retain removed files or include local test fixtures.
async function archive(cwd, path, files) {
  for (const file of files) await access(cwd + '/' + file)
  const bytes = execFileSync('zip', ['-qX', '-', ...files], { cwd, maxBuffer: 16 * 1024 * 1024 })
  const staging = path + '.' + crypto.randomUUID() + '.tmp'
  await writeFile(staging, bytes, { flag: 'wx' })
  await rename(staging, path)
}
const fontsAndIcon = [
  'icon128.png',
  'DM-Sans-OFL.txt',
  'Nunito-OFL.txt',
  'nunito-black.woff2',
  'dm-sans-latin.woff2',
]
const logos = ['phooey.svg', 'phooey-dark.svg']
const resources = ['popup.html', 'popup.css', 'background.js']
const local = process.argv.includes('--local')
const integration = process.argv.includes('--integration')
const origin = local
  ? 'http://127.0.0.1:8794'
  : integration
    ? 'http://127.0.0.1:8796'
    : 'https://auth2.phooey.foo'
const folder = local ? 'packages/local' : integration ? 'packages/integration' : 'packages'
for (const browser of ['chrome', 'firefox']) {
  const out = folder + '/' + browser
  await mkdir(out + '/assets', { recursive: true })
  for (const file of resources) await copyFile('extension/' + file, out + '/' + file)
  await copyFile('core/THIRD-PARTY.txt', out + '/core-licenses.txt')
  await copyFile('public/style.css', out + '/style.css')
  for (const name of logos) await copyFile('public/assets/' + name, out + '/' + name)
  for (const name of fontsAndIcon) await copyFile('public/assets/' + name, out + '/assets/' + name)
  const result = await build({
    write: false,
    define: { APP_ORIGIN: JSON.stringify(origin) },
    metafile: true,
    entryPoints: ['extension/popup.js'],
    bundle: true,
    minify: true,
    legalComments: 'external',
    outfile: out + '/popup.js',
  })
  const js = result.outputFiles.find((f) => f.path.endsWith('/popup.js'))
  const notices = [result.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'))?.text ?? '']
  const names = new Set()
  for (const filename of Object.keys(result.metafile.inputs)) {
    const match = filename.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//)
    if (match) names.add(match[1])
  }
  for (const name of [...names].sort()) {
    const root = 'node_modules/' + name
    const pkg = JSON.parse(await readFile(root + '/package.json', 'utf8'))
    notices.push(name + ' ' + pkg.version + '\n\n' + (await readFile(root + '/LICENSE', 'utf8')).trim())
  }
  await writeFile(out + '/popup.js', js.contents)
  await writeFile(out + '/popup.js.LEGAL.txt', notices.filter(Boolean).join('\n\n') + '\n')
  const firefox = browser === 'firefox'
  const manifest = {
    manifest_version: 3,
    icons: { 128: 'assets/icon128.png' },
    name: local || integration ? 'Phooey Auth · Local preview' : 'Phooey Auth',
    host_permissions: [origin.replace(/:\d+$/, '') + '/*'],
    version: '0.2.0',
    action: { default_popup: 'popup.html' },
    permissions: ['activeTab', 'storage', 'scripting', ...(firefox ? ['clipboardWrite'] : [])],
    content_security_policy: {
      extension_pages:
        "script-src 'self'; object-src 'none'; connect-src 'none'; img-src 'self' https://cdn.brandfetch.io; style-src 'self'; font-src 'self'",
    },
    background: firefox ? { scripts: ['background.js'] } : { service_worker: 'background.js' },
  }
  if (firefox)
    manifest.browser_specific_settings = {
      gecko: {
        id: 'auth@phooey.foo',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'] },
      },
    }
  await writeFile(out + '/manifest.json', JSON.stringify(manifest, null, 2))
  await archive(out, folder + '/phooey-' + browser + '.zip', [
    'manifest.json',
    'popup.js',
    'popup.js.LEGAL.txt',
    'core-licenses.txt',
    'style.css',
    ...resources,
    ...logos,
    ...fontsAndIcon.map((name) => 'assets/' + name),
  ])
}
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
if (local || integration) process.exit(0)
const downloads = 'site/public/downloads'
await mkdir(downloads, { recursive: true })
for (const name of ['phooey-chrome.zip', 'phooey-firefox.zip'])
  await copyFile('packages/' + name, downloads + '/' + name)
await archive('.', downloads + '/extension-source.zip', [
  'extension/README.md',
  'extension/build.mjs',
  'extension/fill.js',
  'extension/popup.js',
  ...resources.map((name) => 'extension/' + name),
  'tests/extension.mjs',
  'tests/toolbar.mjs',
  'tests/firefox-driver.mjs',
  'tests/firefox-toolbar.mjs',
  'tests/live-fixture.mjs',
  'tests/live-tab.test.mjs',
  'src/logos.js',
  'src/catalog.json',
  'src/live-tab.js',
  'src/core.js',
  'src/shared-core.js',
  'src/row-clock.js',
  'core/wasm.js',
  'core/artifacts.mjs',
  'core/checksums.json',
  'core/THIRD-PARTY.txt',
  'core/Cargo.toml',
  'core/Cargo.lock',
  'core/build.sh',
  'core/src/bridge.rs',
  'core/src/backup.rs',
  'core/src/lib.rs',
  'core/src/links.rs',
  'core/src/tests.rs',
  'public/style.css',
  ...[...logos, ...fontsAndIcon].map((name) => 'public/assets/' + name),
  'package.json',
  'package-lock.json',
])
const files = ['phooey-chrome.zip', 'phooey-firefox.zip', 'extension-source.zip']
await writeFile(
  downloads + '/checksums.txt',
  (
    await Promise.all(
      files.map(
        async (file) =>
          createHash('sha256')
            .update(await readFile(downloads + '/' + file))
            .digest('hex') +
          '  ' +
          file,
      ),
    )
  ).join('\n') + '\n',
)
