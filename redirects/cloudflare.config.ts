import { defineConfig } from 'cf/config'
import * as entrypoint from './worker.js' with { type: 'cf-worker' }

export default defineConfig({
  worker: {
    name: 'phooey-auth-2-redirects',
    domains: ['auth2.phooey.foo', 'getauth2.phooey.foo'],
    workersDev: false,
    previewUrls: false,
    compatibilityDate: '2026-12-01',
    entrypoint,
  },
})
