// Public, read-only browser regression. The wallet adapter can neither sign nor send.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import examples from '../src/launch/examples.json' with { type: 'json' }
const root = process.env.MKI_URL || 'http://127.0.0.1:4147/'
const server = process.env.MKI_URL
  ? null
  : await preview({ preview: { host: '127.0.0.1', port: 4147, strictPort: true } })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const p = await browser.newPage({ viewport: { width: 1380, height: 1020 } })
const errors = [],
  methods = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message.slice(0, 150))
})
p.on('request', (r) => {
  if (r.method() === 'POST' && new URL(r.url()).host === 'api.devnet.solana.com')
    methods.push(r.postDataJSON().method)
})
p.setDefaultTimeout(75000)
const who = 'GbqFKUoeMHJLdeLi5n4iuDwEDmnfAXMjRQ7ENWqzPJSw'
await p.addInitScript(
  ({ who, sig }) => {
    const adapter = {
      publicKey: { toString: () => who },
      connect: async () => {},
      disconnect: async () => {},
      signTransaction: async (tx) => {
        tx.message.compiledInstructions[0].data[0] ^= 1
        return tx
      },
      signAllTransactions: async (txs) => {
        txs[0].message.compiledInstructions[0].data[0] ^= 1
        return txs
      },
    }
    window.phantom = { solana: adapter }
    sessionStorage.setItem(
      'mki.launch.creator.' + sig,
      JSON.stringify({ sig, owner: who, amount: '0.002' }),
    )
  },
  { who, sig: examples.profile.sig },
)
mkdirSync('.build', { recursive: true })
const shot = (name) => p.screenshot({ path: '.build/' + name + '.png', fullPage: true })
const btn = (name) => p.getByRole('button', { name, exact: true })
const txt = (v) => p.getByText(v, { exact: true }).first()
const fit = async (w) => {
  await p.setViewportSize({ width: w, height: 900 })
  const width = await p.evaluate(() => document.documentElement.scrollWidth)
  assert(width <= w + 1, 'Overflow ' + w + ' -> ' + width)
}
const waitImage = async (selector) =>
  p.waitForFunction((sel) => document.querySelector(sel)?.naturalWidth > 0, selector)
try {
  await p.goto(root + '#launch', { waitUntil: 'domcontentloaded' })
  await txt('Guard verified').waitFor()
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'fake.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') })
  await p.getByText(/Choose one PNG/).waitFor()
  await p.locator('input[type=file]').setInputFiles('public/frames/compare.webp')
  await waitImage('.ml-drop img')
  await btn('Remove artwork').click()
  const image = readFileSync('public/frames/prover.webp').toString('base64')
  const payload = await p.evaluateHandle((b64) => {
    const t = new DataTransfer()
    t.items.add(
      new File([Uint8Array.from(atob(b64), (s) => s.charCodeAt(0))], 'prover.webp', { type: 'image/webp' }),
    )
    return t
  }, image)
  await p.locator('.ml-drop').dispatchEvent('drop', { dataTransfer: payload })
  await waitImage('.ml-drop img')
  await p.getByLabel('Website', { exact: true }).fill('mki-antt.network')
  await p.getByLabel('X / Twitter').fill('https://x.com.fake.test/handle')
  await p
    .getByText(/Enter a valid X link/)
    .first()
    .waitFor()
  await p.getByLabel('X / Twitter').fill('@MKIAnTT')
  await p.getByLabel('Telegram', { exact: true }).fill('https://t.me/examplegroup')
  const first = p.getByLabel(/Creator buy after launch/)
  await first.fill('0.2')
  await p
    .getByText(/at or below the graduation target/)
    .first()
    .waitFor()
  await first.fill('0.002')
  const pending = p.waitForEvent('download')
  await txt('Advanced checks').click()
  await btn('Save launch specification').click()
  const draft = JSON.parse(readFileSync(await (await pending).path()))
  assert.equal(draft.profile.twitter, 'https://x.com/MKIAnTT')
  assert.equal(draft.profile.website, 'https://mki-antt.network/')
  assert.equal(draft.profile.telegram, 'https://t.me/examplegroup')
  assert.equal(draft.creatorBuyLamports, '2000000')
  assert(draft.profile.image.length > 500)
  // Test a small replacement so the remaining public test balance covers both the upload and creation.
  const small = await p.evaluateHandle(async () => {
    const c = document.createElement('canvas')
    c.width = c.height = 512
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#0f141a'
    ctx.fillRect(0, 0, 512, 512)
    ctx.fillStyle = '#ff793c'
    ctx.fillRect(128, 128, 256, 256)
    const blob = await new Promise((resolve) => c.toBlob(resolve))
    const t = new DataTransfer()
    t.items.add(new File([blob], 'square.png', { type: 'image/png' }))
    return t
  })
  const previous = await p.locator('.ml-drop img').getAttribute('src')
  await p.locator('.ml-drop').dispatchEvent('drop', { dataTransfer: small })
  await p.waitForFunction((prev) => document.querySelector('.ml-drop img').src !== prev, previous)
  await btn('Phantom').click()
  await btn('Review upload').click()
  await btn('Sign & upload to devnet').waitFor()
  await p.getByText(/Total test SOL/).waitFor()
  await shot('profile-editor')
  for (const width of [980, 768, 390, 320]) await fit(width)
  await btn('Sign & upload to devnet').click()
  await p
    .getByText(/Wallet, fee or instructions changed/)
    .first()
    .waitFor()
  assert(!methods.includes('sendTransaction'))
  console.log(
    'Valid file picker and drop, validation, draft, first-buy limits, quoted upload and tamper rejection passed.',
  )
  await btn('Artwork demo ↗').click()
  await txt('Bonding curve active').waitFor()
  await waitImage('.ml-public-profile img')
  await p.locator('.ml-public-profile a[href="https://x.com/MKIAnTT"]').waitFor()
  await btn('Review creator buy').waitFor()
  await fit(390)
  await shot('profile-mobile')
  await btn('Review creator buy').click()
  await txt('Review buy').waitFor()
  await txt('Minimum output').waitFor()
  assert(await btn('Sign & send to devnet').isDisabled())
  await btn('Discard').click()
  await btn('Skip').click()
  await fit(1340)
  await shot('profile-page')
  console.log('Token metadata, image, links, pre-graduation creator quote and skip passed.')
  await btn('Trading demo ↗').click()
  await txt('Graduated to DAMM v2').waitFor()
  await btn('Sell').click()
  await btn('Max').click()
  const amount = p.getByLabel('Sell MKITRADE')
  const full = await amount.inputValue()
  assert(+full > 0)
  await btn('25%').click()
  assert.equal(Math.round(Number(await amount.inputValue()) * 1e6), Math.floor(Math.round(+full * 1e6) / 4))
  await amount.fill('1000')
  await btn('Review sell').click()
  await txt('Net SOL received after fee').waitFor()
  assert.equal(await p.getByText('Pool sale', { exact: true }).count(), 1)
  await txt('Minimum output').waitFor()
  await fit(320)
  await shot('sell-mobile')
  await fit(1360)
  await shot('sell-review')
  await btn('Discard').click()
  await btn('Buy').click()
  await btn('0.001 SOL').click()
  await btn('Review buy').click()
  await txt('Minimum output').waitFor()
  assert(!methods.includes('sendTransaction'))
  assert.deepEqual(errors, [])
  console.log('DAMM v2, Max, 25%, true devnet buy and sell simulations passed. No broadcasts.', root)
} catch (e) {
  console.error((await p.locator('body').innerText()).slice(-1900))
  await shot('market-error')
  throw e
} finally {
  await browser.close()
  await server?.httpServer.close()
}
