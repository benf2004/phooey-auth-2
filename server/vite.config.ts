import { defineConfig } from 'vite'
import { cloudflare } from '@cloudflare/vite-plugin'
export default defineConfig(({ mode }) => {
  const test = mode === 'integration'
  return {
    plugins: [cloudflare({ persistState: !test })],
    publicDir: '../dist',
    server: { host: '127.0.0.1', port: test ? 8796 : 8794, strictPort: true },
  }
})
