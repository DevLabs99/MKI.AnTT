import { chromium } from 'playwright'
import network from '../src/transaction-network.json' with { type: 'json' }
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const url = process.env.ROOT || 'http://127.0.0.1:4181/'
const server = process.env.ROOT
  ? undefined
  : await preview({ preview: { port: 4181, host: '127.0.0.1', strictPort: true } })
let browser
try {
  mkdirSync('.build', { recursive: true })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
    ...(process.env.TEST_PROXY
      ? { proxy: { server: process.env.TEST_PROXY, bypass: '127.0.0.1,localhost' } }
      : {}),
  })
  const page = await browser.newPage({
    viewport: { width: 1366, height: 1050 },
    ignoreHTTPSErrors: !!process.env.TEST_PROXY,
  })
  const errors = [],
    calls = []
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.log(err.message.slice(0, 190))
  })
  page.on('requestfailed', (r) => console.log('failed', r.url().slice(0, 90), r.failure()?.errorText))
  page.on('request', (r) => {
    if (r.method() === 'POST') calls.push(r.postDataJSON().method)
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const status = page.locator('.tx-status')
  const fit = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'horizontal overflow',
    )
  const ready = async () => {
    await page.waitForFunction(() => !document.querySelector('.tx-order fieldset')?.disabled, undefined, {
      timeout: 70000,
    })
    console.log(await status.innerText())
  }
  await page.goto(url + '#genesis/transactions')
  await page.getByRole('heading', { name: 'Verified Transactions' }).waitFor()
  await button('Compare live quotes').waitFor()
  assert(await button('Simulate & review').isDisabled())
  assert(network.program)
  assert.equal(await page.getByLabel('Devnet guard program').inputValue(), network.program)
  await fit()
  await page.getByLabel('Amount · raw units').fill('0')
  assert(await button('Compare live quotes').isDisabled())
  await page.getByLabel('Amount · raw units').fill('1000000')
  await button('Connect Phantom').click()
  await page.getByText(/Open this page with Phantom/).waitFor()
  await button('Reverse pair').click()
  await button('Reverse pair').click()
  await page.locator('.tx-discovery summary').click()
  await page.locator('.tx-list input').first().uncheck()
  assert.equal(await page.locator('.tx-list input:checked').count(), 1)
  await button('Reset pair').click()
  await page.locator('.tx-discovery summary').click()
  if (process.env.MKI_PUBLIC_QUOTES) {
    await button('Compare live quotes').click()
    await ready()
    assert.equal(await page.locator('.tx-option').count(), 2, await page.locator('.tx-route').innerText())
  }
  await page.screenshot({ path: '.build/transactions.png', fullPage: true })
  await page.setViewportSize({ width: 375, height: 812 })
  await button('Exact output').click()
  await page.getByLabel('Amount · raw units').fill('10000')
  assert.equal(await page.locator('.tx-option').count(), 0)
  if (process.env.MKI_PUBLIC_QUOTES) {
    await button('Compare live quotes').click()
    await ready()
    assert.equal(await page.locator('.tx-option').count(), 2, await page.locator('.tx-route').innerText())
    await page.locator('.tx-option').last().click()
    assert.equal(await page.locator('.tx-option').last().getAttribute('aria-pressed'), 'true')
  }
  ;(await page.getByText('Selected pool & snapshot').count()) &&
    (await page.getByText('Selected pool & snapshot').click())
  await fit()
  await page.screenshot({ path: '.build/transactions-mobile.png', fullPage: true })
  await page.getByText('Deploy a guard with test SOL').click()
  await button('Check deployment file').click()
  await page.getByText('Guard binary matches the release hash.').first().waitFor({ timeout: 12000 })
  await page.getByRole('heading', { name: 'Devnet deployment' }).waitFor()
  await fit()
  await page.getByLabel('Devnet signature').fill('bad')
  await button('Inspect signature').click()
  await page.getByText('Enter a Solana transaction signature.').waitFor()
  if (process.env.MKI_PUBLIC_QUOTES) {
    await page.locator('.tx-discovery summary').click()
    await button('Discover pools').click()
    await ready()
    assert((await page.locator('.tx-list input').count()) >= 2)
    await fit()
  } else assert.equal(calls.length, 0)
  if (process.env.MKI_PUBLIC_RECEIPTS) {
    const receiptUrl = new URL(url)
    receiptUrl.hash = 'genesis/transactions?signature=' + network.swaps[0]
    await page.goto(String(receiptUrl))
    const explorer = page.locator('#tx-explorer')
    await explorer.getByRole('heading', { name: /finalized · Settled/ }).waitFor({ timeout: 65000 })
    assert.equal(await page.getByLabel('Devnet signature').inputValue(), network.swaps[0])
    assert((await explorer.innerText()).includes(network.program))
    await fit()
    if (process.env.MKI_RECEIPT_PATH) {
      await page.getByLabel('Import transaction receipt').setInputFiles(process.env.MKI_RECEIPT_PATH)
      await explorer.getByText('Signed message and SDK quote reproduced.').waitFor({ timeout: 65000 })
      await explorer.getByRole('heading', { name: /finalized · Settled/ }).waitFor()
      await fit()
    }
  }
  assert(!calls.includes('sendTransaction'))
  assert.deepEqual(errors, [])
  console.log('Desktop and mobile transaction checks passed.')
} finally {
  await browser?.close()
  await server?.close()
}
