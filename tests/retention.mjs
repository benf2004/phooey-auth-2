// Test-only subclasses schedule real short alarms on isolated SQLite objects.
// These modules are never shipped with the Worker.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
const base = 'server/.cloudflare/output/v1/workers/default/'
const config = JSON.parse(await readFile(base + 'worker.config.json', 'utf8'))
const release = await readFile(base + 'bundle/index.js', 'utf8')
const fixture = `
import {Account, NetworkLimit, Delivery} from './release.js'
export class Owner extends Account{
  async fixture(){
    const now=Date.now()
    const {sql}=this.ctx.storage
    sql.exec("INSERT INTO kv VALUES('sessions',?,NULL)",JSON.stringify([{id:'keep',until:now+60000},{id:'old',until:now+100}]))
    sql.exec("INSERT INTO kv VALUES('gone','true',?),('live','true',?),('account','true',NULL)",now+100,now+60000)
    sql.exec("INSERT INTO limits VALUES('past',0,10)")
    await this.scheduleCleanup()
  }
  async clean(){
    const {sql}=this.ctx.storage
    const sessions=JSON.parse(sql.exec("SELECT value FROM kv WHERE name='sessions'").one().value)
    return sessions.length===1 && sessions[0].id==='keep' &&
      sql.exec("SELECT name FROM kv ORDER BY name").toArray().map(r=>r.name).join(',')==='account,live,sessions' &&
      sql.exec('SELECT COUNT(*) n FROM limits').one().n===0 &&
      (await this.ctx.storage.getAlarm())>Date.now()
  }
}
export class Budget extends NetworkLimit{
  async fixture(){
    this.ctx.storage.sql.exec("INSERT INTO limits VALUES('service',0,900)")
    if(!await this.allowed(true)) throw Error('Window did not roll over')
    this.ctx.storage.sql.exec("UPDATE limits SET window=0")
    await this.ctx.storage.setAlarm(Date.now()+100)
  }
  async clean(){return this.ctx.storage.sql.exec('SELECT COUNT(*) n FROM limits').one().n===0}
}
export class Mail extends Delivery{
  async fixture(){
    await this.bind({route:'a',generation:'b',slot:'pin',expires:Date.now()+100})
    if(!this.ctx.storage.sql.exec("SELECT COUNT(*) n FROM delivery").one().n) throw Error()
  }
  async clean(){return this.ctx.storage.sql.exec('SELECT COUNT(*) n FROM delivery').one().n===0}
}
export default {async fetch(req,env,ctx){
  const action=req.method==='POST'?'fixture':'clean'
  const checks=await Promise.all(['Owner','Budget','Mail'].map(k=>ctx.exports[k].getByName('temporary')[action]()))
  return Response.json(checks)
}}
`
const runtime = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: 'retention-fixture',
        compatibilityDate: config.compatibilityDate,
        compatibilityFlags: config.compatibilityFlags,
        modules: [
          { type: 'ESModule', path: 'fixture.js', contents: fixture },
          { type: 'ESModule', path: 'release.js', contents: release },
        ],
        durableObjects: Object.fromEntries(
          ['Owner', 'Budget', 'Mail'].map((className) => [className, { className, useSQLite: true }]),
        ),
      },
    ],
  }),
)
try {
  const path = 'http://127.0.0.1/'
  const start = await runtime.dispatchFetch(path, { method: 'POST' })
  assert.equal(start.status, 200)
  await start.arrayBuffer()
  let checks
  for (let n = 0; n < 60; n++) {
    await wait(100)
    checks = await (await runtime.dispatchFetch(path)).json()
    if (checks.every((v) => v === true)) break
  }
  assert.deepEqual(checks, [true, true, true])
  console.log(
    'Alarm cleanup removed only expired account, session, network and delivery state. The next cleanup remained scheduled.',
  )
} finally {
  await runtime.dispose()
}
