import { bindings, defineConfig, triggers } from 'cf/config'
import * as entrypoint from './worker.ts' with { type: 'cf-worker' }
export default defineConfig({
  worker: {
    workersDev: false,
    previewUrls: false,
    name: 'phooey-auth-2-mail-events',
    compatibilityDate: '2026-12-01',
    entrypoint,
    env: {
      EMAIL_ZONE_ID: bindings.secret(),
      EVENTS: bindings.worker({ worker: 'phooey-auth-2', exportName: 'MailEvents' }),
    },
    triggers: [
      triggers.queue({
        name: 'phooey-auth-2-delivery',
        maxBatchSize: 10,
        maxBatchTimeout: 1,
        maxRetries: 10,
        retryDelay: 5,
      }),
    ],
  },
})
