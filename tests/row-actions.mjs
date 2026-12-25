import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const origin = 'http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [1280, 390, 320]) {
    const touch = width < 800
    const page = await browser.newPage({
      viewport: { width, height: touch ? 760 : 802 },
      hasTouch: touch,
      isMobile: touch,
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(4500)
    await page.addInitScript(() => {
      window.copied = []
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (value) => window.copied.push(value) },
      })
    })
    await page.goto(origin + '/#demo', { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.row[aria-description]')
    const rows = page.locator('.entry-row'),
      row = rows.nth(3),
      main = row.locator('.row'),
      more = row.locator('.row-actions')
    const action = (name) => page.getByRole('menuitem', { name, exact: true })
    const menu = page.getByRole('menu')
    assert.equal(await rows.count(), 8)
    assert.match(await main.getAttribute('aria-label'), /GitHub.*studio/)
    assert.match(await main.getAttribute('aria-description'), /seconds? remaining/)
    if (touch) {
      assert(await more.isVisible())
      await more.tap()
    } else {
      assert(await more.isVisible())
      await main.focus()
      assert(await more.isVisible())
      await page.keyboard.press('Tab')
      assert(await more.evaluate((el) => el.matches(':focus')))
      await page.keyboard.press('Enter')
      await page.keyboard.press('ArrowDown')
      assert(await action('Edit').evaluate((el) => el.matches(':focus')))
      await page.keyboard.press('End')
      assert(await action('Remove').evaluate((el) => el.matches(':focus')))
      await page.keyboard.press('Escape')
      assert(await more.evaluate((el) => el.matches(':focus')))
      await main.focus()
      await page.keyboard.press('Shift+F10')
    }
    await menu.waitFor()
    assert.equal(await menu.locator('button').count(), 3)
    assert(
      await menu.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0
      }),
    )
    if (process.env.PA_ROW_SHOTS) {
      await page.waitForTimeout(450)
      await page.screenshot({ path: process.env.PA_ROW_SHOTS + '/menu-' + width + '.png' })
    }
    await action('Favorite').click()
    await row.locator('.row[aria-label*="favorite"]').waitFor()
    if (!touch) await main.hover()
    await more.click()
    await action('Edit').click()
    assert.equal(await page.locator('input[name=account]').inputValue(), 'studio@work.test')
    await page.click('#close')
    if (!touch) assert(await main.evaluate((el) => el.matches(':focus')))
    await more.click()
    await action('Remove').click()
    assert((await page.locator('dialog').innerText()).includes('studio@work.test'))
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    assert.equal(await rows.count(), 8)
    assert.equal(await page.evaluate(() => window.copied.length), 0)
    for (const size of ['Spacious', 'Compact']) {
      if ((await page.locator('body.compact').isVisible()) !== (size === 'Compact'))
        await page.click('.density')
      const before = await main.boundingBox()
      await main.locator('.seconds').click()
      await main.locator('.confirm').waitFor()
      assert.equal(await page.textContent('#speak'), 'Copied code for GitHub, studio@work.test')
      assert.equal((await main.boundingBox()).height, before.height)
      assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
      if (width === 320)
        assert.equal(
          await main.locator('.confirm').evaluate((el) => getComputedStyle(el).animationName),
          'none',
        )
      await main.locator('.confirm').waitFor({ state: 'hidden' })
      assert.equal(await page.textContent('#speak'), '')
    }
    assert.equal(await page.evaluate(() => window.copied.length), 2)
    await page.setViewportSize({ width, height: 410 })
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.row')].some((b) => !b.getAttribute('aria-description')),
    )
    await rows.last().scrollIntoViewIfNeeded()
    await rows.last().locator('.row[aria-description]').waitFor()
    await page.waitForFunction(() => !document.querySelector('.row').getAttribute('aria-description'))
    await rows.last().locator('.row').focus()
    await rows.last().locator('.row-actions').click()
    await action('Remove').click()
    await page.getByRole('button', { name: 'Remove account', exact: true }).click()
    await page.waitForFunction(() => document.querySelectorAll('.row').length === 7)
    // Exercise the maximum label widths and an eight-digit code in the first
    // second of a 120-second interval, including the copy confirmation.
    await page.clock.setFixedTime(new Date('2026-10-12T14:00:00Z'))
    await page.click('.add')
    await page.fill('input[name=issuer]', 'A'.repeat(100))
    await page.fill('input[name=account]', 'W'.repeat(200))
    await page.fill('input[name=seed]', 'JBSWY3DPEHPK3PXP')
    await page.click('.advanced summary')
    await page.selectOption('[name=digits]', '8')
    await page.fill('input[name=period]', '120')
    await page.click('dialog .primary')
    const long = page.locator('.row').filter({ hasText: 'W'.repeat(200) })
    await long.scrollIntoViewIfNeeded()
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.seconds')].some((e) => e.textContent === '120s'),
    )
    assert.match(await long.locator('.code').textContent(), /^\d{4} \d{4}$/)
    for (const mode of ['Spacious', 'Compact']) {
      if ((await page.locator('body.compact').isVisible()) !== (mode === 'Compact'))
        await page.click('.density')
      await long.scrollIntoViewIfNeeded()
      if (process.env.PA_ROW_SHOTS) {
        await page.screenshot({
          path: process.env.PA_ROW_SHOTS + '/long-' + width + '-' + mode + '.png',
        })
      }
      assert(
        await long.evaluate((b) => {
          const code = b.querySelector('.code').getBoundingClientRect()
          const time = b.querySelector('.seconds').getBoundingClientRect()
          const copy = b.getBoundingClientRect()
          return (
            code.right <= time.left &&
            time.right <= copy.right + 1 &&
            document.documentElement.scrollWidth === innerWidth
          )
        }),
      )
    }
    // A late clipboard rejection must not appear over the profile chooser.
    await page.evaluate(() => {
      navigator.clipboard.writeText = () =>
        new Promise((_, reject) => {
          window.refuseCopy = reject
        })
    })
    await long.click()
    await page.waitForFunction(() => !!window.refuseCopy)
    await page.locator('.row').first().focus()
    await page.locator('.row-actions').first().click()
    await page.locator(touch ? '#secure' : '#lock').click()
    assert.equal(await rows.count(), 0)
    await page.evaluate(() => window.refuseCopy(Error('test refusal')))
    assert.equal(await page.textContent('#speak'), '')
    assert.equal(await page.textContent('#notice'), '')
    assert.equal(await menu.count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      'Menu, favorite, correct GitHub login, cancellation, removal, copy, visible clocks and lock passed at',
      width,
    )
  }
} finally {
  await browser.close()
}
