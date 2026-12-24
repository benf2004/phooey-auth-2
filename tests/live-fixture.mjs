// Intercept the production origin in temporary browser profiles. Use the
// actual web adapter and code generator with in-memory fictional accounts.
import { build } from 'esbuild'
export const appURL = 'https://auth2.phooey.foo/'
export async function fixture(entries, name = 'Work') {
  const result = await build({
    stdin: {
      contents: `
    import {liveTab} from './src/live-tab.js'
    import {generate} from './src/core.js'
    window.vault={profile:{name:${JSON.stringify(name)}},entries:${JSON.stringify(entries)}}
    window.__phooeyLiveV1=liveTab({current:()=>window.vault,generate,
      refresh:()=>{window.refreshed=true},lock:()=>{window.vault=null}})
  `,
      resolveDir: process.cwd(),
    },
    minify: true,
    write: false,
    bundle: true,
  })
  return '<!doctype html><title>Phooey test</title><script>' + result.outputFiles[0].text + '</script>'
}
