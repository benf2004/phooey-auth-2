import { wireJSON } from '../src/wire-json.ts'
import { envelope, fields as snapshotFields, signedMessage } from '../src/snapshot-wire.ts'
import { authenticationRequest, networkIdentity, serving } from './policy.ts'
import { routes, components, type Action } from '../src/api.generated.ts'
import {
  accepts,
  digestBox,
  limitedJSON,
  maxBytes,
  tag,
  validateResponse,
  validToken,
} from '../src/wire.ts'
import { publicPoint, sealReply, replyDigest } from '../src/receipt.ts'
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers'
import { canonicalEmail, messageKey, type Outcome } from '../src/email.ts'
import { Delivery, type Binding } from './delivery.ts'
import { verification, selection } from './messages.ts'
export { Delivery }
import { SRPParameters, SRPRoutines, SRPServerSession, SRPServerSessionStep1 } from 'tssrp6a'
import type { InferEnv, UnwrapConfig } from 'cf/config'
import type config from './cloudflare.config.ts'
type Env = InferEnv<UnwrapConfig<UnwrapConfig<typeof config>['worker']>>
type Payload = Record<string, string>
type Slot = { id: string; publicKey: string; wrapped: string; generation: number }
type Snapshot = {
  owner: string
  vault: string
  epoch: number
  version: number
  salt: string
  master: string
  auth: string
  publicKey: string
  box: string
}
type AccountState = {
  email: string
  salt: string
  verifier: string
  meta: Omit<Snapshot, 'box'>
  signedSnapshots?: boolean
  ciphertextDigest?: string
  securityRevision?: number
  recovery?: Slot
  prepared?: Omit<Slot, 'wrapped'>
}
type Receipt = {
  revision?: number
  browser?: string
  cap: string
  slot: string
  version: number
  native: boolean
  status: 'pending' | 'canceled' | 'committed'
  expires: number
  digest?: string
  responseKey: string
  nonce: string
  epoch: number
  sealed?: { enc: string; ct: string }
  cookieBox?: string
  session?: string
}
async function cookieKey(binding: string) {
  return crypto.subtle.importKey('raw', decodeHex(binding), 'AES-GCM', false, ['encrypt', 'decrypt'])
}
async function sealCookie(binding: string, digest: string, result: object) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: text.encode(digest) },
    await cookieKey(binding),
    text.encode(JSON.stringify(result)),
  )
  return encode(iv) + encode(new Uint8Array(data))
}
async function openCookie(binding: string, digest: string, sealed: string) {
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(sealed.slice(0, 16)), additionalData: text.encode(digest) },
    await cookieKey(binding),
    decode(sealed.slice(16)),
  )
  return JSON.parse(new TextDecoder().decode(raw)) as { token: string }
}
type ChangeReceipt = Omit<Receipt, 'slot' | 'revision' | 'session' | 'browser' | 'cookieBox'> & {
  session: string
  revision: number
}
type Session = {
  id: string
  revokeHash?: string
  hash: string
  csrf: string
  created: number
  until: number
  fresh: number
  kind: string
}
type Mailing = { generation: string; expires: number; message?: string; failed?: boolean }
type Ticket = Mailing & { hash: string; attempts: number; handle: string }
type Link = Mailing & { epoch: number }
type Namespaces = {
  Delivery: DurableObjectNamespace<Delivery>
  Account: DurableObjectNamespace<Account>
  NetworkLimit: DurableObjectNamespace<NetworkLimit>
}
// A queue-only Worker receives permission to call this named entrypoint.
// It can supply a delivery outcome but cannot fetch vaults or query identities.
export class MailEvents extends WorkerEntrypoint<Env> {
  async record(id: string, outcome: Outcome): Promise<void> {
    if (!/^[a-f0-9]{64}$/.test(id) || !['failed', 'delivered', 'deferred'].includes(outcome))
      throw Error()
    const scope = this.ctx.exports as unknown as Namespaces
    const affected = await scope.Delivery.getByName(id).record(outcome)
    if (affected) await scope.Account.getByName(affected.route).invalidate(affected, id)
  }
}
type Input = {
  path: Action
  condition?: string
  epoch?: string
  digest?: string
  data: Payload
  route: string
  cookie: string
  csrf: string
  local: boolean
  native: boolean
}
type Result = { status: number; body: object; cookie?: string; headers?: Record<string, string> }
const text = new TextEncoder()
const routines = new SRPRoutines(new SRPParameters())
const random = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '')
const encode = (v: Uint8Array) => {
  let s = ''
  for (let i = 0; i < v.length; i += 8192) s += String.fromCharCode(...v.subarray(i, i + 8192))
  return btoa(s)
}
function decode(v: string) {
  return Uint8Array.from(atob(v), (x) => x.charCodeAt(0))
}
const hex = (v: ArrayBuffer) =>
  Array.from(new Uint8Array(v), (x) => x.toString(16).padStart(2, '0')).join('')
const sha = async (v: string) => hex(await crypto.subtle.digest('SHA-256', text.encode(v)))
// Derived from the random bearer, scoped to denial of further access only.
// Storage holds a separate digest. The retry ticket cannot authenticate a read.
const revokeOnly = (token: string) => sha('phooey.auth/revoke-only/v1/' + token)
async function mac(k: string, v: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(k),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return hex(await crypto.subtle.sign('HMAC', key, text.encode(v)))
}
async function verify(pub: string, value: string, sig: string) {
  try {
    if (sig.length !== 88 || pub.length !== 44) return false
    const key = await crypto.subtle.importKey('raw', decode(pub), 'Ed25519', false, ['verify'])
    return await crypto.subtle.verify('Ed25519', key, decode(sig), text.encode(value))
  } catch {
    return false
  }
}
// Validate the persistent proof independently of the one-use request signature.
// Previously registered preview accounts may still have an immutable legacy outbox.
async function validSnapshot(p: Snapshot, operation?: string, signedRequired = true) {
  try {
    const raw = decode(p.box)
    const meta = envelope(raw)
    if (!meta) return !signedRequired
    if (operation !== undefined && operation !== meta.operation) return false
    const ad = text.encode(
      JSON.stringify(['phooey-cloud-2', 'secretstream-ed25519-1', snapshotFields(p, meta.operation)]),
    )
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', meta.ciphertext))
    const key = await crypto.subtle.importKey('raw', decode(p.publicKey), 'Ed25519', false, ['verify'])
    return crypto.subtle.verify('Ed25519', key, meta.signature, signedMessage(ad, raw.length, digest))
  } catch {
    return false
  }
}
function pin() {
  let n = 4294967295
  while (n >= 4294000000) n = crypto.getRandomValues(new Uint32Array(1))[0]
  return String(n % 1000000).padStart(6, '0')
}
function validHex(v: string, length = 512) {
  return typeof v === 'string' && v.length <= length && /^[a-f\d]+$/.test(v)
}
function big(v: string) {
  if (!validHex(v)) throw Error()
  return BigInt('0x' + v)
}
const id = (v: string) =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)
function slot(value: string, prepare = false): Slot {
  const p = wireJSON(value) as Slot
  if (
    !id(p.id) ||
    decode(p.publicKey).length !== 32 ||
    (prepare ? p.wrapped !== undefined : !accepts(components.Access.properties.master, p.wrapped))
  )
    throw Error()
  if (!Number.isSafeInteger(p.generation) || p.generation < 1 || p.generation > 0xffffffff) throw Error()
  return { id: p.id, publicKey: p.publicKey, wrapped: p.wrapped, generation: p.generation }
}
function snapshot(value: string): Snapshot {
  const p = wireJSON(value) as Snapshot
  if (!accepts(components.Snapshot, p)) throw Error()
  if (
    !id(p.owner) ||
    !id(p.vault) ||
    ![p.version, p.epoch].every((n) => Number.isSafeInteger(n) && n > 0) ||
    decode(p.salt).length !== 16 ||
    p.master.startsWith('k1.') !== p.auth.startsWith('k1.') ||
    decode(p.publicKey).length !== 32 ||
    p.box.length > 2000000 ||
    decode(p.box).length < 41
  )
    throw Error()
  return {
    owner: p.owner,
    vault: p.vault,
    epoch: p.epoch,
    version: p.version,
    salt: p.salt,
    master: p.master,
    auth: p.auth,
    publicKey: p.publicKey,
    box: p.box,
  }
}
const ok = (body: object = {}): Result => ({ status: 200, body })
const fail = (status = 400): Result => ({
  status,
  body: {
    error:
      status === 409
        ? 'Changed on another device.'
        : status === 429
          ? 'Too many requests. Try later.'
          : 'Request could not be completed.',
  },
})
const windowId = () => Math.floor(Date.now() / 900000)
class Counters extends DurableObject<Env> {
  constructor(state: DurableObjectState, env: Env) {
    super(state, env)
    state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS limits(name TEXT PRIMARY KEY, window INTEGER, used INTEGER)',
    )
  }
  charge(name: string, limit: number) {
    return this.ctx.storage.transactionSync(() => {
      const row = this.ctx.storage.sql
        .exec<{ used: number }>(
          'INSERT INTO limits VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET used=CASE WHEN window=excluded.window THEN used+1 ELSE 1 END,window=excluded.window RETURNING used',
          name,
          windowId(),
        )
        .one()
      return row.used <= limit
    })
  }
}
export class NetworkLimit extends Counters {
  async allowed(auth: boolean) {
    const end = (windowId() + 1) * 900000
    const allowed = this.charge('service', auth ? 100 : 600)
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(end)
    return allowed
  }
  async alarm() {
    const now = windowId()
    const sql = this.ctx.storage.sql
    sql.exec('DELETE FROM limits WHERE window < ?', now)
    if (sql.exec('SELECT 1 FROM limits LIMIT 1').toArray().length)
      await this.ctx.storage.setAlarm((now + 1) * 900000)
  }
}
export class Account extends Counters {
  constructor(state: DurableObjectState, env: Env) {
    super(state, env)
    state.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS kv(name TEXT PRIMARY KEY,value TEXT NOT NULL,expires INTEGER); CREATE TABLE IF NOT EXISTS vault(id INTEGER PRIMARY KEY,data BLOB NOT NULL)',
    )
  }
  private read<T>(key: string): T | undefined {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>(
        'SELECT value FROM kv WHERE name=? AND (expires IS NULL OR expires>?)',
        key,
        Date.now(),
      )
      .toArray()[0]
    return row ? JSON.parse(row.value) : undefined
  }
  private put(key: string, value: unknown, expiry: number | null = null) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO kv VALUES(?,?,?)',
      key,
      JSON.stringify(value),
      expiry,
    )
  }
  private drop(key: string) {
    this.ctx.storage.sql.exec('DELETE FROM kv WHERE name=?', key)
  }
  private store(meta: AccountState, snap: Snapshot, digest?: string) {
    meta.ciphertextDigest = digest
    meta.signedSnapshots = snap.box.startsWith(btoa('PHOOEY'))
    const { box, ...header } = snap
    meta.meta = header
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO vault VALUES(1,?)', decode(box).buffer)
    this.put('account', meta)
  }
  private snapshot(a: AccountState) {
    const box = encode(
      new Uint8Array(
        this.ctx.storage.sql.exec<{ data: ArrayBuffer }>('SELECT data FROM vault WHERE id=1').one().data,
      ),
    )
    return { ...a.meta, box }
  }
  private sessions() {
    return this.read<Session[]>('sessions')?.filter((s) => s.until > Date.now()) ?? []
  }
  private async respondReceipt(receipt: Receipt, s: Session, binding: string) {
    if (!receipt.sealed || !receipt.digest || receipt.session !== s.id || s.until <= Date.now())
      return fail(409)
    const r = ok({ sealed: receipt.sealed })
    if (s.kind === 'web') {
      if (!receipt.cookieBox) return fail(409)
      const { token } = await openCookie(binding, receipt.digest, receipt.cookieBox)
      if ((await sha(token)) !== s.hash) return fail(409)
      r.cookie =
        '__Host-pa-' +
        s.id +
        '=' +
        token +
        '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' +
        Math.max(0, Math.floor((s.until - Date.now()) / 1000))
    }
    return r
  }
  private async issue(
    a: AccountState,
    native: boolean,
    extra: object = {},
    registration?: { snapshot: Snapshot; grantHash: string },
  ) {
    const token = random(),
      csrf = random(),
      now = Date.now(),
      lifetime = native ? 2592000 : 900
    const s: Session = {
      id: random(),
      hash: await sha(token),
      revokeHash: await sha(await revokeOnly(token)),
      csrf: await sha(csrf),
      created: now,
      until: now + lifetime * 1000,
      fresh: now,
      kind: native ? 'apple' : 'web',
    }
    const r = ok({
      snapshot: registration?.snapshot ?? this.snapshot(a),
      session: s.id,
      revoke: await revokeOnly(token),
      until: s.until,
      csrf,
      ...(native ? { token } : {}),
      ...extra,
    })
    if (!native)
      r.cookie =
        '__Host-pa-' +
        s.id +
        '=' +
        token +
        '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' +
        lifetime
    // No async work between grant consumption, account creation and the first session.
    this.ctx.storage.transactionSync(() => {
      if (registration) {
        if (
          this.read<AccountState>('account') ||
          this.read<{ hash: string }>('grant')?.hash !== registration.grantHash
        )
          throw Error()
        this.store(a, registration.snapshot)
        this.drop('grant')
      }
      this.put('sessions', registration ? [s] : [s, ...this.sessions()].slice(0, 10))
    })
    return r
  }
  invalidate(binding: Binding, id: string) {
    this.ctx.storage.transactionSync(() => {
      const ticket = this.read<Mailing>(binding.slot)
      if (
        ticket &&
        ticket.message === id &&
        ticket.generation === binding.generation &&
        ticket.expires === binding.expires
      )
        this.put(
          binding.slot,
          {
            generation: ticket.generation,
            expires: ticket.expires,
            failed: true,
            handle: (ticket as Ticket).handle,
          },
          ticket.expires,
        )
    })
  }
  private delivery(key: string) {
    return (this.ctx.exports as unknown as Namespaces).Delivery.getByName(key)
  }
  private async send(input: Input, slot: string, ticket: Ticket | Link, mail: EmailMessageBuilder) {
    const { route, local, data } = input
    const { generation, expires } = ticket
    this.put(slot, ticket, expires)
    try {
      const sent = local ? { messageId: random() } : await this.env.MAIL.send(mail)
      const message = await messageKey(sent?.messageId, data.email)
      if (!message) throw Error()
      const registry = this.delivery(message)
      // The loopback mailbox exercises provider confirmation before registration.
      if (local) await registry.record('delivered')
      if (
        (await registry.bind({ generation, route, slot, expires })) === 'failed' ||
        Date.now() >= expires
      )
        throw Error()
      this.put(slot, { ...ticket, message }, expires)
      return true
    } catch {
      this.drop(slot)
      return false
    }
  }
  private async deliveryError(route: string, slot: string, ticket: Mailing) {
    if (ticket.failed || !ticket.message || ticket.expires <= Date.now()) return fail(410)
    try {
      const { generation, expires } = ticket
      const result = await this.delivery(ticket.message).status({ route, slot, generation, expires })
      if (result === 'failed' || expires <= Date.now()) return fail(410)
      if (result !== 'delivered') return fail(425)
    } catch {
      return fail(503)
    }
  }
  private async scheduleCleanup() {
    const storage = this.ctx.storage
    const { deadline } = storage.sql
      .exec<{ deadline: number | null }>(
        'SELECT MIN(expiry) AS deadline FROM (SELECT MIN(expires) AS expiry FROM kv UNION ALL SELECT MIN((window+1)*900000) FROM limits)',
      )
      .one()
    const sessions = this.read<Session[]>('sessions') ?? []
    const next = Math.min(deadline ?? Infinity, ...sessions.map((s) => s.until))
    if (!Number.isFinite(next)) return
    const scheduled = await storage.getAlarm()
    if (scheduled === null || next < scheduled) await storage.setAlarm(next)
  }
  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec('DELETE FROM kv WHERE expires<=?', Date.now())
      this.ctx.storage.sql.exec('DELETE FROM limits WHERE window < ?', windowId())
      const sessions = this.read<Session[]>('sessions')
      if (sessions) {
        const live = sessions.filter((s) => s.until > Date.now())
        if (!live.length) this.drop('sessions')
        else if (live.length !== sessions.length) this.put('sessions', live)
      }
      await this.scheduleCleanup()
    })
  }
  async dispatch(input: Input): Promise<Result> {
    if (!serving(this.env.SERVICE_MODE, input.local && this.env.LOCAL_PREVIEW === '1')) return fail(503)
    return this.ctx.blockConcurrencyWhile(async () => {
      try {
        return await this.handle(input)
      } catch {
        return fail()
      } finally {
        await this.scheduleCleanup()
      }
    })
  }
  private async handle(input: Input): Promise<Result> {
    const { path, data: d, route, cookie, csrf, local, native } = input
    const sql = this.ctx.storage.sql,
      now = Date.now()
    sql.exec('DELETE FROM kv WHERE expires<=?', now)
    const a = this.read<AccountState>('account')
    if (path === 'login/link/request') {
      if (!this.charge('mail', 5)) return fail(429)
      const key = random(),
        expires = now + 900000
      const link = 'https://auth2.phooey.foo/sign-in/link#' + route + '.' + key
      const name = 'link:' + (await sha(key))
      const sent = await this.send(
        input,
        name,
        { generation: random(), expires, epoch: a?.meta.epoch ?? -1 },
        selection(d.email, link),
      )
      if (!sent) return fail(503)
      return ok(local ? { testLink: link } : {})
    }
    if (path === 'login/link/redeem') {
      const name = 'link:' + (await sha(d.key)),
        ticket = this.read<Link>(name)
      if (!a || !ticket || ticket.epoch !== a.meta.epoch) return fail(401)
      const error = await this.deliveryError(route, name, ticket)
      if (error) return error
      this.drop(name)
      return ok({ email: a.email })
    }
    if (path === 'signup/send') {
      if (!this.charge('mail', 5)) return fail(429)
      const handle = random(),
        code = pin(),
        expires = now + 600000
      const ticket = {
        generation: random(),
        handle,
        expires,
        attempts: 0,
        hash: await mac(this.env.ROUTE_KEY, handle + code),
      }
      if (!(await this.send(input, 'pin', ticket, verification(d.email, code)))) return fail(503)
      return ok({ handle, ...(local ? { testCode: code } : {}) })
    }
    if (path === 'signup/verify') {
      const ticket = this.read<Ticket>('pin')
      if (!ticket || ticket.handle !== d.handle || ticket.attempts >= 5) return fail(401)
      const error = await this.deliveryError(route, 'pin', ticket)
      if (error) return error
      const valid =
        /^\d{6}$/.test(d.code) && ticket.hash === (await mac(this.env.ROUTE_KEY, ticket.handle + d.code))
      const grant = random(),
        owner = crypto.randomUUID(),
        hash = await sha(grant)
      return this.ctx.storage.transactionSync(() => {
        const current = this.read<Ticket>('pin')
        if (
          !current ||
          current.failed ||
          current.generation !== ticket.generation ||
          current.attempts >= 5
        )
          return fail(401)
        if (!valid) {
          current.attempts++
          this.put('pin', current, current.expires)
          return fail(401)
        }
        this.drop('pin')
        if (a) return ok({ existing: true })
        this.put('grant', { hash, owner }, Date.now() + 900000)
        return ok({ owner, grant })
      })
    }
    if (path === 'signup/complete') {
      const grant = this.read<{ hash: string; owner: string }>('grant')
      if (a || !grant || grant.hash !== (await sha(d.grant))) return fail(401)
      const snap = snapshot(d.snapshot)
      if (
        !snap.master.startsWith('k1.') ||
        snap.owner !== grant.owner ||
        snap.version !== 1 ||
        snap.epoch !== 1 ||
        !validHex(d.salt, 128) ||
        !validHex(d.verifier) ||
        big(d.verifier) <= 1n ||
        big(d.verifier) >= routines.parameters.primeGroup.N
      )
        return fail()
      if (
        !(await verify(
          snap.publicKey,
          JSON.stringify([path, d.grant, d.salt, d.verifier, d.snapshot]),
          d.signature,
        ))
      )
        return fail(403)
      if (!(await validSnapshot(snap))) return fail(403)
      const account = { email: d.email, salt: d.salt, verifier: d.verifier, meta: snap }
      return this.issue(account, native, {}, { snapshot: snap, grantHash: grant.hash })
    }
    if (path === 'login/start') {
      if (!this.charge('login', 10)) return fail(429)
      const owner =
        a?.meta.owner ??
        (await mac(this.env.ROUTE_KEY, 'absent:' + route))
          .slice(0, 32)
          .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5')
      const salt = a?.salt ?? (await mac(this.env.ROUTE_KEY, 'salt:' + route)).slice(0, 32)
      const verifier = a?.verifier ?? (await mac(this.env.ROUTE_KEY, 'verifier:' + route))
      const step = await new SRPServerSession(routines).step1(owner, big(salt), big(verifier))
      const handle = random()
      this.put(
        'login:' + handle,
        { state: step.toJSON(), epoch: a?.meta.epoch ?? 0, native },
        now + 120000,
      )
      return ok({
        owner,
        salt,
        B: step.B.toString(16),
        handle,
        kdf:
          a?.meta.salt ??
          encode(decodeHex((await mac(this.env.ROUTE_KEY, 'kdf:' + route)).slice(0, 32))),
      })
    }
    if (path === 'login/finish') {
      const key = 'login:' + d.handle
      const login = this.read<{
        state: ReturnType<SRPServerSessionStep1['toJSON']>
        epoch: number
        native: boolean
      }>(key)
      this.drop(key)
      if (!login || !a || login.epoch !== a.meta.epoch || login.native !== native) return fail(401)
      try {
        const step = SRPServerSessionStep1.fromState(routines, login.state)
        const M2 = await step.step2(big(d.A), big(d.M1))
        return this.issue(a, native, { M2: M2.toString(16) })
      } catch {
        return fail(401)
      }
    }
    if (path.startsWith('recovery/') && !['recovery/prepare', 'recovery/activate'].includes(path)) {
      if (
        ['recovery/start', 'recovery/prove', 'recovery/commit'].includes(path) &&
        !this.charge('recovery', 20)
      )
        return fail(429)
      if (path === 'recovery/start') {
        const nonce = random()
        this.put('recover:' + nonce, { slot: d.slot }, now + 120000)
        return ok({ nonce })
      }
      if (!a || !id(d.operation)) return fail(401)
      const name = 'reset:' + d.operation
      const receipt = this.read<Receipt>(name)
      if (path === 'recovery/prove') {
        if (
          !a.recovery ||
          d.slot !== a.recovery.id ||
          d.generation !== String(a.recovery.generation ?? 1) ||
          receipt ||
          !validHex(d.cap, 64) ||
          d.cap.length !== 64
        )
          return fail(401)
        const challenge = this.read<{ slot: string }>('recover:' + d.nonce)
        this.drop('recover:' + d.nonce)
        if (
          challenge?.slot !== d.slot ||
          !(await verify(
            a.recovery.publicKey,
            JSON.stringify([
              path,
              route,
              d.slot,
              d.generation,
              d.nonce,
              d.operation,
              d.cap,
              d.responseKey,
            ]),
            d.proof,
          ))
        )
          return fail(401)
        await publicPoint(d.responseKey)
        const expires = now + 600000
        const browser = random()
        this.put(
          name,
          {
            responseKey: d.responseKey,
            nonce: d.nonce,
            epoch: a.meta.epoch,
            revision: a.securityRevision ?? 0,
            cap: d.cap,
            slot: d.slot,
            version: a.meta.version,
            native,
            browser: native ? undefined : await sha(browser),
            status: 'pending',
            expires,
          },
          expires,
        )
        const answer = ok({
          revision: a.securityRevision ?? 0,
          snapshot: this.snapshot(a),
          wrapped: a.recovery.wrapped,
          email: a.email,
        })
        if (!native)
          answer.cookie =
            '__Host-pa-reset-' +
            d.operation +
            '=' +
            browser +
            '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900'
        return answer
      }
      if (
        !receipt ||
        native !== receipt.native ||
        (!native && receipt.browser !== (await sha(cookie))) ||
        !validHex(d.capability, 64) ||
        d.capability.length !== 64 ||
        receipt.cap !== (await sha(d.capability))
      )
        return fail(401)
      if (path === 'recovery/cancel' && receipt.status === 'pending') {
        receipt.status = 'canceled'
        this.put(name, receipt, receipt.expires)
      }
      if (path === 'recovery/status' || path === 'recovery/cancel') return ok({ status: receipt.status })
      if (path === 'recovery/commit') {
        if (
          receipt.responseKey !== d.responseKey ||
          receipt.nonce !== d.nonce ||
          String(receipt.revision) !== d.revision
        )
          return fail(409)
        const input = JSON.stringify([
          path,
          route,
          d.slot,
          d.operation,
          receipt.cap,
          d.responseKey,
          d.nonce,
          d.revision,
          d.salt,
          d.verifier,
          d.snapshot,
        ])
        const digest = await replyDigest(input, {
          signature: d.signature,
          proof: d.proof,
          replacement: d.replacement,
        })
        if (receipt.status === 'committed') {
          const session = this.sessions().find((x) => x.id === receipt.session)
          if (!session || !receipt.sealed || digest !== receipt.digest) return fail(409)
          if (a.meta.epoch !== receipt.epoch + 1) return fail(409)
          return this.respondReceipt(receipt, session, cookie)
        }
        if (
          receipt.status !== 'pending' ||
          !a.recovery ||
          a.recovery.id !== d.slot ||
          receipt.slot !== d.slot ||
          (receipt.revision ?? 0) !== (a.securityRevision ?? 0) ||
          receipt.epoch !== a.meta.epoch ||
          receipt.version !== a.meta.version
        )
          return fail(409)
        if (
          !(await verify(a.recovery.publicKey, input, d.proof)) ||
          !(await verify(a.meta.publicKey, input, d.signature))
        )
          return fail(401)
        return this.rotate(a, d, native, undefined, { receipt, digest, name, binding: cookie })
      }
      return fail()
    }
    if (!a) return fail(401)
    // Authorization here grants only status or irreversible cancellation.
    // No session credential or sealed reply is available on these routes.
    if (path === 'security/password/status' || path === 'security/password/cancel') {
      if (!id(d.operation) || !validHex(d.capability, 64) || d.capability.length !== 64) return fail(401)
      const key = 'password:' + d.operation
      const r = this.read<ChangeReceipt>(key)
      if (!r || r.native !== native || r.cap !== (await sha(d.capability))) return fail(401)
      if (
        r.status === 'pending' &&
        (path.endsWith('/cancel') ||
          !this.sessions().some((s) => s.id === r.session) ||
          a.meta.epoch !== r.epoch ||
          a.meta.version !== r.version ||
          (a.securityRevision ?? 0) !== r.revision)
      ) {
        r.status = 'canceled'
        this.put(key, r, Math.max(r.expires, now + 600000))
      }
      return ok({ status: r.status })
    }
    const session = this.sessions().find((s) => s.id === d.session)
    if (path === 'logout/pending') {
      if (
        !validHex(d.revoke, 64) ||
        d.revoke.length !== 64 ||
        !validHex(d.session, 64) ||
        d.session.length !== 64
      )
        return fail()
      if (!session) return ok()
      if (!session.revokeHash || session.revokeHash !== (await sha(d.revoke))) return fail(403)
      this.ctx.storage.transactionSync(() => {
        this.drop('tab:' + session.id)
        this.put(
          'sessions',
          this.sessions().filter((s) => s.id !== session.id),
        )
      })
      const result = ok()
      if (session.kind === 'web')
        result.cookie =
          '__Host-pa-' + session.id + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0'
      return result
    }
    if (
      !session ||
      session.hash !== (await sha(cookie)) ||
      session.csrf !== (await sha(csrf)) ||
      native !== (session.kind === 'apple')
    )
      return fail(401)
    if (!native && ['session/seal', 'session/resume', 'session/forget'].includes(path)) {
      const name = 'tab:' + session.id
      if (path === 'session/forget') {
        this.drop(name)
        return ok()
      }
      if (!validHex(d.next, 64) || d.next.length !== 64) return fail()
      const guard = this.read<{ handle: string; share: string; epoch: number }>(name)
      if (
        path === 'session/resume' &&
        (!guard || guard.epoch !== a.meta.epoch || guard.handle !== (await sha(d.handle)))
      )
        return fail(401)
      const share = random()
      this.put(name, { handle: await sha(d.next), share, epoch: a.meta.epoch }, session.until)
      return ok({
        share,
        ...(path === 'session/resume' ? { previous: guard?.share } : {}),
        until: session.until,
        epoch: a.meta.epoch,
      })
    }
    if (path === 'session' || path === 'security')
      return ok({
        version: a.meta.version,
        epoch: a.meta.epoch,
        until: session.until,
        freshUntil: Math.min(session.until, session.fresh + 300000),
        recovery: !!a.recovery,
        prepared: !!a.prepared,
      })
    if (path === 'sessions')
      return ok({
        sessions: this.sessions().map(({ id, kind, created, until }) => ({ id, kind, created, until })),
      })
    if (path === 'sessions/revoke' || path === 'logout') {
      this.put(
        'sessions',
        this.sessions().filter((s) => s.id !== (path === 'logout' ? session.id : d.id)),
      )
      return ok()
    }
    if (path === 'vault/read' || path === 'vault/access') {
      // A tag can only short-circuit the transfer after cookie/bearer and CSRF
      // validation. Never store the session's revocation token in the account.
      let snapshot: Snapshot | undefined
      if (!a.ciphertextDigest) {
        snapshot = this.snapshot(a)
        a.ciphertextDigest = await digestBox(snapshot.box)
        this.put('account', a)
      }
      const digest = a.ciphertextDigest
      const stamp = { digest, version: a.meta.version, epoch: a.meta.epoch }
      if (path === 'vault/access') return ok({ ...stamp, access: a.meta })
      const headers: Record<string, string> = { ETag: tag(a.meta), 'X-Vault-Digest': digest }
      if (input.condition === headers.ETag) return { status: 304, body: {}, headers }
      if (session.revokeHash) headers['X-Phooey-Revoke'] = await revokeOnly(cookie)
      return { ...ok({ ...stamp, snapshot: snapshot ?? this.snapshot(a), email: a.email }), headers }
    }
    if (path === 'vault/write') {
      if (!input.condition) return fail(428)
      if (!id(d.operation) || !validToken(input.digest) || !input.epoch) return fail()
      const next = snapshot(d.snapshot)
      if (next.version < 2 || input.condition !== tag(next, -1) || input.epoch !== String(next.epoch))
        return fail(412)
      const ciphertext = await digestBox(next.box)
      if (input.digest !== ciphertext) return fail(422)
      const signed = JSON.stringify([path, d.operation, d.snapshot])
      if (!(await verify(a.meta.publicKey, signed, d.signature))) return fail(403)
      if (
        (['owner', 'vault', 'epoch', 'salt', 'master', 'auth', 'publicKey'] as const).some(
          (k) => next[k] !== a.meta[k],
        )
      )
        return fail(409)
      const digest = await sha(signed)
      const receipt = this.read<{ digest: string; version: number }>('op:' + d.operation)
      const reply = ok({ version: next.version, epoch: next.epoch, digest: ciphertext })
      if (receipt)
        return receipt.digest === digest && receipt.version === next.version ? reply : fail(409)
      if (!(await validSnapshot(next, d.operation, !!a.signedSnapshots))) return fail(403)
      if (input.condition !== tag(a.meta) || next.version !== a.meta.version + 1) return fail(412)
      if (session.until <= Date.now()) return fail(401)
      this.ctx.storage.transactionSync(() => {
        this.store(a, next, ciphertext)
        this.put('op:' + d.operation, { digest, version: next.version }, now + 86400000)
      })
      return reply
    }
    const revision = a.securityRevision ?? 0
    if (path === 'security/reauth/start') {
      if (!this.charge('login', 10)) return fail(429)
      const step = await new SRPServerSession(routines).step1(a.meta.owner, big(a.salt), big(a.verifier))
      const handle = random()
      this.put(
        'reauth:' + handle,
        { state: step.toJSON(), session: session.id, epoch: a.meta.epoch, revision },
        now + 120000,
      )
      return ok({ owner: a.meta.owner, kdf: a.meta.salt, salt: a.salt, B: step.B.toString(16), handle })
    }
    if (path === 'security/reauth/finish') {
      const key = 'reauth:' + d.handle
      const proof = this.read<{
        state: ReturnType<SRPServerSessionStep1['toJSON']>
        session: string
        epoch: number
        revision: number
      }>(key)
      if (!proof || proof.session !== session.id) return fail(403)
      this.drop(key)
      if (proof.epoch !== a.meta.epoch || proof.revision !== revision) return fail(409)
      try {
        const step = SRPServerSessionStep1.fromState(routines, proof.state)
        const m2 = await step.step2(big(d.A), big(d.M1))
        if (session.until <= Date.now()) return fail(401)
        this.put(
          'sessions',
          this.sessions().map((s) => (s.id === session.id ? { ...s, fresh: now } : s)),
        )
        return ok({
          M2: m2.toString(16),
          revision,
          version: a.meta.version,
          epoch: a.meta.epoch,
          until: session.until,
        })
      } catch {
        return fail(403)
      }
    }
    if (path === 'security/password/reserve') {
      if (session.fresh + 300000 < now) return fail(403)
      if (!id(d.operation) || !validHex(d.cap, 64) || d.cap.length !== 64) return fail()
      if (
        d.revision !== String(revision) ||
        d.version !== String(a.meta.version) ||
        d.epoch !== String(a.meta.epoch) ||
        this.read('password:' + d.operation)
      )
        return fail(409)
      await publicPoint(d.responseKey)
      const nonce = random(),
        expires = Math.min(session.until, session.fresh + 300000)
      this.put(
        'password:' + d.operation,
        {
          revision,
          version: a.meta.version,
          epoch: a.meta.epoch,
          session: session.id,
          nonce,
          native,
          cap: d.cap,
          responseKey: d.responseKey,
          status: 'pending',
          expires,
        } satisfies ChangeReceipt,
        expires,
      )
      return ok({ nonce })
    }
    if (path === 'security/password') {
      if (!id(d.operation)) return fail()
      const pending = this.read<ChangeReceipt>('password:' + d.operation)
      if (
        !pending ||
        pending.session !== session.id ||
        pending.native !== native ||
        pending.status === 'canceled' ||
        pending.responseKey !== d.responseKey ||
        pending.nonce !== d.nonce ||
        pending.revision !== Number(d.revision) ||
        !validHex(d.capability, 64) ||
        d.capability.length !== 64 ||
        (await sha(d.capability)) !== pending.cap
      )
        return fail(409)
      const fields = [
        path,
        d.session,
        d.operation,
        d.revision,
        pending.cap,
        d.responseKey,
        d.nonce,
        d.salt,
        d.verifier,
        d.snapshot,
      ]
      const input = JSON.stringify(fields)
      const digest = await replyDigest(input, { signature: d.signature, replacement: d.replacement })
      if (pending.status === 'committed') {
        if (pending.digest !== digest || !pending.sealed || a.meta.epoch !== pending.epoch + 1)
          return fail(409)
        return ok({ sealed: pending.sealed })
      }
      if (session.fresh + 300000 < now) return fail(403)
      if (
        pending.revision !== revision ||
        pending.version !== a.meta.version ||
        pending.epoch !== a.meta.epoch
      )
        return fail(409)
      if (!(await verify(a.meta.publicKey, input, d.signature))) return fail(403)
      return this.rotate(a, d, native, session, undefined, { pending, digest })
    }
    if (session.fresh + 300000 < now) return fail(403)
    if (path === 'security/recovery-challenge') {
      if (!['prepare', 'activate'].includes(d.intent) || d.version !== String(a.meta.version))
        return fail(409)
      const nonce = random()
      this.put(
        'authz:' + nonce,
        { intent: d.intent, session: session.id, revision, version: d.version, epoch: a.meta.epoch },
        now + 120000,
      )
      return ok({ nonce, revision })
    }
    if (path === 'recovery/prepare' || path === 'recovery/activate') {
      if (!validHex(d.nonce, 64) || d.nonce.length !== 64) return fail()
      const prepare = path === 'recovery/prepare'
      const next = slot(d.slot, prepare)
      const input = JSON.stringify([path, d.session, d.version, d.revision, d.nonce, d.slot])
      const digest = await sha(JSON.stringify([input, d.signature, d.proof ?? '']))
      const key = 'authz:' + d.nonce
      const challenge = this.read<{
        digest?: string
        session: string
        version: string
        epoch: number
        revision: number
        intent: string
      }>(key)
      if (!challenge || challenge.session !== session.id) return fail(409)
      if (challenge.digest) return challenge.digest === digest ? ok() : fail(409)
      if (
        challenge.revision !== revision ||
        d.revision !== String(revision) ||
        challenge.version !== d.version ||
        challenge.epoch !== a.meta.epoch ||
        path !== 'recovery/' + challenge.intent ||
        d.version !== String(a.meta.version)
      )
        return fail(409)
      if (!(await verify(a.meta.publicKey, input, d.signature))) return fail(403)
      if (prepare) {
        if (next.generation !== revision + 1) return fail(409)
        a.prepared = { id: next.id, publicKey: next.publicKey, generation: next.generation }
      } else {
        if (
          (a.meta.master.startsWith('k1.') && !next.wrapped.startsWith('k1.')) ||
          a.prepared?.id !== next.id ||
          a.prepared.publicKey !== next.publicKey ||
          (a.prepared.generation ?? 1) !== next.generation
        )
          return fail(409)
        if (!(await verify(next.publicKey, input, d.proof))) return fail(403)
        a.recovery = next
        delete a.prepared
      }
      a.securityRevision = revision + 1
      this.ctx.storage.transactionSync(() => {
        this.put('account', a)
        this.put(key, { session: session.id, digest }, now + 600000)
      })
      return ok()
    }
    return fail(404)
  }
  private async rotate(
    a: AccountState,
    d: Payload,
    native: boolean,
    session?: Session,
    recovery?: { receipt: Receipt; digest: string; name: string; binding: string },
    password?: { pending: ChangeReceipt; digest: string },
  ) {
    const next = snapshot(d.snapshot)
    if (
      next.owner !== a.meta.owner ||
      next.vault !== a.meta.vault ||
      (a.meta.master.startsWith('k1.') && !next.master.startsWith('k1.')) ||
      next.version !== a.meta.version + 1 ||
      next.epoch !== a.meta.epoch + 1
    )
      return fail(409)
    if (
      !validHex(d.salt, 128) ||
      big(d.verifier) <= 1n ||
      big(d.verifier) >= routines.parameters.primeGroup.N
    )
      return fail()
    if (
      !(await verify(
        next.publicKey,
        JSON.stringify(['replacement', d.salt, d.verifier, d.snapshot]),
        d.replacement,
      ))
    )
      return fail(403)
    if (!(await validSnapshot(next, d.operation, !!a.signedSnapshots))) return fail(403)
    const token = random(),
      csrf = random(),
      now = Date.now()
    const issued: Session = {
      id: random(),
      hash: await sha(token),
      revokeHash: await sha(await revokeOnly(token)),
      csrf: await sha(csrf),
      created: now,
      until: now + (native ? 2592000000 : 900000),
      fresh: now,
      kind: native ? 'apple' : 'web',
    }
    if (recovery) {
      const sealed = await sealReply(recovery.receipt.responseKey, recovery.digest, {
        session: issued.id,
        until: issued.until,
        csrf,
        revoke: await revokeOnly(token),
        ...(native ? { token } : {}),
      })
      if (!native)
        recovery.receipt.cookieBox = await sealCookie(recovery.binding, recovery.digest, { token })
      if (recovery.receipt.expires <= Date.now()) return fail(409)
      Object.assign(recovery.receipt, {
        status: 'committed',
        session: issued.id,
        digest: recovery.digest,
        sealed,
        expires: issued.until,
      })
    }
    if (session && password) {
      const sealed = await sealReply(password.pending.responseKey, password.digest, {
        session: session.id,
        until: session.until,
        epoch: next.epoch,
        version: next.version,
        status: 'committed',
      })
      if (password.pending.expires <= Date.now() || session.until <= Date.now()) return fail(409)
      Object.assign(password.pending, {
        sealed,
        digest: password.digest,
        status: 'committed',
        expires: session.until,
      })
    }
    this.ctx.storage.transactionSync(() => {
      a.securityRevision = (a.securityRevision ?? 0) + 1
      a.verifier = d.verifier
      a.salt = d.salt
      delete a.recovery
      delete a.prepared
      this.store(a, next)
      this.put('sessions', session ? [{ ...session, fresh: Date.now() }] : [issued])
      if (session && password) {
        this.drop('tab:' + session.id)
        this.put('password:' + d.operation, password.pending, session.until)
      }
      if (recovery) this.put(recovery.name, recovery.receipt, recovery.receipt.expires)
    })
    return session
      ? ok({ sealed: password!.pending.sealed })
      : this.respondReceipt(recovery!.receipt, issued, recovery!.binding)
  }
}
function decodeHex(h: string) {
  return new Uint8Array(h.match(/../g)!.map((s) => parseInt(s, 16)))
}
function response(r: Result) {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Request-ID': crypto.randomUUID(),
    ...r.headers,
  })
  if (r.cookie) headers.set('Set-Cookie', r.cookie)
  if (r.status === 425) headers.set('Retry-After', '5')
  if (r.status === 429) headers.set('Retry-After', String(900 - (Math.floor(Date.now() / 1000) % 900)))
  if (r.status === 304) return new Response(null, { status: 304, headers })
  return Response.json(r.body, { headers, status: r.status })
}
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url)
    const local = String(env.LOCAL_PREVIEW) === '1' && ['127.0.0.1', 'localhost'].includes(url.hostname)
    if (url.pathname === '/.well-known/apple-app-site-association' && req.method === 'GET') {
      if (!env.APPLE_TEAM_ID || !/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID))
        return new Response(null, { status: 404 })
      return Response.json({
        webcredentials: { apps: [env.APPLE_TEAM_ID + '.foo.phooey.auth'] },
        applinks: {
          details: [
            { appIDs: [env.APPLE_TEAM_ID + '.foo.phooey.auth'], components: [{ '/': '/sign-in/link' }] },
          ],
        },
      })
    }
    if (!serving(env.SERVICE_MODE, local)) return response(fail(503))
    if (!local && (env.LOCAL_PREVIEW !== '0' || url.origin !== 'https://auth2.phooey.foo'))
      return response(fail(403))
    if (!env.ROUTE_KEY || !env.LIMIT_KEY) return response(fail(503))
    const scope = ctx.exports as unknown as Namespaces
    try {
      const identity = networkIdentity(req.headers.get('CF-Connecting-IP'), local)
      const addr = await mac(env.LIMIT_KEY, identity)
      const authentication = authenticationRequest(url.pathname, req.headers.get('X-Operation-Kind'))
      if (!(await scope.NetworkLimit.getByName(addr).allowed(authentication))) return response(fail(429))
    } catch {
      return response(fail(503))
    }
    const origin = req.headers.get('Origin')
    const native =
      req.headers.get('X-Client') === 'apple' && !req.headers.has('Origin') && !req.headers.has('Cookie')
    const site = req.headers.get('Sec-Fetch-Site')
    const browser =
      (!site || site === 'same-origin') &&
      (origin === url.origin || (!origin && req.method === 'GET' && site === 'same-origin')) &&
      !req.headers.has('Authorization') &&
      !req.headers.has('X-Client')
    if (!native && !browser) return response(fail(403))
    const kind = req.headers.get('X-Operation-Kind') ?? ''
    const path = (Object.keys(routes) as Action[]).find((key) => {
      const item = routes[key]
      return item.path === url.pathname && item.method === req.method && item.kind === kind
    })
    if (!path || url.search) return response(fail())
    const contract = routes[path]
    const len = Number(req.headers.get('content-length'))
    if (len > maxBytes) return response(fail(413))
    let d: Payload = {}
    if (req.method === 'GET') {
      if (req.body || len) return response(fail())
    } else {
      if (req.headers.get('Content-Type') !== 'application/json') return response(fail(415))
      if (len < 1) return response(fail(413))
      try {
        d = (await limitedJSON(req)) as Payload
      } catch {
        return response(fail())
      }
    }
    if (!accepts(contract.request, d)) return response(fail())
    for (const [field, name] of Object.entries(contract.headers)) {
      const value = req.headers.get(name)
      if (!validToken(value)) return response(fail(401))
      d[field] = value
    }
    if (contract.secured && !validToken(req.headers.get('X-CSRF'))) return response(fail(401))
    if (
      contract.secured &&
      native &&
      !/^Bearer [a-f0-9]{64}$/.test(req.headers.get('Authorization') ?? '')
    )
      return response(fail(401))
    try {
      let route = d.route
      if (path.startsWith('signup/') || path === 'login/start' || path === 'login/link/request') {
        const email = canonicalEmail(d.email)
        if (!email) return response(fail())
        d.email = email
        if (local && !d.email.endsWith('@example.test')) return response(fail())
        route = await mac(env.ROUTE_KEY, d.email)
      }
      if (!validHex(route, 64) || route.length !== 64) return response(fail())
      const cookieName =
        path.startsWith('recovery/') && id(d.operation)
          ? '__Host-pa-reset-' + d.operation
          : '__Host-pa-' + d.session
      const cookies = (req.headers.get('Cookie') ?? '')
        .split(';')
        .map((x) => x.trim())
        .filter((x) => x.startsWith(cookieName + '='))
      const cookie = native
        ? (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
        : cookies.length === 1
          ? cookies[0].split('=')[1]
          : ''
      const result = await scope.Account.getByName(route).dispatch({
        path,
        data: d,
        condition: req.headers.get(path === 'vault/write' ? 'If-Match' : 'If-None-Match') ?? undefined,
        digest: req.headers.get('X-Vault-Digest') ?? undefined,
        epoch: req.headers.get('X-Vault-Epoch') ?? undefined,
        route,
        cookie,
        csrf: req.headers.get('X-CSRF') ?? '',
        native,
        local,
      })
      if (result.status === 200 && (path === 'signup/verify' || path === 'login/start'))
        result.body = { ...result.body, route }
      if (result.status === 200 && !validateResponse(path, result.body, native))
        return response(fail(503))
      return response(result)
    } catch {
      return response(fail(503))
    }
  },
} satisfies ExportedHandler<Env>
