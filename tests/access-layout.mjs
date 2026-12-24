import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const b = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [390, 320, 1440]) {
    const p = await b.newPage({
      viewport: { width, height: width > 500 ? 900 : 844 },
      colorScheme: width === 320 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(7500)
    const capture = async (name) => {
      if (process.env.PA_CAPTURE)
        await p.screenshot({ path: process.env.PA_CAPTURE + '/app-' + width + '-' + name + '.png' })
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
        name + ' overflows',
      )
    }
    await p.goto('http://127.0.0.1:8794/sign-in')
    await p.waitForSelector('[name=email]')
    await capture('login')
    const address = 'i'.repeat(64) + '@' + ('m'.repeat(60) + '.').repeat(3) + 'test'
    await p.fill('[name=email]', address)
    await p.getByRole('button', { name: 'Use recovery code' }).click()
    await p.waitForSelector('[name=code]')
    await capture('recovery')
    await p.getByRole('button', { name: 'Return to sign in' }).click()
    assert.equal(await p.inputValue('[name=email]'), address)
    await p.click('#demo')
    await p.waitForSelector('.row')
    await p.waitForTimeout(700)
    assert.equal(await p.evaluate(() => window.scrollY), 0, 'Open vault at first row')
    await capture('sample')
    await p.click('.add')
    await capture('editor')
    await p.click('details summary')
    await p.selectOption('[name=digits]', '8')
    await p.selectOption('[name=algorithm]', 'SHA512')
    await p.fill('[name=period]', '60')
    await p.click('details summary')
    assert.match(await p.textContent('details summary'), /8 digits · 60s · SHA512/)
    await capture('settings')
    await p.click('#close')
    await p.click(width < 800 ? '#manage' : '#settings')
    await capture('manage')
    await p.click('#close')
    await p.fill('.search input', 'not in vault')
    await capture('empty')
    await p.close()
    console.log('Access and dialogs passed at', width)
  }
} finally {
  await b.close()
}
