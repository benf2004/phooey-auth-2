import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
process.chdir(root)
const regenerate = process.argv.includes('--write')
const webOnly = process.argv.includes('--web')
if (regenerate) {
  const registry = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--offline'], {
      encoding: 'utf8',
    }),
  )
  const notices = new Map()
  for (const item of registry.packages.filter((x) => x.source)) {
    const path = dirname(item.manifest_path)
    const files = readdirSync(path)
    const standard = ['LICENSE-MIT', 'LICENSE-MIT.md', 'LICENSE-MIT0', 'LICENSE'].find((f) =>
      files.includes(f),
    )
    if (!standard) throw Error('Review license for ' + item.name)
    for (const name of [standard, ...files.filter((f) => f === 'LICENSE-UNICODE')]) {
      const text = readFileSync(join(path, name), 'utf8').trim()
      if (!notices.has(text)) notices.set(text, [])
      notices.get(text).push(item.name + ' ' + item.version)
    }
  }
  writeFileSync(
    'THIRD-PARTY.txt',
    [...notices]
      .map(([body, packages]) => packages.join(', ') + '\n\n' + body)
      .join('\n\n' + '-'.repeat(72) + '\n\n') + '\n',
  )
}
const paths = [
  'Cargo.toml',
  'Cargo.lock',
  'build.sh',
  'artifacts.mjs',
  ...readdirSync('src')
    .filter((n) => n.endsWith('.rs'))
    .sort()
    .map((n) => 'src/' + n),
  'wasm.js',
  'THIRD-PARTY.txt',
]
const native = [
  'include/PhooeyCore.h',
  'include/module.modulemap',
  ...['macosx', 'iphoneos', 'iphonesimulator'].map((name) => 'lib/' + name + '/libphooey_core.a'),
]
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const files = webOnly ? paths : paths.concat(native)
if (regenerate && !webOnly)
  writeFileSync(
    'checksums.json',
    JSON.stringify(Object.fromEntries(files.map((n) => [n, digest(n)])), null, 2) + '\n',
  )
const expected = JSON.parse(readFileSync('checksums.json'))
for (const name of files)
  if (expected[name] !== digest(name)) throw Error('Shared core changed. Rebuild and check ' + name)
console.log(
  'Verified shared core sources and ' +
    (webOnly ? 'WebAssembly' : 'WebAssembly and Apple libraries') +
    '.',
)
