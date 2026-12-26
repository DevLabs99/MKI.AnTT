import { chromium } from 'playwright'
import { preview } from 'vite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const origin = process.env.ROOT || 'http://127.0.0.1:4173/'
let browser, site, child
try {
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  const page = await browser.newPage({ viewport: { width: 1320, height: 940 }, acceptDownloads: true })
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  page.setDefaultTimeout(45000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const visible = (t) => page.getByText(t, { exact: true }).first().waitFor()
  const label = (t) => page.getByLabel(t, { exact: true })
  const save = async (name) => {
    const download = page.waitForEvent('download')
    await button(name).click()
    return JSON.parse(readFileSync(await (await download).path()))
  }
  const fit = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Horizontal overflow',
    )
  await page.goto(origin + '#compiler?view=verified')
  await button('Check release').click()
  await visible('Recorded checks passed')
  await fit()
  mkdirSync('.build/browser', { recursive: true })
  await page.screenshot({ path: '.build/browser/verified.png', fullPage: true })
  const report = await save('Export report')
  assert.deepEqual(report.issues, [])
  assert.equal(report.evidence.candidate.carry.values.current, '12')
  await button('Try faulty counter').click()
  assert.equal(await button('Export report').count(), 0)
  await button('Check release').click()
  await visible('Release blocked')
  const bad = await save('Export report')
  assert.equal(bad.evidence.candidate.carry.values.current, '6')
  assert.equal(bad.evidence.candidate.receipts[0].vm.values.current, '2')
  const load = async (r) =>
    label('Import report').setInputFiles({
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(r)),
    })
  await load(report)
  await visible('Rebuilt · untrusted evidence')
  await load({ ...report, checksum: 'bad' })
  await visible('Unknown report or checksum mismatch.')
  assert.equal(await button('Export report').count(), 0)
  await page.setViewportSize({ width: 375, height: 815 })
  await page.getByText('02 / Compute and size limits').click()
  await label('CU ceiling per transaction').fill('100')
  await button('Check release').click()
  await visible('Release blocked')
  await fit()
  await page.screenshot({ path: '.build/browser/verified-mobile.png', fullPage: true })
  await button('Reset example').click()
  await page.getByText('01 / Program sources and invariant').click()
  await label('Invariant').fill('prior + delta = current\n=> delta <= current')
  assert.equal((await save('Export plan')).claim, 'prior + delta = current\n=> delta <= current')
  await button('Check release').click()
  await page.getByText(/Custom inputs need fresh evidence/).waitFor()
  await fit()
  assert.deepEqual(
    posts.filter((url) => url.includes('/verify') || url.includes('/v1/')),
    [],
  )
  if (process.env.VERIFIED_LOCAL && !process.env.ROOT) {
    child = spawn(process.execPath, ['scripts/verified-local.mjs'])
    const code = String((await once(child.stdout, 'data'))[0])
      .trim()
      .split(' ')
      .at(-1)
    const url = 'http://127.0.0.1:41920/verify'
    assert.equal(
      (await fetch(url, { method: 'POST', headers: { origin: 'https://example.com' } })).status,
      403,
    )
    await label('Evidence').selectOption('local')
    await label('Pairing code').fill('wrong')
    await button('Run locally').click()
    await visible('Pairing code rejected.')
    await label('Pairing code').fill(code)
    await button('Run locally').click()
    await visible('Local checks passed')
    const r = await save('Export report')
    assert.equal(r.evidence.candidate.receipts.length, 2)
    assert.ok(!JSON.stringify(r).includes(code))
  }
  assert.deepEqual(errors, [])
  console.log(
    'Desktop, mobile, pass, mismatch, budgets, export, import, invalidation and custom plan passed',
    child ? 'with fresh local proofs' : '',
  )
} finally {
  child?.kill()
  await browser?.close()
  site?.httpServer.close()
}
