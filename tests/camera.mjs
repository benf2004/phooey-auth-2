// Run via tests/qr.sh. The app receives a real MediaStream from a local canvas.
// No physical camera or permission prompt is needed.
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width < 600 })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    let leaked = false
    page.on('request', (r) => {
      if ((r.url() + (r.postData() || '')).includes('JBSWY3DPEHPK3PXP')) leaked = true
    })
    await page.route('https://**', (route) => route.abort())
    await page.addInitScript(() => {
      window.tracks = []
      window.requests = []
      window.mode = 'ok'
      const frame = document.createElement('canvas')
      frame.width = 960
      frame.height = 640
      const ctx = frame.getContext('2d')
      let image
      function paint() {
        ctx.fillStyle = '#273c53'
        ctx.fillRect(0, 0, 960, 640)
        if (image) {
          ctx.fillStyle = 'white'
          ctx.fillRect(0, 0, 960, 640)
          ctx.drawImage(image, image.center ? 240 : 0, image.center ? -82 : 0)
        }
        requestAnimationFrame(paint)
      }
      requestAnimationFrame(paint)
      window.draw = async (url, center) => {
        image = null
        if (!url) return
        const next = new Image()
        next.src = url
        await next.decode()
        next.center = center
        image = next
      }
      navigator.mediaDevices.getUserMedia = async (opts) => {
        window.requests.push(opts)
        if (window.mode === 'deny') throw new DOMException('Denied', 'NotAllowedError')
        if (window.mode === 'missing') throw new DOMException('Missing', 'NotFoundError')
        if (window.mode === 'delay')
          await new Promise((done) => {
            window.release = done
          })
        await window.draw()
        const stream = frame.captureStream(24)
        window.tracks.push(...stream.getTracks())
        return stream
      }
    })
    await page.goto('http://127.0.0.1:8794/#demo')
    await page.waitForSelector('.row')
    const capture = async (name) => {
      if (process.env.PA_CAPTURE)
        await page.screenshot({
          path: resolve(process.env.PA_CAPTURE, 'web-' + width + '-' + name + '.png'),
        })
    }
    const scan = async () => {
      await page.getByRole('button', { name: 'Scan QR code' }).click()
    }
    const stopped = () =>
      page.waitForFunction(() => window.tracks.every((t) => t.readyState === 'ended'))
    const stream = async () => {
      await scan()
      await page.locator('.camera [role=status]').filter({ hasText: 'Center one' }).waitFor()
    }
    const frame = async (name) =>
      page.evaluate(
        ([url, center]) => window.draw(url, center),
        [
          'data:image/png;base64,' +
            (await readFile(resolve(process.env.PA_QR_IMAGES, name + '.png'))).toString('base64'),
          name === 'setup',
        ],
      )
    await page.click('.density')
    const action = await page.getAttribute('.density', 'aria-label')
    await page.reload()
    await page.waitForSelector('.row')
    assert.equal(await page.getAttribute('.density', 'aria-label'), action)
    await page.mouse.move(1, 1)
    await capture('spacing')
    await page.click('.add')
    assert.equal(await page.evaluate(() => window.requests.length), 0)
    await page.fill('input[name=issuer]', 'Kept draft')
    await page.evaluate(() =>
      Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true }),
    )
    await scan()
    await page.locator('#error').filter({ hasText: 'HTTPS' }).waitFor()
    await page.evaluate(() => {
      Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
    })
    assert.equal(await page.evaluate(() => window.requests.length), 0)
    for (const [mode, message] of [
      ['deny', 'access blocked'],
      ['missing', 'unavailable'],
    ]) {
      await page.evaluate((value) => (window.mode = value), mode)
      await scan()
      await page.locator('#error').filter({ hasText: message }).waitFor()
    }
    await page.evaluate(() => (window.mode = 'delay'))
    await scan()
    await page.getByRole('button', { name: 'Cancel scan' }).click()
    await page.evaluate(() => window.release())
    await page.waitForFunction(() => window.tracks.length === 1)
    await stopped()
    assert.equal(await page.inputValue('input[name=issuer]'), 'Kept draft')
    await page.evaluate(() => (window.mode = 'ok'))
    await stream()
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
      delete document.hidden
    })
    await stopped()
    await stream()
    await page.click('#close')
    await stopped()
    await page.click('.add')
    await stream()
    await page.keyboard.press('Escape')
    await stopped()
    await page.click('.add')
    await stream()
    await frame('unrelated')

    await page.getByText(/one TOTP setup link/).waitFor()
    await capture('invalid')
    await page.getByRole('button', { name: 'Cancel scan' }).click()
    await stopped()
    await stream()
    await frame('two')
    await page.getByText(/only one QR code/).waitFor()
    assert.equal(await page.locator('dialog h2').textContent(), 'Add account')
    await capture('multiple')
    await page.getByRole('button', { name: 'Cancel scan' }).click()
    await stopped()
    await stream()
    // Capture a synthetic frame before the live decoder advances to review.
    await frame('setup')
    await page.waitForTimeout(115)
    await capture('camera')
    await page.getByRole('heading', { name: 'Review account' }).waitFor()
    await stopped()
    assert.equal(await page.inputValue('input[name=issuer]'), 'Studio')
    assert.equal(await page.locator('.row').count(), 8)
    assert.equal(await page.locator('input[name=seed]').count(), 0)
    await page.getByText('SHA256 · 7 digits · 45s').waitFor()
    await capture('review')
    await page.click('dialog .primary')
    await page.waitForFunction(() => document.querySelectorAll('.row').length === 9)
    await page.click('.add')
    await stream()
    await page.evaluate(() => document.querySelector('video').remove())
    await stopped()
    assert(
      await page.evaluate(() =>
        window.requests.every((r) => r.audio === false && r.video.facingMode.ideal === 'environment'),
      ),
    )
    assert.deepEqual(errors, [])
    assert(!leaked)
    await page.click('#close')
    await page.click('.add')
    await stream()
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')))
    await stopped()
    await page.close()
    console.log(
      'Camera review, permission failures, stale permission, draft, invalid/multiple scans, teardown and spacing persistence passed at',
      width,
    )
  }
} finally {
  await browser.close()
}
