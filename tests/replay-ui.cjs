const { chromium } = require('playwright')
const { readFileSync, mkdirSync } = require('node:fs')
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { once } = require('node:events')
const { preview } = require('vite')
const url = process.env.ROOT || 'http://127.0.0.1:4173/'
const offline = process.env.OFFLINE === '1'
const dir = '.build/browser'
mkdirSync(dir, { recursive: true })
;(async () => {
  let server, lab, browser, page
  try {
    if (!process.env.ROOT)
      server = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
    if (!offline) {
      process.env.MKI_DATA_DIR = ':memory:'
      const { handle } = await import('../lab/server.mjs')
      lab = createServer(handle).listen(41919, '127.0.0.1')
      await once(lab, 'listening')
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || undefined,
      args: process.env.CHROME_BIN ? ['--no-sandbox', '--disable-gpu'] : [],
    })
    page = await browser.newPage({ viewport: { width: 1340, height: 1024 }, acceptDownloads: true })
    page.setDefaultTimeout(30000)
    const failures = [],
      jobs = []
    page.on('pageerror', (e) => failures.push(e.message))
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/v1/check')) jobs.push(r.url())
    })
    const btn = (name) => page.getByRole('button', { name, exact: true })
    const text = (name) => page.getByText(name, { exact: true }).first()
    const visible = (name) => text(name).waitFor({ state: 'visible' })
    const screen = (name) => page.screenshot({ path: dir + '/replay-' + name + '.png', fullPage: true })
    const fit = async () =>
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'Horizontal overflow',
      )
    const file = async (name) => {
      const [d] = await Promise.all([page.waitForEvent('download'), btn(name).click()])
      return {
        name: d.suggestedFilename(),
        mimeType: 'application/octet-stream',
        buffer: readFileSync(await d.path()),
      }
    }
    await page.goto(url + '#compiler?view=release')
    await visible('Sample passed')
    await visible('12 = 12 ✓')
    assert.equal(jobs.length, 0)
    await fit()
    await screen('sample')
    const lock = await file('Download build lock ↓')
    const so = await file('Download executable ↓')
    const report = JSON.parse((await file('Download report ↓')).buffer)
    assert.equal(report.scope, 'Recorded sample')
    assert.deepEqual(report.lock, JSON.parse(lock.buffer))
    assert(!/accessCode|binary":|"logs":|"source":/.test(JSON.stringify(report)))
    await page.getByText(/Compare local files/).click()
    const baseline = page.getByLabel('Build lock (.json)')
    const binary = page.getByLabel('Program (.so)')
    await baseline.setInputFiles(lock)
    await visible('Build lock matches')
    await binary.setInputFiles(so)
    await visible('Byte-for-byte match')
    const bytes = Buffer.from(so.buffer)
    bytes[12] ^= 1
    await binary.setInputFiles({ ...so, buffer: bytes })
    await visible('First difference at byte 12')
    await visible('Comparison failed')
    await baseline.setInputFiles({ ...lock, buffer: Buffer.from('null') })
    await page.getByText(/Cannot read build lock/).waitFor()
    await btn('Clear program').click()
    await visible('Comparison failed')
    await btn('Clear lock').click()
    await visible('Sample passed')
    console.log('Recorded evidence, exports, file comparison and stale error clearing passed.')
    await btn('Always add 1').click()
    await visible('Sample failed')
    await visible('8 = 2 ✕')
    await visible('1 <= 2 ✓')
    await screen('divergence')
    assert.equal(jobs.length, 0)
    for (const width of [390, 320, 768]) {
      await page.setViewportSize({ width, height: 850 })
      await fit()
      if (width === 390) await screen('mobile')
    }
    await page.setViewportSize({ width: 1280, height: 944 })
    if (!offline) {
      await btn('Run live suite ↗').click()
      await visible('Live suite failed')
      const fail = JSON.parse((await file('Download report ↓')).buffer)
      assert(fail.evidence.lean && fail.evidence.antt && !fail.evidence.trace && !fail.evidence.vm)
      await btn('Original counter').click()
      await visible('Sample passed')
      await btn('Run live suite ↗').click()
      await visible('Live suite passed')
      assert.equal(jobs.length, 2)
      assert(jobs.every((u) => u === 'http://127.0.0.1:41919/v1/check'))
      await page.route('**/v1/check', (r) =>
        r.fulfill({ status: 503, json: { error: 'Unavailable test worker' } }),
      )
      await btn('Run live suite ↗').click()
      await visible('Live check incomplete')
      assert.equal(await text('Sample passed').count(), 0)
      await page.unroute('**/v1/check')
      await page.route('**/v1/check', async (r) => {
        await new Promise((done) => setTimeout(done, 800))
        await r.abort().catch(() => {})
      })
      await btn('Run live suite ↗').click()
      await btn('Cancel live check').click()
      await visible('Live check cancelled.')
      await page.unroute('**/v1/check')
      console.log('Native live success and divergence, worker error and cancellation passed.')
    }
    const jobsBefore = jobs.length
    await page.getByLabel('Release example').selectOption('hello.rt')
    await visible('Rebuild matched')
    assert.equal(await page.locator('.rc-strip').count(), 0)
    for (const name of ['vault', 'amm', 'multisig', 'escrow']) {
      await page.getByLabel('Release example').selectOption('rattler_' + name + '.rt')
      await visible('Sample passed')
      assert.equal(await page.getByLabel('Test suite', { exact: true }).inputValue(), name)
    }
    await btn('Check all 18 examples').click()
    await btn('Cancel batch').click()
    await visible('Batch cancelled.')
    if (!process.env.QUICK) {
      await btn('Check all 18 examples').click()
      await text('18 / 18 matched').waitFor({ timeout: 180000 })
    }
    assert.equal(jobs.length, jobsBefore)
    await btn('Examples').click()
    await page.getByLabel('Rattle example').selectOption('rattler_counter.rt')
    const src = page.getByLabel('Rattle source')
    const original = await src.inputValue()
    await src.fill(original + '\n')
    await page
      .getByRole('button', { name: /^Compile/ })
      .first()
      .click()
    await btn('Check release').click()
    await visible('Rebuild matched')
    await page.getByText(/differs from the bundled example/).waitFor()
    await page.getByText(/Compare local files/).click()
    await baseline.setInputFiles(lock)
    await visible('Comparison failed')
    await page
      .locator('.rc-file .rc-diff')
      .getByText('examples/rattler_counter.rt', { exact: true })
      .waitFor()
    await src.fill(original)
    assert.equal(await page.locator('.rc-verdict').count(), 0)
    await btn('Project files').click()
    await page
      .getByText(/Saved in this browser/)
      .first()
      .waitFor()
    await btn('Build project').click()
    await btn('Check release').click()
    await visible('Rebuild matched')
    const projectLock = JSON.parse((await file('Download build lock ↓')).buffer)
    assert(projectLock.identity.files['examples/src/number.rt'])
    await page.getByLabel('Project source').fill('new draft')
    assert.equal(await page.locator('.rc-verdict').count(), 0)
    await btn('Release checks').click()
    await visible('Sample passed')
    assert.equal(jobs.length, jobsBefore)
    assert.deepEqual(failures, [])
    console.log(
      'Desktop and mobile, five samples, build-only, batch, source drift, workspace and invalidation passed.',
    )
  } catch (e) {
    if (page && !page.isClosed()) {
      console.error(
        (
          await page
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 1150),
      )
      await page.screenshot({ path: dir + '/replay-error.png', fullPage: true }).catch(() => {})
    }
    throw e
  } finally {
    await browser?.close()
    lab?.closeAllConnections()
    lab?.close()
    server?.httpServer.closeAllConnections()
    server?.httpServer.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
