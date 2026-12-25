import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { preview } from 'vite'

const root = process.env.ROOT || 'http://127.0.0.1:4173/'
const offline = process.env.OFFLINE === '1'
const dir = '.build/browser'
mkdirSync(dir, { recursive: true })
let site, service, browser, page
try {
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
  if (!offline) {
    assert.equal(root, 'http://127.0.0.1:4173/', 'Live integration tests are local only')
    process.env.MKI_DATA_DIR = ':memory:'
    const { handle } = await import('../lab/server.mjs')
    service = createServer(handle).listen(41919, '127.0.0.1')
    await once(service, 'listening')
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  page = await browser.newPage({ viewport: { width: 1320, height: 960 }, acceptDownloads: true })
  page.setDefaultTimeout(32000)
  const faults = [],
    jobs = []
  page.on('pageerror', (e) => faults.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/v1/check')) jobs.push(r.url())
  })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const field = (name) => page.getByLabel(name, { exact: true })
  const text = (name) => page.getByText(name, { exact: true }).first()
  const wait = (name) => text(name).waitFor({ state: 'visible' })
  const save = async (name) => {
    const [d] = await Promise.all([page.waitForEvent('download'), btn(name).click()])
    return {
      name: d.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: readFileSync(await d.path()),
    }
  }
  const exportResult = async () => JSON.parse((await save('Download rehearsal ↓')).buffer)
  const shot = (name) => page.screenshot({ path: dir + '/upgrade-' + name + '.png', fullPage: true })
  const compare = () => btn('Compare builds').click()
  const run = () => btn('Run both in lab ↗').click()
  const ready = async () => {
    await wait('Upgrade blocked')
    await wait('14,416')
    await page.locator('.rh-claim').filter({ hasText: '1 + 7 gives 8. The program returned 2.' }).waitFor()
    await wait('8 = 2 ✕')
    await wait('0F')
  }
  await page.goto(root + '#compiler?view=rehearsal')
  await ready()
  const sample = await exportResult()
  assert.equal(sample.mode, 'recorded')
  assert.equal(sample.binary.count, 6)
  assert.equal(sample.candidate.evidence.lean, true)
  assert.equal(sample.candidate.evidence.antt, true)
  assert.equal(sample.candidate.evidence.trace, false)
  await page.evaluate(() => document.fonts.ready)
  await shot('desktop')
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await page.getByText('Build identities and byte offsets').click()
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Overflow on ' + width,
    )
    if (width === 390) await shot('phone')
    await page.getByText('Build identities and byte offsets').click()
  }
  await page.setViewportSize({ width: 1260, height: 900 })
  await field('Extra CU per transaction').fill('190')
  await page.getByText(/over the 190 CU limit/).waitFor()
  await field('Extra CU per transaction').fill('191')
  assert.equal((await exportResult()).issues.length, 1)
  await field('Extra bytes').fill('-1')
  assert.equal(await btn('Download rehearsal ↓').count(), 0)
  assert.ok(await btn('Compare builds').isDisabled())
  await field('Extra bytes').fill('0')
  await field('Changes only').check()
  assert.equal(await page.locator('.rh-table tbody tr[data-diff="same"]').count(), 0)
  await btn('Restore original').click()
  assert.equal(await btn('Download rehearsal ↓').count(), 0)
  await compare()
  await wait('Recorded checks passed')
  assert.equal((await exportResult()).binary.count, 0)
  await field('Rehearsal evidence').selectOption('staging')
  assert.ok(await btn('Run both in lab ↗').isDisabled())
  await field('Private lab code').fill('test-value-never-sent')
  await field('Rehearsal evidence').selectOption('recorded')
  await field('Rehearsal evidence').selectOption('staging')
  assert.equal(await field('Private lab code').inputValue(), '')
  await btn('Release checks').click()
  await wait('Sample passed')
  const lock = await save('Download build lock ↓')
  const so = await save('Download executable ↓')
  await btn('Always add 1').click()
  await wait('Sample failed')
  await btn('Use as candidate').click()
  assert.equal(await field('Candidate build').inputValue(), 'current')
  assert.equal(await btn('Download rehearsal ↓').count(), 0)
  await field('Baseline build').selectOption('files')
  await field('Baseline lock').setInputFiles(lock)
  const bad = Buffer.from(so.buffer)
  bad[0] ^= 1
  await field('Baseline executable').setInputFiles({ ...so, buffer: bad })
  await compare()
  await page.getByText(/executable does not match/).waitFor()
  assert.equal(await btn('Download rehearsal ↓').count(), 0)
  await field('Baseline executable').setInputFiles(so)
  await compare()
  await ready()
  const checked = await exportResult()
  assert.equal(checked.baseline.origin, 'files')
  assert.equal(checked.candidate.origin, 'compiler')
  assert.doesNotMatch(JSON.stringify(checked), /test-value-never-sent|accessCode|"logs":|"so":|"source":/)
  await field('Rehearsal suite').selectOption('vault')
  await compare()
  await wait('Evidence incomplete')
  assert.equal((await exportResult()).candidate.evidence, null)
  assert.equal(jobs.length, 0)
  console.log(
    'Phone and desktop, counter, imports, invalidation, budgets, candidate handoff and missing evidence passed.',
  )
  if (!offline) {
    await field('Rehearsal suite').selectOption('counter')
    await field('Rehearsal evidence').selectOption('local')
    await run()
    await ready()
    const blocked = await exportResult()
    assert.equal(blocked.mode, 'local')
    assert.equal(blocked.status, 'blocked')
    assert.equal(blocked.candidate.evidence.vm, false)
    await field('Candidate build').selectOption('bundle')
    await run()
    await text('Live checks passed').waitFor({ timeout: 100000 })
    assert.equal((await exportResult()).status, 'live_pass')
    assert.deepEqual(jobs, Array(4).fill('http://127.0.0.1:41919/v1/check'))
    await page.route('**/v1/check', (r) =>
      r.fulfill({ status: 503, json: { error: 'Test worker offline' } }),
    )
    await run()
    await wait('Test worker offline')
    assert.equal(await btn('Download rehearsal ↓').count(), 0)
    await page.unroute('**/v1/check')
    await run()
    await btn('Cancel rehearsal').click()
    await wait('Rehearsal cancelled.')
    assert.equal(await btn('Download rehearsal ↓').count(), 0)
    console.log('Live regression, passing restore, failed worker and cancellation passed.')
  }
  assert.deepEqual(faults, [])
} catch (e) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(-1250))
  throw e
} finally {
  await browser?.close()
  service?.close()
  await site?.close()
}
