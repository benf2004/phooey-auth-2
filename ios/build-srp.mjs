import { build } from 'esbuild'
await build({
  entryPoints: ['ios/srp.js'],
  bundle: true,
  format: 'iife',
  external: ['crypto'],
  minify: true,
  legalComments: 'external',
  outfile: 'ios/App/srp-bundle.js',
})
