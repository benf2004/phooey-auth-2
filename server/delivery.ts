import { DurableObject } from 'cloudflare:workers'
import type { Outcome } from '../src/email.ts'
export type Binding = { route: string; generation: string; slot: string; expires: number }
type Row = { state: Outcome | 'pending'; expires: number; binding?: Binding }
function same(a: Binding, b: Binding) {
  return (
    a.route === b.route && a.slot === b.slot && a.generation === b.generation && a.expires === b.expires
  )
}
// One short-lived object per digest of the provider message ID and recipient.
// Either side may arrive first. A terminal failure always wins. Duplicate events
// never refresh the expiry. There is no callback to a vault from this object.
export class Delivery extends DurableObject<unknown> {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env)
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS delivery (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)',
    )
  }
  private read(): Row | undefined {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>('SELECT value FROM delivery WHERE id=1')
      .toArray()[0]
    return row ? JSON.parse(row.value) : undefined
  }
  private async store(row: Row) {
    await this.ctx.storage.setAlarm(row.expires)
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO delivery VALUES (1,?)', JSON.stringify(row))
  }
  async bind(binding: Binding) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now()
      const row = this.read() ?? { state: 'pending', expires: binding.expires }
      if (binding.expires <= now || row.expires <= now || (row.binding && !same(row.binding, binding)))
        return 'failed'
      row.binding = binding
      row.expires = Math.min(binding.expires, row.expires)
      await this.store(row)
      return row.state
    })
  }
  async record(outcome: Outcome): Promise<Binding | undefined> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now()
      const row = this.read() ?? { state: 'pending', expires: now + 16 * 60000 }
      if (row.expires <= now) return
      if (row.state !== 'failed' && (outcome !== 'deferred' || row.state === 'pending'))
        row.state = outcome
      await this.store(row)
      return row.state === 'failed' ? row.binding : undefined
    })
  }
  status(binding: Binding) {
    const row = this.read()
    return row?.binding && same(row.binding, binding) && row.expires > Date.now() ? row.state : 'failed'
  }
  async alarm() {
    const row = this.read()
    if (row && row.expires > Date.now()) {
      await this.ctx.storage.setAlarm(row.expires)
      return
    }
    this.ctx.storage.sql.exec('DELETE FROM delivery')
  }
}
