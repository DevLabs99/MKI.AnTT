import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import network from '../src/pilot-network.json' with { type: 'json' }
const root = process.env.ROOT || 'http://127.0.0.1:4191/'
const server = process.env.ROOT
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4191, strictPort: true } })
const name = process.env.ROOT ? 'live' : 'local'
mkdirSync('.build/15', { recursive: true })
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
    ...(process.env.TEST_PROXY
      ? { proxy: { server: process.env.TEST_PROXY, bypass: '127.0.0.1,localhost' } }
      : {}),
  })
  const page = await browser.newPage({
    viewport: { width: 1400, height: 1080 },
    ignoreHTTPSErrors: !!process.env.TEST_PROXY,
  })
  page.setDefaultTimeout(60000)
  const errors = [],
    requests = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('error', e.message.slice(0, 160))
  })
  page.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.postDataJSON()?.method)
  })
  page.on('response', (r) => {
    if (r.url().includes('/api/pilot')) console.log(r.status(), r.url().split('?').at(-1).slice(0, 40))
  })
  const fit = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'viewport overflow',
    )
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(root, { waitUntil: 'domcontentloaded' })
  await page.getByRole('heading', { name: 'Mainnet Pilot' }).waitFor()
  await button('Get mainnet quote').waitFor()
  assert.equal(await button('Approve in wallet').count(), 0)
  await fit()
  await page.screenshot({ path: '.build/15/' + name + '-desk.png' })
  await button('Get mainnet quote').click()
  const q = page.getByTestId('pilot-quote')
  await q.waitFor()
  console.log((await q.innerText()).slice(0, 114))
  await button('Exact output').click()
  await button('Get mainnet quote').click()
  await q.waitFor()
  assert((await q.innerText()).includes('0.01 USDC'))
  await fit()
  await page.setViewportSize({ width: 375, height: 812 })
  await fit()
  await page.screenshot({ path: '.build/15/' + name + '-mobile.png', fullPage: true })
  await button('Devnet').click()
  await button('Phantom').click()
  await page.getByText(/Open this page with Phantom/).waitFor()
  await button('Solflare').click()
  await page.getByText(/Open this page with Solflare/).waitFor()
  assert(await button('Simulate & review swap').isDisabled())
  await page.getByLabel('Pool', { exact: true }).selectOption({ index: 1 })
  await button('Get devnet quote').click()
  await q.waitFor()
  assert((await q.innerText()).includes('DAMM v2'))
  await page.locator('.pilot-record').first().waitFor()
  await fit()
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 })
    await page.evaluate(() => document.fonts.ready)
    const amount = page
      .locator('.pilot-metrics > div')
      .filter({ hasText: /SOL in/i })
      .locator('strong')
    assert.match(await amount.innerText(), /^\d+(\.\d+)?$/)
    assert(
      await amount.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1,
      ),
      'SOL volume must fit on one line at ' + width + 'px',
    )
    await fit()
  }
  await page.getByLabel('Pilot signature').fill(network.devnet.swaps[0])
  await button('Check receipt').click()
  await page.getByText(/Settlement verified/).waitFor()
  await fit()
  await button('Mainnet').click()
  await page.getByLabel('Slippage · bps').fill('101')
  assert(await button('Get mainnet quote').isDisabled())
  assert(!requests.includes('sendTransaction'))
  assert.deepEqual(errors, [])
  console.log(
    name,
    'desktop & mobile, quotes, policy gate, wallets unavailable, feed and independent receipt OK',
  )
} finally {
  await browser?.close()
  await server?.close()
}
