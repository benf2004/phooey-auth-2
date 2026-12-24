import { defineConfig } from 'cf/config'
export default defineConfig({
  worker: {
    domains: ['getauth2.phooey.foo'],
    name: 'phooey-auth-2-public',
    compatibilityDate: '2026-12-01',
  },
})
