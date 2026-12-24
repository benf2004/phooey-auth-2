import { notice } from './events.ts'
import type { MailEvents } from '../server/worker.ts'
interface Env {
  EMAIL_ZONE_ID: string
  EVENTS: Service<MailEvents>
}
export default {
  async queue(batch: MessageBatch<unknown>, env: Env) {
    for (const message of batch.messages) {
      try {
        const update = await notice(message.body, env.EMAIL_ZONE_ID)
        if (update) await env.EVENTS.record(update.id, update.outcome)
        message.ack()
      } catch {
        // Retry independently. No raw message, recipient or provider error in logs.
        message.retry({ delaySeconds: 5 })
      }
    }
  },
} satisfies ExportedHandler<Env>
