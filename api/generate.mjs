import contract from './contract.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { format } from 'prettier'
const root = fileURLToPath(new URL('../', import.meta.url))
const output = async (name, source) => {
  if (process.argv.includes('--check')) {
    if ((await readFile(root + name, 'utf8')) !== source)
      throw Error(name + ' is out of date. Run npm run contract.')
  } else await writeFile(root + name, source)
}
const json = JSON.stringify
const document = json(contract, null, 2) + '\n'
await output('api/openapi.json', document)
const api = JSON.parse(document)
const helpers = api.components.schemas,
  routes = {}
for (const [path, methods] of Object.entries(api.paths)) {
  for (const [method, r] of Object.entries(methods)) {
    const request = r.requestBody?.content['application/json'].schema ?? {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    }
    const reply = r.responses[200].content['application/json'].schema
    for (const [kind, action] of Object.entries(r['x-kinds'] ?? { '': r['x-action'] })) {
      if (routes[action]) throw Error('Duplicate ' + action)
      const name = kind ? kind + r.operationId[0].toUpperCase() + r.operationId.slice(1) : r.operationId
      routes[action] = {
        name,
        path: '/v1' + path,
        method: method.toUpperCase(),
        headers: r['x-fields'],
        secured: r.security.length > 0,
        kind,
        request,
        reply,
      }
    }
  }
}
function type(s) {
  if (s.$ref) return s.$ref.split('/').at(-1) + 'Wire'
  if (s.enum) return s.enum.map((v) => json(v)).join('|')
  if (s.type === 'integer') return 'number'
  if (s.type === 'array') return 'Array<' + type(s.items) + '>'
  if (s.type === 'object')
    return Object.keys(s.properties).length
      ? '{' +
          Object.entries(s.properties)
            .map(([k, v]) => k + (s.required.includes(k) ? '' : '?') + ':' + type(v))
            .join(';') +
          '}'
      : 'Record<string, never>'
  return s.type
}
const mark = '// Generated from api/openapi.json by npm run contract.\n'
let ts = mark
for (const [name, def] of Object.entries(helpers))
  ts += 'export type ' + name + 'Wire = ' + type(def) + '\n'
ts += 'export interface Operations {\n'
for (const [key, r] of Object.entries(routes)) {
  const request = structuredClone(r.request)
  for (const k of Object.keys(r.headers))
    if (!r.secured || !['route', 'session'].includes(k)) {
      request.properties[k] = { type: 'string' }
      request.required.push(k)
    }
  ts +=
    json(key) +
    ':{input:' +
    type(request) +
    ';output:' +
    type(r.reply) +
    (key === 'vault/read' ? ' & {revoke?:string}' : '') +
    '}\n'
}
ts += '}\nexport type Action = keyof Operations\n'
ts +=
  'export const routes = ' +
  json(routes) +
  ' as const\nexport const components = ' +
  json(helpers) +
  ' as const\n'
await output(
  'src/api.generated.ts',
  await format(ts, { parser: 'typescript', semi: false, singleQuote: true, printWidth: 110 }),
)
const swiftDict = (entries) =>
  entries.length ? '[' + entries.map(([k, v]) => json(k) + ': ' + v).join(', ') + ']' : '[:]'
function rule(s) {
  if (s.$ref) return '.' + s.$ref.split('/').at(-1).toLowerCase()
  if (s.enum) return '.choice(' + json(s.enum) + ')'
  if (s.type === 'integer') return '.integer(' + s.minimum + ')'
  if (s.type === 'boolean') return '.boolean'
  if (s.type === 'string')
    return (
      '.text(' + s.minLength + ', ' + s.maxLength + ', ' + (s.pattern ? json(s.pattern) : 'nil') + ')'
    )
  if (s.type === 'array') return '.list(' + s.maxItems + ', ' + rule(s.items) + ')'
  return (
    '.object(' +
    json(s.required) +
    ', ' +
    swiftDict(Object.entries(s.properties).map(([k, v]) => [k, rule(v)])) +
    ')'
  )
}
let swift = mark + 'import Foundation\n\nextension WireRule {\n'
for (const [key, def] of Object.entries(helpers))
  swift += '  static let ' + key.toLowerCase() + ': WireRule = ' + rule(def) + '\n'
swift += '}\n\nenum V1Endpoint: String {\n'
for (const [action, r] of Object.entries(routes))
  swift += '  case ' + r.name + ' = ' + json(action) + '\n'
swift += '\n  var contract: WireContract {\n    switch self {\n'
for (const r of Object.values(routes)) {
  const head = swiftDict(Object.entries(r.headers).map(([k, v]) => [k, json(v)]))
  swift +=
    '    case .' +
    r.name +
    ':\n      return WireContract(path: ' +
    json(r.path) +
    ', method: ' +
    json(r.method) +
    ', headers: ' +
    head +
    ', kind: ' +
    json(r.kind) +
    ', authenticated: ' +
    r.secured +
    ',\n        request: ' +
    rule(r.request) +
    ',\n        response: ' +
    rule(r.reply) +
    ')\n'
}
swift += '    }\n  }\n}\n'
await output('ios/App/API.generated.swift', swift)
