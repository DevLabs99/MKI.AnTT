// Production reads only. Synthetic pagination, failed refreshes and filter fixtures
// are served solely to an isolated local preview and never uploaded.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { networks } from '../src/launch/networks.ts'
import { exploreRoute, listed } from '../src/launch/directory.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
const live = process.env.MKI_LIVE === '1'
const local = live ? null : await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
const origin = 'https://mki-antt.network'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({
  viewport: { width: 1360, height: 890 },
  serviceWorkers: 'block',
  permissions: ['clipboard-read', 'clipboard-write'],
})
page.setDefaultTimeout(45000)
const errors = [],
  requests = [],
  blocked = []
let mode = 'real'
const seed = '3L1G1CVAvRBkmFpCNrZGki35aisWAhR4qZ8bHPL9tGDMEzcYevGLd98Fm8TwyobocGsHXFpUsk3g2QgpeHRhrJc8'
const mint = 'DAJkG4hVNHzNYTBM9LATbZXx5Y74A5FwRYre4MY7oi1G'
const link = '/t/' + 'Q'.repeat(43)
const first = {
  sig: '3'.repeat(87),
  mint: pins.operators[0],
  name: 'Polar Explorer',
  symbol: 'POLAR',
  slot: 99,
  uri: origin + link,
  artwork: null,
  capSol: 32.45,
  capUsd: 2256.94,
  raised: 33,
  target: 100,
  graduated: false,
  volume: 941.2,
  created: Date.now() - 541000,
}
const second = {
  ...first,
  sig: '5'.repeat(87),
  slot: 90,
  mint: pins.operators[1],
  name: 'Ice Shelf',
  symbol: 'ICE',
  capSol: 890.23,
  capUsd: 58212.17,
  uri: '',
  raised: 397,
  target: 397,
  graduated: true,
  volume: 18004.32,
  created: Date.now() - 12000000,
}
page.on('pageerror', (e) => errors.push(e.message))
await page.addInitScript((id) => {
  localStorage.setItem('mki.launch.mainnet.last', id)
}, seed)
await page.route('**/*', async (route) => {
  const req = route.request(),
    u = new URL(req.url())
  if (req.method() !== 'GET') {
    if (u.pathname.includes('__l5e')) return route.abort()
    const method = req.postDataJSON().method
    if (!method?.startsWith('get')) {
      blocked.push(method)
      return route.abort()
    }
    if (!live) return route.abort()
    return route.continue()
  }
  if (u.origin !== origin) return route.continue()
  if (u.pathname === '/api/launches') {
    requests.push(u.search)
    if (!live && mode === 'failure') return route.fulfill({ status: 503, body: '' })
    if (!live && mode === 'fixture')
      return route.fulfill({
        json: {
          observed: Date.now(),
          incomplete: false,
          launches: u.search ? [second, first] : [first, { ...first, mint, sig: seed, symbol: 'PINGA' }],
          next: u.search ? null : first.sig,
        },
      })
  }
  if (live) return route.continue()
  if (u.pathname === link)
    return route.fulfill({ json: { name: first.name, symbol: first.symbol, image: first.uri + '.webp' } })
  if (u.pathname === link + '.webp')
    return route.fulfill({ contentType: 'image/webp', body: readFileSync('public/frames/network.webp') })
  const response = await route.fetch({ url: 'http://127.0.0.1:4173' + u.pathname + u.search })
  return route.fulfill({ response })
})
const btn = (name) => page.getByRole('button', { name, exact: true })
const nav = (name) =>
  page.getByRole('navigation', { name: 'Launchpad' }).getByRole('link', { name, exact: true })
const cards = page.locator('.mx-card')
const checkWidth = async (width) => {
  await page.setViewportSize({ width, height: 900 })
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'overflow at ' + width,
  )
}
const snapshot = async (name) =>
  page.screenshot({ path: '.build/explore-' + (live ? 'live-' : '') + name + '.png', fullPage: true })
try {
  const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/launches')
  await page.goto(origin + '/' + exploreRoute, { waitUntil: 'domcontentloaded' })
  const response = await loaded
  assert.equal(response.status(), 200)
  const data = await response.json()
  assert(!JSON.stringify(data).includes(mint) && !JSON.stringify(data).includes(seed))
  assert(data.launches.every((t) => listed(t.sig, t.mint)))
  await page.getByText(/^\d+ tokens?$/).waitFor()
  assert.equal(await nav('Explore').getAttribute('aria-current'), 'page')
  assert.equal(await page.getByText('PINGA', { exact: true }).count(), 0)
  await snapshot('desktop')
  for (const n of [1040, 900, 760, 590, 390, 320]) await checkWidth(n)
  await snapshot('mobile')
  await checkWidth(1360)
  console.log(
    'Verified live mainnet directory via',
    live ? 'production' : 'local server',
    data.launches.length,
    'items on first page',
  )
  if (!live) {
    mode = 'fixture'
    await btn('Refresh launches').click()
    await page.getByText(first.name).waitFor()
    await page.getByText(second.name).waitFor()
    await page.waitForFunction(() => document.querySelector('img.mx-art')?.naturalWidth > 0)
    assert.equal(await cards.count(), 2)
    assert.equal(await page.getByText('PINGA', { exact: true }).count(), 0)
    assert.equal(
      await cards.first().locator('a').getAttribute('href'),
      networks.mainnet.route + '/' + first.sig,
    )
    assert.match(await cards.first().innerText(), /33% bonded/)
    assert.match(await cards.first().innerText(), /\$941.20/)
    await btn('Copy contract address for POLAR').click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), first.mint)
    await snapshot('cards')
    for (const n of [990, 768, 520, 390, 320]) await checkWidth(n)
    await snapshot('cards-mobile')
    await page.getByLabel('Sort launches').selectOption('volume')
    assert.match(await cards.first().innerText(), /ICE/)
    await btn('Bonding').click()
    assert.equal(await cards.count(), 1)
    await btn('Graduated').click()
    assert.match(await cards.first().innerText(), /ICE/)
    await btn('All').click()
    const search = page.getByRole('searchbox')
    for (const q of [first.mint, '$polar', 'explorer']) {
      await search.fill(q)
      assert.equal(await cards.count(), 1)
      assert.match(await cards.first().innerText(), /POLAR/)
    }
    await search.fill(mint)
    await page.getByText('No matching tokens').waitFor()
    await btn('Clear filters').click()
    mode = 'failure'
    await btn('Refresh launches').click()
    await page.getByText(/Live updates paused/).waitFor()
    assert.equal(await cards.count(), 2)
    assert(requests.includes('?before=' + first.sig))
    console.log(
      'Verified paging, mint search, name, ticker, artwork, age, filters, ordering, copy and retained stale results',
    )
  } else {
    await nav('Launch').click()
    await page.getByText('Guard verified', { exact: true }).waitFor()
    assert.equal(await page.getByText('My last launch ↗').count(), 0)
    await nav('Explore').click()
    await page.getByText(/^\d+ tokens?$/).waitFor()
    await btn('Refresh launches').click()
    await page.waitForFunction(() => !document.querySelector('[aria-label="Refresh launches"]')?.disabled)
    assert.equal(await page.getByRole('alert').count(), 0)
    assert(requests.length >= 3)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(blocked, [])
} catch (error) {
  console.log(errors, blocked, (await page.locator('body').innerText()).slice(0, 350))
  await snapshot('fail')
  throw error
} finally {
  await browser.close()
  await local?.close()
}
