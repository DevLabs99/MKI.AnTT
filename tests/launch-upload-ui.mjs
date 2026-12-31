// Browser regression with a non-signing adapter. Only public guard reads may reach RPC.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { Keypair } from '@solana/web3.js'
import { networks } from '../src/launch/networks.ts'
const site = 'https://mki-antt.network/'
const local = process.env.MKI_LIVE !== '1'
const server = local
  ? await preview({ preview: { host: '127.0.0.1', port: 4155, strictPort: true } })
  : null
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1360, height: 960 }, serviceWorkers: 'block' })
const errors = [],
  blocked = []
page.setDefaultTimeout(40000)
page.on('pageerror', (e) => errors.push(e.message))
const actor = String(Keypair.generate().publicKey)
const mocks = {
  getAccountInfo: { value: null },
  getBalance: { value: 1_000_000_000 },
  getMinimumBalanceForRentExemption: 60_000_000,
  getBlockHeight: 1,
  getLatestBlockhash: {
    value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 200 },
  },
}
await page.route('**/*', async (route) => {
  const req = route.request(),
    url = req.url()
  if (req.method() === 'POST') {
    const body = req.postDataJSON()
    // The production host also emits page analytics. Block them separately from RPC.
    if (url === site + '__l5e/trackevents' && body?.envelope_schema_version && !body.method)
      return route.abort()
    if (Object.hasOwn(mocks, body.method))
      return route.fulfill({ json: { id: body.id, jsonrpc: '2.0', result: mocks[body.method] } })
    if (
      !['getGenesisHash', 'getMultipleAccounts'].includes(body.method) ||
      ![networks.mainnet.url, networks.mainnet.backup].includes(new URL(url).origin)
    ) {
      blocked.push(body.method)
      return route.abort()
    }
    if (process.env.MKI_RELAY === '1') {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return route.fulfill({ contentType: 'application/json', status: r.status, body: await r.text() })
    }
  }
  if (local && url.startsWith(site)) {
    const response = await route.fetch({ url: 'http://127.0.0.1:4155/' + url.slice(site.length) })
    return route.fulfill({ response })
  }
  return route.continue()
})
await page.addInitScript((actor) => {
  window.calls = { batch: [], single: 0 }
  const adapter = {
    publicKey: { toString: () => actor },
    connect: async () => {},
    disconnect: async () => {},
    signTransaction: async () => {
      window.calls.single++
      throw Error('Unexpected individual approval')
    },
  }
  window.phantom = { solana: adapter }
  window.solflare = {
    ...adapter,
    signAllTransactions: async (txs) => {
      window.calls.batch.push(txs.length)
      throw Error('Cancelled by batch test wallet')
    },
  }
}, actor)
const button = (name) => page.getByRole('button', { name, exact: true })
const summary = page.getByRole('region', { name: 'Upload summary' })
mkdirSync('.build', { recursive: true })
try {
  await page.goto(site + '#launch/mainnet', { waitUntil: 'domcontentloaded' })
  await page.getByText('Guard verified', { exact: true }).waitFor()
  await page.locator('input[type=file]').setInputFiles('public/frames/guards.webp')
  await page.waitForFunction(() => document.querySelector('.ml-drop img')?.naturalWidth > 0)
  await button('Solflare').click()
  await button('Review upload').click()
  await summary.waitFor()
  const review = await summary.innerText()
  const count = Number(review.match(/(\d+) transactions/)[1])
  assert(count > 1 && count <= 12)
  for (const label of [
    '1 wallet request',
    'Record deposit',
    'Base fees',
    'Priority fees',
    'Maximum total',
    'Token creation is separate',
  ])
    assert(review.includes(label))
  assert.deepEqual(await page.evaluate(() => window.calls), { batch: [], single: 0 })
  for (const width of [1360, 390, 320]) {
    await page.setViewportSize({ width, height: 960 })
    assert(
      (await page.evaluate(() => document.documentElement.scrollWidth)) <= width + 1,
      'Overflow at ' + width,
    )
    assert(
      await summary.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      'Review overflow at ' + width,
    )
    if (width === 390) await page.locator('.ml-publish').screenshot({ path: '.build/upload-mobile.png' })
  }
  await button('Approve upload in wallet').click()
  await page.getByText('Cancelled by batch test wallet', { exact: true }).waitFor()
  await button('Disconnect wallet').click()
  await button('Phantom').click()
  await button('Review upload').click()
  await button('Batch signing unavailable').waitFor()
  assert(await button('Batch signing unavailable').isDisabled())
  assert.deepEqual(await page.evaluate(() => window.calls), { batch: [count], single: 0 })
  assert.deepEqual(blocked, [])
  assert.deepEqual(errors, [])
  console.log(
    local ? 'Preview' : 'Production',
    count,
    'transactions in one wallet request. Cancellation, unsupported wallet, 320px and desktop passed. No broadcast.',
  )
} catch (e) {
  console.error(
    (await page.locator('.ml-publish').allInnerTexts()).join(' ').slice(0, 800),
    errors,
    blocked,
  )
  console.error((await page.locator('body').innerText()).slice(0, 430))
  throw e
} finally {
  await browser.close()
  server?.httpServer.close()
}
