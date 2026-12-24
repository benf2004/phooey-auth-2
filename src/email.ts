// A single ASCII mailbox, normalized the same way before routing and event matching.
export function canonicalEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return
  const trimmed = raw.trim()
  if (trimmed.length > 254 || !/^[\x21-\x7e]+$/.test(trimmed)) return
  const parts = trimmed.toLowerCase().split('@')
  if (parts.length !== 2) return
  const [user, host] = parts
  if (user.length > 64 || !/^[-a-z0-9+_]+(?:\.[-a-z0-9+_]+)*$/.test(user)) return
  const labels = host.split('.')
  if (
    labels.length < 2 ||
    !/^[a-z]{2,63}$/.test(labels.at(-1)!) ||
    labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))
  )
    return
  return parts.join('@')
}
export type Outcome = 'delivered' | 'deferred' | 'failed'
export async function messageKey(messageId: unknown, address: unknown): Promise<string | undefined> {
  const email = canonicalEmail(address)
  if (!email || typeof messageId !== 'string' || !/^[!-~]{1,512}$/.test(messageId)) return
  const bytes = new TextEncoder().encode(JSON.stringify(['phooey.mail.v1', messageId, email]))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('')
}
