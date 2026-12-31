// Read-only browser smoke. No real wallet is used. Abort all broadcasts.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
const root = 'https://mki-antt.network/'
const local = process.env.MKI_LIVE !== '1'
const server = local
  ? await preview({ preview: { host: '127.0.0.1', port: 4149, strictPort: true } })
  : null
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--disable-gpu'],
})
const page = await browser.newPage({ viewport: { width: 1340, height: 980 } })
page.setDefaultTimeout(95000)
const errors = [],
  requests = []
let simulateOutage = local ? 4 : 0
let laggedRead,
  recovered = false
page.on('pageerror', (e) => errors.push(e.message))
page.on('requestfailed', (r) =>
  console.log('request failed', r.url().split('?')[0].slice(0, 90), r.failure()?.errorText),
)
await page.route('**/*', async (route) => {
  const req = route.request(),
    url = req.url()
  if (req.method() === 'POST') {
    const body = req.postDataJSON()
    requests.push(body.method)
    if (local && url === root + 'api/launch-rpc') return route.fulfill({ status: 503, body: '' })
    if (body.method === 'getGenesisHash' && simulateOutage > 0) {
      simulateOutage--
      return route.fulfill({ status: 403, body: 'Service temporarily unavailable' })
    }
    if (body.method === 'getMultipleAccounts') {
      assert(body.params[0].length <= 10, 'Public mainnet RPC limits account reads to ten')
    }
    if (
      !/^(get[A-Z]\w+|simulateTransaction)$/.test(body.method) ||
      (body.method === 'simulateTransaction' && body.params[1].sigVerify !== false)
    )
      return route.abort()
    // Reproduce a lagging node on the second finalized deployment read.
    // The review must recover without the operator refreshing or signing.
    if (
      page.url().endsWith('#launch/mainnet/deploy') &&
      body.method === 'getMultipleAccounts' &&
      body.params[1].dataSlice
    ) {
      if (!laggedRead) {
        laggedRead = body
        return route.fulfill({
          json: {
            id: body.id,
            jsonrpc: '2.0',
            error: { code: -32016, message: 'Minimum context slot has not been reached' },
          },
        })
      }
      if (!recovered) {
        assert.deepEqual(body, laggedRead)
        recovered = true
      }
    }
    if (
      process.env.MKI_RELAY === '1' &&
      ['solana-rpc.publicnode.com', 'api.mainnet-beta.solana.com', 'api.devnet.solana.com'].includes(
        new URL(url).hostname,
      )
    ) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return route.fulfill({ contentType: 'application/json', status: r.status, body: await r.text() })
    }
  }
  if (local && url.startsWith(root)) {
    const response = await route.fetch({ url: 'http://127.0.0.1:4149/' + url.slice(root.length) })
    return route.fulfill({ response })
  }
  return route.continue()
})
await page.addInitScript((ops) => {
  const adapter = (index) => ({
    publicKey: { toString: () => ops[index] },
    connect: async () => {},
    disconnect: async () => {},
    signTransaction: async (tx) => {
      // This fake provider can only alter a loader instruction. The app must reject the message.
      tx.message.compiledInstructions[2].data[0] ^= 1
      return tx
    },
  })
  window.solflare = adapter(0)
  window.phantom = { solana: adapter(1) }
}, pins.operators)
const btn = (name) => page.getByRole('button', { name, exact: true })
const fit = async (width) => {
  await page.setViewportSize({ width, height: 900 })
  assert(
    (await page.evaluate(() => document.documentElement.scrollWidth)) <= width + 1,
    'horizontal overflow ' + width,
  )
}
mkdirSync('.build', { recursive: true })
const snapshot = async (name) => page.screenshot({ path: '.build/' + name + '.png', fullPage: true })
try {
  await page.goto(root + '#launch/mainnet', { waitUntil: 'domcontentloaded' })
  await page.getByText('Mainnet · real SOL', { exact: true }).waitFor()
  if (local) {
    await page.getByText(/mainnet connection is temporarily unavailable/).waitFor()
    assert.equal(simulateOutage, 0)
    assert(!requests.includes('simulateTransaction'))
    assert(!requests.includes('sendTransaction'))
  }
  await page
    .getByText(/Mainnet activation pending|Guard verified/)
    .first()
    .waitFor()
  assert.equal(await btn('Trading demo ↗').count(), 0)
  assert.equal(await btn('See the test launch ↗').count(), 0)
  const deployed = await page.getByText('Guard verified', { exact: true }).count()
  if (deployed) {
    await page.getByText('Advanced checks', { exact: true }).click()
    const target = page.getByRole('spinbutton', { name: 'Graduate at (SOL)' })
    assert.equal(await target.inputValue(), '100')
    assert.equal(await target.getAttribute('min'), '100')
    assert.equal(await target.getAttribute('max'), '500')
    assert.equal(await target.getAttribute('step'), '1')
    for (const v of ['', '1', '10', '99', '100.5', '501', '1e2']) {
      await target.fill(v)
      assert.equal(await target.getAttribute('aria-invalid'), 'true', v)
      assert(await btn('Save launch specification').isDisabled())
    }
    for (const v of ['100', '101', '237', '499', '500']) {
      await target.fill(v)
      assert.equal(await target.getAttribute('aria-invalid'), 'false', v)
      assert(await btn('Save launch specification').isEnabled())
    }
    const pre = page.getByRole('combobox', { name: 'Pre-bond reward' })
    const post = page.getByRole('combobox', { name: 'Post-bond reward' })
    assert.equal(await pre.inputValue(), '100')
    assert.equal(await post.inputValue(), '100')
    await pre.selectOption({ label: '3%' })
    await post.selectOption({ label: '0.2%' })
    const rewards = page.getByRole('region', { name: 'Creator rewards' })
    assert.match(await rewards.innerText(), /3.75% \/ 0.25%/)
    await post.selectOption({ label: '3%' })
    assert.match(await rewards.innerText(), /3.75% \/ 3.75%/)
    await rewards.locator('summary').click()
    const split = page.getByRole('slider', { name: 'Creator percentage' })
    await split.fill('60')
    assert.match(await rewards.innerText(), /1.8% of volume/)
    assert.match(await rewards.innerText(), /Up to 3% of volume/)
    assert(await btn('Save launch specification').isDisabled())
    await page.getByPlaceholder('Enter a separate partner address').fill(pins.operators[1])
    assert(await btn('Save launch specification').isEnabled())
    await split.fill('100')
    await rewards.locator('summary').click()
    await page.getByText('Advanced checks', { exact: true }).click()
    if (await btn('Awaiting guard upgrade').count())
      assert(await btn('Awaiting guard upgrade').isDisabled())
    else assert(await btn('Simulate mainnet launch').isDisabled())
    await snapshot('graduation-desktop')
    await fit(390)
    await snapshot('graduation-mobile')
    await fit(1340)
    await page.goto(root + '#launch/mainnet/upgrade', { waitUntil: 'domcontentloaded' })
    await page
      .getByText(/Custody verified|Upgrade verified|1 of 2 approvals/)
      .first()
      .waitFor()
    await snapshot('upgrade-desktop')
    for (const n of [900, 768, 390, 320]) await fit(n)
    await snapshot('upgrade-mobile')
    if (await page.getByText('Custody verified', { exact: true }).count()) {
      await btn('Phantom').click()
      await page.getByText(/Wrong wallet/).waitFor()
      assert.equal(await page.getByRole('checkbox').count(), 0)
      await btn('Solflare').click()
      const submit = page.getByRole('button', { name: /Simulate & review step/ })
      assert(await submit.isDisabled())
      await page.getByRole('checkbox').check()
      await submit.click()
      await page.getByText(/Wallet, fee or instructions changed/).waitFor()
      assert(requests.includes('simulateTransaction'))
    }
    await fit(1340)
  }
  if (!deployed) {
    assert(await btn('Simulate mainnet launch').isDisabled())
    await page.getByRole('link', { name: 'Deployment review ↗' }).click()
  } else await page.goto(root + '#launch/mainnet/deploy', { waitUntil: 'domcontentloaded' })
  await page
    .getByText(/Custody verified|Deployment verified/)
    .first()
    .waitFor()
  assert(recovered, 'The finalized read must recover at the original slot')
  await snapshot('deploy-desktop')
  for (const n of [900, 768, 390, 320]) await fit(n)
  await snapshot('deploy-mobile')
  if (!deployed) {
    await btn('Phantom').click()
    await page.getByText(/Wrong wallet/).waitFor()
    assert.equal(await page.getByRole('checkbox').count(), 0)
    await btn('Solflare').click()
    const submit = page.getByRole('button', { name: /Simulate & review step/ })
    assert(await submit.isDisabled())
    await page.getByRole('checkbox').check()
    await submit.click()
    await page.getByText(/Wallet, fee or instructions changed/).waitFor()
    assert(requests.includes('simulateTransaction'))
  }
  assert(!requests.includes('sendTransaction'))
  await page.getByRole('link', { name: 'Open devnet ↗' }).click()
  await page.getByText('Advanced checks', { exact: true }).click()
  await page.getByText('Break my launch', { exact: true }).waitFor()
  assert.equal(await btn('Disconnect wallet').count(), 0)
  assert.equal(await btn('Simulate devnet launch').count(), 1)
  assert.equal(await page.getByRole('combobox', { name: 'Graduate at' }).inputValue(), '0.01')
  assert.deepEqual(errors, [])
  console.log(
    'Mainnet guard state, custody, cluster separation and layout verified. Deployed:',
    !!deployed,
    'Broadcasts: 0.',
  )
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(0, 1500), errors, requests)
  await snapshot('deploy-error')
  throw e
} finally {
  await browser.close()
  await server?.httpServer.close()
}
