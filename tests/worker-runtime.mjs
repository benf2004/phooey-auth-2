import { readFile } from 'node:fs/promises'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'

const base = 'server/.cloudflare/output/v1/workers/default/'
const auth = JSON.parse(await readFile(base + 'worker.config.json', 'utf8'))
const script = await readFile(base + 'bundle/index.js', 'utf8')
export function worker(bindings, database) {
  const options = convertV4MiniflareOptions({
    workers: [
      {
        name: auth.name,
        modules: true,
        script,
        compatibilityDate: auth.compatibilityDate,
        compatibilityFlags: auth.compatibilityFlags,
        bindings,
        durableObjects: Object.fromEntries(
          Object.entries(auth.exports)
            .filter(([, c]) => c.type === 'durable-object')
            .map(([className]) => [className, { className, useSQLite: true }]),
        ),
      },
    ],
  })
  return new Miniflare({
    ...options,
    resourcePersistencePath: database,
    isolatedResourcePersistencePath: database,
  })
}
