// Provider contract test using the public test address. There is no private key
// in the page. Reject each review at the wallet boundary and forbid broadcasts.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium } from 'playwright'
import network from '../src/pilot-network.json' with { type: 'json' }
const port = 4194
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
    ...(process.env.TEST_PROXY
      ? { proxy: { server: process.env.TEST_PROXY, bypass: '127.0.0.1,localhost' } }
      : {}),
  })
  const page = await browser.newPage({ ignoreHTTPSErrors: !!process.env.TEST_PROXY })
  page.setDefaultTimeout(75000)
  await page.addInitScript(({ authority, program }) => {
    window.approvals = []
    const adapter = (brand) => ({
      connect: async () => {},
      publicKey: { toString: () => authority },
      signTransaction: async (tx) => {
        if (String(tx.feePayer) !== authority || String(tx.instructions.at(-1).programId) !== program)
          throw Error('Unexpected message')
        window.approvals.push([brand, tx.instructions.at(-1).data[0]])
        throw Error('Test wallet declined')
      },
    })
    window.phantom = { solana: adapter('Phantom') }
    window.solflare = adapter('Solflare')
  }, network.devnet)
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (req.method() === 'POST' && req.postDataJSON().method === 'sendTransaction')
      throw Error('Broadcast forbidden')
    await route.continue()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'domcontentloaded' })
  await button('Devnet').click()
  for (const [wallet, action] of [
    ['Phantom', 'Simulate & review swap'],
    ['Solflare', 'Pause now'],
  ]) {
    await button(wallet).click()
    await button(action).click()
    await button('Approve in wallet').waitFor()
    assert.equal((await page.evaluate(() => window.approvals)).length, wallet === 'Phantom' ? 0 : 1)
    await button('Approve in wallet').click()
    await page.getByText('Test wallet declined').waitFor()
    await button('Disconnect').click()
  }
  assert.deepEqual(await page.evaluate(() => window.approvals), [
    ['Phantom', 17],
    ['Solflare', 61],
  ])
  console.log('Both injected wallet adapters reached explicit signing review and declined. No broadcast.')
} finally {
  await browser?.close()
  await server.close()
}
