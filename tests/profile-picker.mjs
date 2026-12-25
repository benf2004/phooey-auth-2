import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 865 }, colorScheme: 'light' })
  page.setDefaultTimeout(6000)
  const addresses = ['maya@work.test', 'maya@personal.test', 'design-team-london-studio@example.test']
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  const start = async (path, title) => {
    await page.goto(base + path, { waitUntil: 'domcontentloaded' })
    await page.getByRole('heading', { name: title, exact: true }).waitFor()
    assert.equal(await page.locator('.row').count(), 0)
    assert.equal(await page.locator('#vault').isVisible(), false)
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  await start('/', 'Sign in')
  await page.evaluate((a) => localStorage.setItem('pa.profiles', JSON.stringify(a)), addresses)
  await start('/', 'Switch profile')
  for (const email of addresses) assert(await button(email).isVisible())
  const capture = async (name) => {
    if (!process.env.PA_PICKER_SHOTS) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({
      path: process.env.PA_PICKER_SHOTS + '/Web-Profiles-' + name + '.png',
      fullPage: true,
    })
  }
  await capture('Mist')
  await button('Switch to Midnight').click()
  await page.mouse.move(0, 0)
  await capture('Midnight')
  await page.setViewportSize({ width: 320, height: 680 })
  assert(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('.profile-choice button')].every(
          (b) => b.clientHeight >= 44 && b.scrollWidth <= b.clientWidth,
        ),
    ),
  )
  await button(addresses[2]).click()
  assert.equal(await page.inputValue('[name=email]'), addresses[2])
  assert.equal(await page.inputValue('[name=password]'), '')
  for (const [path, title] of [
    ['/sign-up', 'Create account'],
    ['/sign-in', 'Sign in'],
    ['/recover', 'Recover account'],
    ['/recovery', 'Recover account'],
  ]) {
    await page.evaluate(() => sessionStorage.setItem('pa.resume', 'invalid'))
    await start(path, title)
    assert.equal(await page.evaluate(() => sessionStorage.getItem('pa.resume')), null)
  }
  await start('/profiles', 'Switch profile')
  for (const email of addresses) {
    await page
      .locator('.manage')
      .filter({ hasText: email })
      .getByRole('button', { name: /^Remove .* from this browser$/ })
      .click()
    await button('Remove from browser').click()
    await button(email).waitFor({ state: 'detached' })
  }
  await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor()
  assert.equal(await page.inputValue('[name=email]'), '')
  console.log(
    'Standalone welcome, profile selection, narrow layout, direct links and last removal passed.',
  )
} finally {
  await browser.close()
}
