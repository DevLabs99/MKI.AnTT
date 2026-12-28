// Exercises every HTTPS resource using public inputs, no provider or signature.
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { network, routes, build } from '../src/pilot-sdk.ts'
const root = process.env.ROOT ?? 'http://127.0.0.1:4193/'
const server = process.env.ROOT
  ? null
  : await preview({ preview: { port: 4193, host: '127.0.0.1', strictPort: true } })
try {
  const get = async (action, query = {}, code = 200) => {
    const url = new URL('/api/pilot', root)
    url.search = new URLSearchParams({ action, ...query })
    const res = await fetch(url, { signal: AbortSignal.timeout(65000) })
    assert.equal(res.status, code, action + ' returned ' + res.status)
    assert.match(res.headers.get('content-type'), /application\/json/)
    const data = await res.json()
    console.log(action, code, data.version ?? data.slot ?? data.asOf ?? data.quote?.slot ?? '')
    return data
  }
  const { authority: wallet, swaps } = network.devnet
  const manifest = await get('manifest')
  assert.equal(manifest.version, '1.5.0')
  assert.equal(manifest.build.binary, build.binary)
  assert.equal(manifest.signing, false)
  assert(!(await get('status')).mainnet.execution)
  const query = {
    cluster: 'mainnet',
    pool: routes.mainnet[0].pool,
    amount: '1000000',
    mode: 'in',
    tolerance: '50',
  }
  const result = await get('quote', query)
  assert(result.quote.minimum && result.quote.slot && !result.executable)
  await get('preview', { ...query, wallet }, 403)
  await get('submit', {}, 400)
  const policy = await get('policy', { wallet })
  assert(policy.policy && policy.circuit.open)
  const preview = await get('preview', {
    ...query,
    wallet,
    cluster: 'devnet',
    pool: routes.devnet[0].pool,
    amount: '100000',
  })
  assert.equal(preview.paid, '100000')
  assert.equal(preview.guard, build.binary)
  const receipt = await get('receipt', { signature: swaps[0] })
  assert(receipt.ok && receipt.confirmation === 'finalized')
  const feed = await get('activity')
  assert(feed.totals.settled >= 4)
  console.log('Seven GET actions, invalid action, mainnet preview lock and simulation verified.')
} finally {
  await server?.close()
}
