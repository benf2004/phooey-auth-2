const pw = require('playwright'),
  assert = require('assert/strict')
;(async () => {
  const b = await pw.chromium.launch({ channel: 'chrome', headless: true })
  try {
    const p = await b.newPage({
      permissions: ['clipboard-read', 'clipboard-write'],
      viewport: { width: 1240, height: 820 },
    })
    p.setDefaultTimeout(5500)
    p.on('pageerror', (e) => console.log(e.message.slice(0, 180)))
    p.on('console', (s) => {
      if (s.type() === 'error' && !s.text().includes('load resource'))
        console.log(s.text().slice(0, 160))
    })
    const cd = await p.context().newCDPSession(p)
    await cd.send('Performance.enable')
    await p.addInitScript(() => {
      window.cls = 0
      new PerformanceObserver((list) => {
        for (const r of list.getEntries()) if (!r.hadRecentInput) window.cls += r.value
      }).observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver((l) => (window.lcp = l.getEntries().at(-1).startTime)).observe({
        type: 'largest-contentful-paint',
        buffered: true,
      })
    })
    let logos = 0,
      success = 0
    p.on('response', (r) => {
      if (r.url().includes('cdn.brandfetch.io')) {
        logos++
        if (r.ok()) success++
      }
    })
    await p.goto('http://127.0.0.1:' + (process.env.PA_INTEGRATION ? '8796' : '8794') + '/#demo', {
      waitUntil: 'domcontentloaded',
    })
    await p.waitForSelector('.row')
    await p.waitForTimeout(1800)
    console.log(
      'perf',
      await p.evaluate(() => ({
        cls,
        lcp,
        paint: performance.getEntriesByType('paint').map((a) => a.startTime),
        logos: document.querySelectorAll('.service img').length,
      })),
      logos,
      success,
    )
    console.log(
      'CPU',
      (await cd.send('Performance.getMetrics')).metrics.filter((x) =>
        ['ScriptDuration', 'LayoutDuration'].includes(x.name),
      ),
    )

    const row = p.locator('.row').first()
    for (const target of ['.service', '.name', '.seconds', '.code']) {
      await row.locator(target).click()
      await row.locator('.confirm').waitFor({ state: 'visible' })
      assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^\d{6}$/)
      await row.locator('.confirm').waitFor({ state: 'hidden' })
    }
    await p.click('#theme')
    await p.click('#stars')
    assert.equal(await p.locator('.row').count(), 2)
    await p.click('#all')
    await p.setViewportSize({ width: 390, height: 844 })
    if (await p.locator('body.compact').count()) await p.click('.density')
    assert.equal(await p.getAttribute('.density', 'aria-label'), 'Use compact spacing')

    await p.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(Error()) },
        configurable: true,
      }),
    )
    await row.click()
    await p.waitForSelector('#notice:not(:empty)')
    assert(!(await row.locator('.confirm').isVisible()))
    await p.click('#secure')
    await p.click('#local')
    await p.fill('[name=profile]', 'Test')
    for (const n of ['password', 'again']) await p.fill('[name=' + n + ']', 'only for tests 123')
    await p.click('#access .primary')
    await p.waitForTimeout(1200)
    console.log('gate message', await p.textContent('#failure'))
    await p.click('.add')
    await p.fill('[name=issuer]', 'GitHub')
    await p.fill('[name=seed]', 'JBSWY3DPEHPK3PXP')
    await p.click('dialog .primary')
    await p.waitForSelector('.row')
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.click('#local')
    await p.fill('[name=password]', 'only for tests 123')
    await p.click('#access .primary')
    await p.waitForSelector('.row')
    assert.equal(await p.locator('.name').textContent(), 'GitHub')
    console.log('Browser workflows passed')
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
