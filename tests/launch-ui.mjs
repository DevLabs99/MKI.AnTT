import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdirSync, readFileSync } from 'node:fs'
import flight from '../src/launch/flight.json' with { type: 'json' }
const live = process.env.MKI_URL
const local = live ? null : await preview({ preview: { host: '127.0.0.1', port: 4136, strictPort: true } })
const root = live || 'http://127.0.0.1:4136/'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1340, height: 1060 }, acceptDownloads: true })
const issues = [],
  calls = []
page.setDefaultTimeout(55000)
page.on('pageerror', (e) => {
  issues.push(e.message)
  console.error('Page error', e.message.slice(0, 190))
})
const relay = process.env.MKI_RELAY === '1'
if (relay)
  await page.route('https://**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.host === 'api.devnet.solana.com') {
      const body = JSON.parse(req.postData())
      calls.push(body.method)
      if (
        ![
          'getTransaction',
          'getGenesisHash',
          'getMultipleAccounts',
          'getBalance',
          'getLatestBlockhash',
          'simulateTransaction',
          'getFeeForMessage',
          'getBlockHeight',
          'getSignatureStatuses',
        ].includes(body.method)
      )
        return route.abort()
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return route.fulfill({ contentType: 'application/json', status: r.status, body: await r.text() })
    }
    if (live && url.origin === new URL(live).origin && req.method() === 'GET') {
      const r = await fetch(url)
      return route.fulfill({
        status: r.status,
        body: Buffer.from(await r.arrayBuffer()),
        contentType: r.headers.get('content-type') || 'application/octet-stream',
      })
    }
    return route.continue()
  })
// A test adapter exposes only a public address. It deliberately mutates the transaction and cannot sign or broadcast.
await page.addInitScript(() => {
  const adapter = () => ({
    publicKey: { toString: () => '8HozEnkreQNAo5re4nEKvLJo6Mmx4Abaqzefa9HAFbQu' },
    connect: async () => {},
    disconnect: async () => {},
    signTransaction: async (tx) => {
      if (tx.signatures.length !== 3 || tx.signatures.slice(1).some((sig) => !sig.some(Boolean)))
        throw Error('Missing partial signatures')
      tx.message.compiledInstructions[4].data[2] = 83
      return tx
    },
  })
  window.phantom = { solana: adapter() }
  window.solflare = adapter()
})
const btn = (n) => page.getByRole('button', { name: n, exact: true })
const txt = (n) => page.getByText(n, { exact: true }).first()
const fit = async () => {
  const extent = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert(extent[0] <= extent[1] + 1, JSON.stringify(extent))
}
mkdirSync('.build', { recursive: true })
const snap = async (name) => page.screenshot({ path: '.build/' + name + '.png', fullPage: true })
try {
  await page.goto(root, { waitUntil: 'domcontentloaded' })
  await page.locator('a[href="#launch"]').first().click()
  await txt('Advanced checks').click()
  await txt('Break my launch').waitFor()
  await txt('Guard verified').waitFor()
  await fit()
  await btn('Shift 1 lamport').click()
  await txt('1,999').waitFor()
  await txt('8,001').waitFor()
  assert(await btn('Failed scenario · launch blocked').isDisabled())
  await snap('shift')
  await btn('Graduate early').click()
  await txt('0.009999999').waitFor()
  await btn('Unlock 1% of LP').click()
  await txt('99%').waitFor()
  await btn('Reset to published terms').click()
  await txt('Rehearsal passed').waitFor()
  await page.getByLabel('Ticker').fill('!')
  await page.getByRole('alert').waitFor()
  await page.getByLabel('Ticker').fill('soltest')
  await page.getByLabel('Creator percentage').fill('37')
  await txt('3,700').waitFor()
  await page.getByLabel('Graduate at').selectOption('10')
  await txt('10.000000000').waitFor()
  await page.getByLabel('Fixed supply').selectOption('1000000000')
  const download = async (n) => {
    const event = page.waitForEvent('download')
    await btn(n).click()
    return JSON.parse(readFileSync(await (await event).path()))
  }
  const data = await download('Save launch specification')
  assert.equal(data.spec.supply, 1e9)
  assert.equal(data.spec.creatorPct, 37)
  assert.equal(data.model.length, 4)
  assert.equal(data.spec.symbol, 'SOLTEST')
  for (const width of [900, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await fit()
  }
  await snap('narrow')
  await btn('Phantom').click()
  await btn('Disconnect wallet').waitFor()
  await btn('Disconnect wallet').click()
  await btn('Solflare').click()
  await page.locator('.ml-mint code').waitFor({ timeout: 120000 })
  await btn('Simulate devnet launch').click()
  await txt('Review launch').waitFor()
  assert(await btn('Sign & send to devnet').isDisabled())
  await page.getByRole('checkbox').check()
  await btn('Sign & send to devnet').click()
  await page.getByText(/Wallet, fee or instructions changed/).waitFor()
  assert(!calls.includes('sendTransaction'))
  await btn('Disconnect wallet').click()
  await btn('See the test launch ↗').click()
  await txt('Graduated to DAMM v2').waitFor()
  await txt('Token details').click()
  await txt('100% on-chain').waitFor()
  await fit()
  await snap('report-mobile')
  assert.equal(page.url().split('#')[1], 'launch/' + flight.launch)
  await txt('On-chain record').click()
  const report = await download('Report JSON')
  assert.equal(report.hash, flight.specHash)
  assert.equal(report.amm, flight.amm)
  await page.setViewportSize({ width: 1360, height: 940 })
  await fit()
  await snap('report')
  await page.reload()
  await txt('Graduated to DAMM v2').waitFor()
  await page.getByRole('link', { name: '← Configure another launch' }).click()
  await txt('Guard verified').waitFor()
  await page.getByLabel('Devnet launch signature').fill('invalid')
  await btn('Verify').click()
  await page.getByRole('alert').waitFor()
  assert.deepEqual(issues, [])
  console.log(
    'Passed',
    root,
    'wallet handoff, wrong message blocked, model mutations, live RPC simulation, JSON exports and report reload at 5 widths.',
  )
} catch (e) {
  console.log('STATE', (await page.locator('body').innerText()).slice(-1050))
  await snap('ui-error')
  throw e
} finally {
  await browser.close()
  await local?.httpServer.close()
}
