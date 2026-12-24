import { build } from 'esbuild'
import { mkdir, cp, readdir, unlink } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await cp('public', 'dist', { recursive: true })
await cp('core/THIRD-PARTY.txt', 'dist/core-licenses.txt')
const result = await build({
  metafile: true,
  entryPoints: ['src/main.js'],
  outdir: 'dist',
  bundle: true,
  minify: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'external',
  external: ['crypto'],
})

// Only remove obsolete hashed outputs from this bundler after a successful build.
// Public assets and an active development server can stay in place during rebuilds.
const built = new Set(Object.keys(result.metafile.outputs))
for (const file of await readdir('dist', { withFileTypes: true })) {
  if (
    !file.isFile() ||
    !/^(?:backup|chunk|cloud-ui|jsQR|setup-image|vault)-[A-Z0-9]{8}\.js(?:\.LEGAL\.txt)?$/.test(
      file.name,
    )
  )
    continue
  const path = 'dist/' + file.name
  if (!built.has(path.replace(/\.LEGAL\.txt$/, ''))) await unlink(path)
}
