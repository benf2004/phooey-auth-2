import { entry } from './core.js'
import { parseSetup, exportSetup, hostnames, plan } from './shared-core.js'
export const maxFile = 2500000
const encoder = new TextEncoder()
export function domains(raw = '') {
  return hostnames(raw.trim() ? raw.split(',') : [])
}
function link(text) {
  return {
    ...parseSetup(text),
    id: crypto.randomUUID(),
    modifiedAt: Date.now(),
    domains: [],
    favorite: false,
  }
}
export function parseLines(text) {
  if (encoder.encode(text).length > maxFile) throw Error('File too large.')
  const entries = []
  for (const [i, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim()
    if (!line) continue
    try {
      // Some text exports mark the end of each setup link with a backslash.
      entries.push(link(line.endsWith('\\') ? line.slice(0, -1).trimEnd() : line))
      if (entries.length > 3000) break
    } catch (error) {
      const reason = error.message
      throw Error('Line ' + (i + 1) + ' · ' + reason)
    }
  }
  if (!entries.length || entries.length > 3000) throw Error('Choose a file with 1 to 3,000 accounts.')
  return entries
}
export function exportLinks(entries) {
  return entries.map(exportSetup).join('\n')
}
export function merge(before, incoming) {
  return before.concat(
    plan(before, incoming).map((index) => ({ ...incoming[index], id: crypto.randomUUID() })),
  )
}
const uuid = (x) => typeof x === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x)
export function validate(entries) {
  const seen = new Set()
  if (!Array.isArray(entries) || entries.length > 3000) throw Error()
  return entries.map((e) => {
    if (
      !uuid(e.id) ||
      seen.has(e.id.toLowerCase()) ||
      typeof e.favorite !== 'boolean' ||
      !Array.isArray(e.domains) ||
      e.domains.some((d) => typeof d !== 'string' || d.includes(','))
    )
      throw Error()
    if (
      e.modifiedAt !== undefined &&
      (!Number.isSafeInteger(e.modifiedAt) || e.modifiedAt < 0 || e.modifiedAt > 8640000000000000)
    )
      throw Error()
    seen.add(e.id.toLowerCase())
    const verified = entry(e)
    for (const k of ['issuer', 'account', 'seed', 'digits', 'period', 'algorithm'])
      if (verified[k] !== e[k]) throw Error()
    const sites = domains(e.domains.join(','))
    if (sites.length !== e.domains.length) throw Error()
    if (e.modifiedAt === undefined) delete verified.modifiedAt
    else verified.modifiedAt = e.modifiedAt
    return { ...verified, domains: sites, id: e.id.toLowerCase(), favorite: e.favorite }
  })
}
