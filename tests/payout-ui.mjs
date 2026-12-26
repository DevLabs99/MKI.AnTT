import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'

const base = process.env.ROOT || 'http://127.0.0.1:4197/'
let site, browser
try {
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4197, strictPort: true } })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  const page = await browser.newPage({ viewport: { width: 1350, height: 970 }, acceptDownloads: true })
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  page.setDefaultTimeout(12000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const input = (name) => page.getByLabel(name, { exact: true })
  const visible = (name) => page.getByText(name, { exact: true }).first().waitFor()
  const noOverflow = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'horizontal overflow',
    )
  async function save(name) {
    const saved = page.waitForEvent('download')
    await button(name).click()
    return JSON.parse(readFileSync(await (await saved).path()))
  }
  mkdirSync('.build/browser', { recursive: true })
  await page.goto(base + '#compiler?view=fees')
  await visible('Split matches')
  await page.evaluate(() => document.fonts.ready)
  await noOverflow()
  assert.equal(await input('Creator paid').inputValue(), '50')
  assert.equal(await input('Treasury paid').inputValue(), '51')
  await page.screenshot({ path: '.build/browser/payout.png', fullPage: true })
  await button('Round up').click()
  await visible('Split blocked')
  const up = await save('Export check JSON')
  assert.equal(up.pass, false)
  assert.deepEqual(up.checks, {
    conservation: true,
    floor: false,
    remainder: false,
    creator: true,
    treasury: true,
  })
  await button('Swap recipients').click()
  const swap = await save('Export check JSON')
  assert.equal(swap.checks.creator, false)
  assert.equal(swap.checks.treasury, false)
  await button('Drop 1').click()
  await visible('-1 lamport vs total')
  await button('Use expected').click()
  await input('Total lamports').fill('18446744073709551615')
  await input('Creator bps').fill('10000')
  assert.equal(await input('Creator paid').inputValue(), '18446744073709551615')
  assert.ok(await button('Round up').isDisabled())
  await input('Creator paid').fill('15')
  await input('Total lamports').fill('16')
  assert.equal(await input('Creator paid').inputValue(), '15')
  await visible('Split blocked')
  await input('Creator destination').fill('bad')
  assert.ok(await button('Export check JSON').isDisabled())
  assert.equal(await page.locator('.fee-verdict').count(), 0)
  await button('Reset example').click()
  await visible('Split matches')
  await input('Expected creator').fill(await input('Expected treasury').inputValue())
  await visible('Choose two distinct recipients.')
  await button('Reset example').click()
  await page.getByRole('button', { name: /Redirect creator/ }).click()
  await visible('Wrong recipient')
  await page.getByRole('button', { name: /Wrong authority/ }).click()
  assert.equal(await page.locator('.fee-trace td').first().textContent(), 'Wrong authority')
  await page.locator('summary').filter({ hasText: 'Inspect build' }).click()
  const replay = await save('Save replay JSON')
  assert.deepEqual(replay, JSON.parse(readFileSync('src/payout-record.json')).replay)
  for (const mode of ['Lean', 'AnTT']) {
    const box = page
      .locator('details')
      .filter({ hasText: mode + ' ' })
      .filter({ hasText: 'Model accepted' })
      .first()
    await box.locator('summary').click()
    assert.equal(
      await box.locator('pre').first().textContent(),
      readFileSync('proofs/Payout.' + mode.toLowerCase(), 'utf8'),
    )
  }
  await page.setViewportSize({ width: 375, height: 812 })
  await noOverflow()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: '.build/browser/payout-mobile.png', fullPage: true })
  await page.goto(base + '#compare')
  await input('Total fee').fill('123')
  await input('Creator bps').fill('3333')
  await page.getByText('Rehearse this payout ↗').click()
  await visible('Split matches')
  assert.equal(await input('Creator paid').inputValue(), '40')
  await noOverflow()
  await button('Upgrade rehearsal').click()
  await visible('What changed between builds?')
  await page.getByText('Replay a fee split from saved state ↗').click()
  await visible('Split matches')
  assert.equal(await input('Total lamports').inputValue(), '101')
  assert.deepEqual(errors, [])
  assert.deepEqual(
    posts.filter((url) => url.includes('/v1/check')),
    [],
  )
  console.log(
    'Desktop and mobile checks passed for payouts, exports, recorded traces, proof sources and navigation.',
  )
} finally {
  await browser?.close()
  site?.httpServer.close()
}
