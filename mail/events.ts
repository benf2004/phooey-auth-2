import { messageKey, type Outcome } from '../src/email.ts'
export type DeliveryNotice = { id: string; outcome: Outcome }
const statuses = new Set(['delivered', 'deferred', 'failed', 'bounced', 'rejected', 'complained'])
// Only a dedicated Email Sending event subscription should write this queue.
// Discard SMTP diagnostics and recipient details at the consumer boundary.
export async function notice(raw: unknown, zoneId: string): Promise<DeliveryNotice | undefined> {
  if (!/^[a-f0-9]{32}$/.test(zoneId)) throw Error('Missing email zone')
  if (!raw || typeof raw !== 'object') return
  const { type, source, payload } = raw as {
    type?: unknown
    source?: Record<string, unknown>
    payload?: Record<string, unknown>
  }
  if (
    payload?.sender !== 'codes@notify2.phooey.foo' ||
    source?.type !== 'email.sending' ||
    source.domain !== 'notify2.phooey.foo' ||
    source.zoneId !== zoneId
  )
    return
  const status = (payload?.delivery as { status?: unknown } | undefined)?.status
  if (
    typeof status !== 'string' ||
    !statuses.has(status) ||
    type !== 'cf.email.sending.message.' + status ||
    payload?.terminal !== (status !== 'deferred')
  )
    return
  const id = await messageKey(payload.messageId, payload.recipient)
  if (!id) return
  return { id, outcome: status === 'delivered' || status === 'deferred' ? status : 'failed' }
}
