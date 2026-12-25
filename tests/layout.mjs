import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
const b = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [1280, 390, 320]) {
    const p = await b.newPage({ viewport: { width, height: width === 1280 ? 880 : 844 } })
    await p.goto('http://127.0.0.1:8795/')
    await p.waitForSelector('.hero', { timeout: 5000 })
    assert.equal(await p.evaluate(() => document.body.scrollWidth), width)
    if (width !== 320) await p.screenshot({ path: '../Public-' + width + '.png' })
    for (const summary of await p.locator('#downloads summary').all()) await summary.click()
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width)
    if (width === 1280) {
      const checks = await p.request.get('http://127.0.0.1:8795/downloads/checksums.txt')
      assert(checks.ok())
      const expected = await readFile('site/public/downloads/checksums.txt', 'utf8')
      assert.equal(await checks.text(), expected)
      for (const item of expected.trim().split('\n')) {
        const [hash, name] = item.split('  ')
        const response = await p.request.get('http://127.0.0.1:8795/downloads/' + name)
        assert(response.ok())
        assert.equal(
          createHash('sha256')
            .update(await response.body())
            .digest('hex'),
          hash,
        )
      }
      console.log('All three published preview archives matched their checksums.')
    }
    await p.click('.secondary')
    await p.waitForSelector('#access input[name=email]', { timeout: 5000 })
    assert.equal(await p.textContent('#headline'), 'Sign in')
    await p.goto('http://127.0.0.1:8795/')
    await p.click('#theme')
    await p.click('.primary')
    await p.waitForSelector('#access input[name=email]', { timeout: 5000 })
    assert.equal(await p.textContent('#headline'), 'Create account')
    await p.click('#demo')
    await p.waitForSelector('.row')
    await p.waitForTimeout(900)
    if (width === 1280) await p.screenshot({ path: '../Phooey-Auth-Web-Running.png' })
    for (const spacing of ['Spacious', 'Compact']) {
      const compact = await p.locator('body.compact').isVisible()
      if (compact !== (spacing === 'Compact')) await p.click('.density')
      assert.equal(await p.evaluate(() => document.body.scrollWidth), width)
    }
    console.log('Layout and navigation passed', width)
    await p.close()
  }
} finally {
  await b.close()
}
