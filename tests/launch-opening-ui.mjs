// The wallet exposes only PINGA’s public creator address. No transaction can be signed or sent.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { networks } from '../src/launch/networks.ts'
const site = 'https://mki-antt.network/'
const url = site + '#launch/mainnet'
const launch = '3L1G1CVAvRBkmFpCNrZGki35aisWAhR4qZ8bHPL9tGDMEzcYevGLd98Fm8TwyobocGsHXFpUsk3g2QgpeHRhrJc8'
const creator = '8QMS3he8dRAXDAJj3aeiGVmQzBfLisXvdqvZa22DGgAV'
const contract = 'DAJkG4hVNHzNYTBM9LATbZXx5Y74A5FwRYre4MY7oi1G'
const local = process.env.MKI_LIVE !== '1'
const force = !local && process.env.MKI_FORCE_FALLBACK === '1'
const relay = site + 'api/launch-rpc'
const through = []
const server = local
  ? await preview({ preview: { host: '127.0.0.1', port: 4161, strictPort: true } })
  : null
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({
  viewport: { width: 1360, height: 920 },
  serviceWorkers: 'block',
  permissions: ['clipboard-read', 'clipboard-write'],
})
const errors = [],
  blocked = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(45000)
await page.route('**/*', async (route) => {
  const req = route.request(),
    u = req.url()
  if (req.method() === 'POST') {
    const body = req.postDataJSON()
    if (u === site + '__l5e/trackevents' && !body.method) return route.abort()
    const ok =
      body.method?.startsWith('get') ||
      (body.method === 'simulateTransaction' && body.params[1].sigVerify === false)
    if (
      !ok ||
      (u !== relay && ![networks.mainnet.url, networks.mainnet.backup].includes(new URL(u).origin))
    ) {
      blocked.push(body.method)
      return route.abort()
    }
    if (u === relay) {
      if (local) return route.fulfill({ status: 503, body: '' })
      through.push(body.method)
      return route.continue()
    }
    if (force) return route.fulfill({ status: 403, body: 'Test public RPC outage' })
    if (process.env.MKI_RELAY === '1') {
      const r = await fetch(u, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return route.fulfill({ contentType: 'application/json', status: r.status, body: await r.text() })
    }
  }
  if (u.startsWith(site + 't/')) {
    if (process.env.MKI_RELAY === '1') {
      const r = await fetch(u)
      return route.fulfill({
        contentType: r.headers.get('content-type'),
        status: r.status,
        body: Buffer.from(await r.arrayBuffer()),
      })
    }
    return route.continue()
  }
  if (local && u.startsWith(site)) {
    const response = await route.fetch({ url: 'http://127.0.0.1:4161/' + u.slice(site.length) })
    return route.fulfill({ response })
  }
  return route.continue()
})
await page.addInitScript((id) => {
  if (location.origin === 'https://mki-antt.network') localStorage.setItem('mki.launch.mainnet.last', id)
}, launch)
await page.addInitScript((owner) => {
  window.calls = 0
  window.solflare = {
    publicKey: { toString: () => owner },
    connect: async () => {},
    disconnect: async () => {},
    signTransaction: async () => {
      window.calls++
      throw Error('Signing prohibited in smoke test')
    },
  }
}, creator)
const button = (name) => page.getByRole('button', { name, exact: true })
const text = (s) => page.getByText(s, { exact: true })
const fit = async (width) => {
  await page.setViewportSize({ width, height: 900 })
  assert(
    (await page.evaluate(() => document.documentElement.scrollWidth)) <= width + 1,
    'Horizontal overflow at ' + width,
  )
}
mkdirSync('.build', { recursive: true })
const snapshot = (name) => page.screenshot({ path: '.build/opening-' + name + '.png', fullPage: true })
try {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await text('Guard verified').waitFor({ timeout: 95000 })
  if (force) await text('Helius backup').waitFor()
  await button('Solflare').click()
  const mint = page.locator('.ml-mint code')
  await page.locator('.ml-mint code,.ml-mint button').first().waitFor({ timeout: 120000 })
  assert(await mint.count(), 'Mint worker failed')
  const address = await mint.textContent()
  assert.match(address, /^[1-9A-HJ-NP-Za-km-z]{40,41}MKi$/)
  await button('Copy contract address').click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), address)
  await page.getByLabel('Token name', { exact: true }).fill('Pinga')
  await page.getByLabel('Ticker', { exact: true }).fill('PINGA')
  await page.getByLabel('Graduate at (SOL)').fill('397')
  await page.getByLabel(/Creator first buy/).fill('0.5')
  await text('30 SOL').waitFor()
  assert.equal(await mint.textContent(), address)
  assert.equal(await page.locator('.ml-advanced[open]').count(), 0)
  await snapshot('form')
  await fit(320)
  await snapshot('mobile')
  await fit(1360)
  // Opt in only when this public fixture still has enough SOL for both unsigned previews.
  if (process.env.MKI_LAUNCH_REVIEW === '1') {
    assert.equal(await button('Awaiting guard upgrade').count(), 0)
    for (const input of ['0.5', '']) {
      await page.getByLabel(/Creator first buy/).fill(input)
      const simulate = button('Simulate mainnet launch')
      assert(await simulate.isEnabled())
      await simulate.click()
      const title = input ? '1. Set up the curve' : 'Review launch'
      await text(title).or(page.getByRole('alert')).first().waitFor({ timeout: 75000 })
      const pane = page.locator('.ml-live')
      assert(await text(title).isVisible(), await pane.innerText())
      assert.equal(await pane.locator('.ml-mint code').textContent(), address)
      assert(await button('Sign & send to mainnet').isDisabled())
      if (input) await text('Creator receives').waitFor()
      await button('Discard').click()
      assert.equal(await mint.textContent(), address)
    }
    console.log('Mainnet accepted unsigned creator setup and no-buy launch with the same displayed mint')
  }
  // The installation test is hidden from discovery and saved shortcuts.
  // The immutable receipt must still work for holders and creator claims.
  assert.equal(await page.getByRole('link', { name: 'My last launch ↗' }).count(), 0)
  assert.equal(await button('Check my last launch ↗').count(), 0)
  await page.getByText('Find a launch', { exact: true }).click()
  await page.getByLabel('Mainnet launch signature').fill(launch)
  await button('Verify').click()
  await page.waitForURL(url + '/' + launch)
  await page.locator('.ml-public-profile img').waitFor()
  await page.waitForFunction(() => document.querySelector('.ml-public-profile img').naturalWidth > 0)
  assert.equal(await mint.textContent(), contract)
  const claim = button('Claim rewards')
  if (await button('Solflare').count()) await button('Solflare').click()
  await snapshot('pinga')
  await fit(320)
  await snapshot('pinga-mobile')
  await fit(1360)
  if (await claim.isEnabled()) {
    await claim.click()
    await text('Creator payout').waitFor()
    await text('Net SOL received after fee').or(text('Simulated debit incl. fee')).waitFor()
    assert(await button('Sign & send to mainnet').isDisabled())
    await snapshot('claim')
    await button('Discard').click()
    console.log('Unsigned claim review passed')
  } else assert.match(await page.locator('.ml-claim').innerText(), /Rewards appear/)
  await button('Disconnect wallet').click()
  assert(await claim.isDisabled())
  assert.equal(await page.evaluate(() => window.calls), 0)
  assert.deepEqual(blocked, [])
  if (force) {
    for (const method of ['getGenesisHash', 'getMultipleAccounts', 'getTransaction'])
      assert(through.includes(method), method)
    if (process.env.MKI_LAUNCH_REVIEW === '1')
      assert(through.filter((m) => m === 'simulateTransaction').length >= 2)
  }
  if (through.length) console.log('Backup calls', through.length, Array.from(new Set(through)))
  assert.deepEqual(errors, [])
  console.log(
    'MKi generation, copy, edit stability, 30 SOL, PINGA profile, creator access and mobile widths verified',
  )
} catch (e) {
  console.error(errors, blocked, (await page.locator('body').innerText()).slice(0, 950))
  await snapshot('failure')
  throw e
} finally {
  await browser.close()
  await server?.close()
}
