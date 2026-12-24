import { defineConfig } from 'cf/config'
export default defineConfig({
  worker: {
    domains: ['getauth.phooey.foo'],
    name: 'phooey-auth-2-public',
    compatibilityDate: '2026-12-01',
  },
})
