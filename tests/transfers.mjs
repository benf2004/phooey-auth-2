import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { unpack, pack } from '../src/backup.js'
import { parseLines } from '../src/portable.js'

const b = await chromium.launch({ channel: 'chrome' })
try {
  const web = await b.newPage()
  web.setDefaultTimeout(8000)
  const click = (name) => web.getByRole('button', { name, exact: true }).first().click()
  const files = []
  web.on('download', (file) => files.push(file))
  const collect = async (name) => {
    const file = web.waitForEvent('download')
    await click(name)
    const saved = await file
    const text = await readFile(await saved.path(), 'utf8')
    await saved.delete()
    return text
  }
  const transfer = async () => {
    await web.click('#settings')
    await click('Import and export')
    await web.getByText(/Includes all 8 accounts/).waitFor()
  }
  await web.goto('http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794') + '/#demo')
  await web.waitForSelector('.row')
  await web.click('#settings')
  await click('Edit GitHub maya@work.test')
  await web.fill('dialog [name=domains]', 'login.example.test')
  await click('Save changes')
  await web.click('#stars')
  await web.fill('input[type=search]', 'GitHub')
  assert.equal(await web.locator('.row').count(), 1)
  await transfer()
  await click('Transfer as plain text')
  await click('Cancel')
  await transfer()
  assert.equal(files.length, 0)
  await click('Transfer as plain text')
  const links = await collect('I understand, download keys')
  assert(!links.includes('login.example.test'))
  const plain = parseLines(links)
  assert.equal(plain.length, 8)
  assert(plain.every((e) => !e.favorite && !e.domains.length))
  await transfer()
  await click('Save encrypted backup')
  const password = 'temporary backup only'
  await web.fill('[name=password]', password)
  await web.fill('[name=again]', password + 'x')
  await click('Download backup')
  await web.getByText('Passwords don’t match.').waitFor()
  assert.equal(files.length, 1)
  await web.fill('[name=again]', password)
  const encrypted = await collect('Download backup')
  assert.equal(files.length, 2)
  await assert.rejects(unpack(encrypted, 'wrong backup only'))
  const restored = await unpack(encrypted, password)
  assert.equal(restored.filter((e) => e.favorite).length, 2)
  assert.equal(restored.filter((e) => e.domains.includes('login.example.test')).length, 1)
  const basic = ({ issuer, account, algorithm, digits, period, seed }) => ({
    issuer,
    account,
    algorithm,
    digits,
    period,
    seed,
  })
  assert(
    restored.length === plain.length &&
      restored.every((e, i) => JSON.stringify(basic(e)) === JSON.stringify(basic(plain[i]))),
  )
  assert.equal(await web.locator('.row').count(), 1)
  const open = async () => {
    await web.click('.add')
    await click('Import file, QR image or links')
  }
  const choose = async (name, contents) => {
    await web.locator('dialog input[type=file]').setInputFiles({
      name,
      mimeType: name.endsWith('.json') ? 'application/json' : 'text/plain',
      buffer: Buffer.from(contents),
    })
    await click('Review import')
  }
  const paste = async (text) => {
    await web.fill('dialog [name=links]', text)
    await click('Review import')
  }
  const error = (text) => web.locator('#error').filter({ hasText: text }).waitFor()
  await web.click('#all')
  await web.fill('input[type=search]', '')
  assert.equal(await web.locator('.row').count(), 8)
  const incoming = await pack(
    [
      restored[0],
      {
        ...restored[1],
        issuer: 'Sample Studio',
        account: 'maya@example.test',
        domains: ['login.example.test'],
        favorite: true,
      },
      { ...restored[2], issuer: 'Library', account: 'Personal', domains: [], favorite: false },
    ],
    crypto.randomUUID(),
    password,
  )
  const input = web.locator('dialog [name=password]')
  const verify = async () => {
    await input.fill(password)
    await click('Review accounts')
    await web.getByText('AutoFill · login.example.test').waitFor()
    assert.equal(await web.locator('.import-review li').count(), 2)
    assert.match(await web.innerText('dialog'), /1 already here/)
    assert(!(await web.innerHTML('dialog')).includes(restored[1].seed))
    assert.equal(await web.locator('.row').count(), 8)
    assert(await web.locator('dialog').evaluate((el) => el.scrollWidth === el.clientWidth))
  }
  await open()
  await choose('test.json', incoming)
  await input.fill('wrong backup 123')
  await click('Review accounts')
  await error('Cannot open')
  assert.equal(await input.inputValue(), '')
  assert(!(await web.innerText('dialog')).includes('Sample Studio'))
  await verify()
  if (process.env.PA_CAPTURE) await web.screenshot({ path: process.env.PA_CAPTURE + '/Import-Mist.png' })
  await click('Cancel')
  assert.equal(await web.locator('.row').count(), 8)
  await web.setViewportSize({ width: 320, height: 680 })
  await web.click('#theme')
  await open()
  await paste(incoming)
  await verify()
  if (process.env.PA_CAPTURE)
    await web.screenshot({ path: process.env.PA_CAPTURE + '/Import-Midnight.png' })
  await click('Add 2 accounts')
  await web.getByText('Added 2 accounts', { exact: true }).waitFor()
  assert.equal(await web.locator('.row').count(), 10)
  await open()
  await paste(incoming)
  await input.fill(password)
  await click('Review accounts')
  await web.getByText('All accounts are already in', { exact: false }).waitFor()
  await web.getByText('Added 0 accounts', { exact: true }).waitFor()
  await click('Done')
  await open()
  const extra = 'otpauth://totp/Archive?secret=JBSWY3DPEHPK3PXP'
  await choose('large.json', ' '.repeat(2500000) + '{}')
  await error('2.5 MB')
  await choose('broken.txt', extra + '\r\n\r\n' + extra + '&period=0')
  await error('Line 3 · Use a whole number')
  assert(!(await web.innerText('#error')).includes('JBSWY3DPEHPK3PXP'))
  assert.equal(await web.locator('.row').count(), 10)
  await choose('links.txt', '\ufeff' + extra + '\r' + extra + '\r' + links)
  await web.getByText(/8 already here/).waitFor()
  await click('Add 2 accounts')
  await web.getByText('Added 2 accounts', { exact: true }).waitFor()
  assert.equal(await web.locator('.row').count(), 12)
  assert.equal(await web.locator('.row').filter({ hasText: 'Archive' }).count(), 2)
  await open()
  assert.match(await web.locator('dialog input[type=file]').getAttribute('accept'), /\.otp,/)
  assert(await web.locator('dialog').evaluate((el) => el.scrollWidth === el.clientWidth))
  const template = await collect('Download OTP template')
  assert.equal(template, await readFile('src/otp-template.txt', 'utf8'))
  await choose('export.otp', template.trim() + '\\\r\n' + extra + '&digits=7\\')
  await web.getByText('alex@example.test', { exact: true }).waitFor()
  assert.match(await web.innerText('dialog'), /1 already here/)
  assert(!(await web.innerHTML('dialog')).includes('JBSWY3DPEHPK3PXP'))
  await click('Add 1 account')
  assert.equal(await web.locator('.row').count(), 13)
  console.log(
    'Import review, metadata, paste, file, wrong password, cancellation, UTF-8, oversized file, duplicate counts and narrow viewport passed.',
  )
  console.log(
    'Exported eight accounts with one visible. Both formats round-tripped, cancellation created no file, and only the backup retained favorites and domains.',
  )
} finally {
  await b.close()
}
