import { defineConfig, bindings, exports } from 'cf/config'
import * as entrypoint from './worker.ts' with { type: 'cf-worker' }
export default defineConfig({
  worker: {
    domains: ['auth2.phooey.foo'],
    name: 'phooey-auth-2',
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    entrypoint,
    exports: {
      MailEvents: exports.worker(),
      Delivery: exports.durableObject({ storage: 'sqlite' }),
      Account: exports.durableObject({ storage: 'sqlite' }),
      NetworkLimit: exports.durableObject({ storage: 'sqlite' }),
    },
    env: {
      APPLE_TEAM_ID: bindings.secret(),
      SERVICE_MODE: bindings.secret(),
      LOCAL_PREVIEW: bindings.secret(),
      ROUTE_KEY: bindings.secret(),
      LIMIT_KEY: bindings.secret(),
      MAIL: bindings.sendEmail({ allowedSenderAddresses: ['codes@notify2.phooey.foo'] }),
    },
    assets: {
      runWorkerFirst: ['/v1/*', '/api/*', '/.well-known/apple-app-site-association'],
      notFoundHandling: 'single-page-application',
    },
  },
})
