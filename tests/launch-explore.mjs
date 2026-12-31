import test from 'node:test'
import assert from 'node:assert/strict'
import { getBase58Decoder } from '@solana/kit'
import { exploreRoute, listed, progress, selectLaunches } from '../src/launch/directory.ts'
import { enrich, exploreApi } from '../src/launch/explore-api.ts'
import { routeNetwork, networks } from '../src/launch/networks.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
import { WSOL } from '../src/launch/venue.ts'

const testSig = '3L1G1CVAvRBkmFpCNrZGki35aisWAhR4qZ8bHPL9tGDMEzcYevGLd98Fm8TwyobocGsHXFpUsk3g2QgpeHRhrJc8'
const testMint = 'DAJkG4hVNHzNYTBM9LATbZXx5Y74A5FwRYre4MY7oi1G'
const sig = (n) => getBase58Decoder().decode(new Uint8Array(64).fill(n))
const token = {
  name: 'Polar lights',
  symbol: 'PINGA',
  mint: pins.operators[0],
  sig: sig(2),
  slot: 3,
  raised: 60,
  target: 120,
  capSol: 40,
  volume: null,
  graduated: false,
}
const other = {
  ...token,
  mint: pins.operators[1],
  sig: sig(3),
  slot: 2,
  symbol: 'ICE',
  name: 'Ice',
  graduated: true,
  volume: 0,
  capSol: 80,
}
const rows = [{ ...token, mint: testMint }, { ...other, sig: testSig }, other, token]
const find = (text = '', stage = 'all', order = 'new') => selectLaunches(rows, text, stage, order)

test('Explore is mainnet and excludes only the exact installation record or mint', () => {
  assert.equal(routeNetwork(exploreRoute), 'mainnet')
  assert(!listed(testSig))
  assert(!listed(sig(8), testMint))
  assert.deepEqual(find(), [token, other])
  assert.deepEqual(find(testMint), [])
  assert.deepEqual(find('$pinga'), [token])
  assert.deepEqual(find(' LIGHTS '), [token])
  assert.deepEqual(find(token.mint), [token])
  assert.deepEqual(find(token.mint.toLowerCase()), [])
  assert.deepEqual(find(other.mint.slice(-8)), [other])
})
test('Stage, market cap, age, progress and volume sorting distinguish unknown from zero', () => {
  assert.deepEqual(find('', 'graduated'), [other])
  assert.deepEqual(find('', 'bonding'), [token])
  for (const sort of ['progress', 'volume', 'cap']) assert.deepEqual(find('', 'all', sort), [other, token])
  assert.equal(progress(token), 50)
  assert.equal(progress({ ...token, raised: 171 }), 100)
  assert.equal(progress(other), 100)
})

test('Only exact Solana pool, mint and WSOL pairs count. Migration combines both venues once', async (t) => {
  const pool = pins.buffer,
    amm = pins.data
  const pair = {
    chainId: 'solana',
    baseToken: { address: token.mint },
    quoteToken: { address: WSOL },
    pairAddress: pool,
    volume: { h24: 20 },
  }
  const r = { listing: { ...token, capUsd: null }, pools: [pool, amm] }
  const pairs = [
    { ...pair, chainId: 'other' },
    { ...pair, pairAddress: pins.program },
    { ...pair, baseToken: { address: other.mint } },
    { ...pair, quoteToken: { address: other.mint } },
    pair,
    pair,
    { ...pair, pairAddress: amm, volume: { h24: 32 }, info: { imageUrl: 'https://example.org/art' } },
  ]
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.redirect, 'manual')
    if (url.startsWith('https://api.coingecko.com/'))
      return Response.json({ solana: { usd: 60, last_updated_at: Date.now() / 1000 } })
    assert.equal(url, 'https://api.dexscreener.com/latest/dex/pairs/solana/' + pool + ',' + amm)
    return Response.json({ pairs })
  })
  await enrich([r])
  assert.equal(r.listing.volume, 52)
  assert.equal(r.listing.capUsd, 2400)
  assert.equal(r.listing.artwork, null)
  pairs.pop()
  const missing = { listing: { ...token }, pools: r.pools }
  await enrich([missing])
  assert.equal(missing.listing.volume, null)
})
test('Data-provider failures keep on-chain SOL and never invent USD values or volume', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Offline')
  })
  const r = { listing: { ...token, capUsd: null }, pools: [pins.buffer] }
  await enrich([r])
  assert.equal(r.listing.capSol, 40)
  assert.equal(r.listing.capUsd, null)
  assert.equal(r.listing.volume, null)
})
test('Directory accepts only fixed reads and canonical cursors, rejects foreign chains and hides provider errors', async (t) => {
  const endpoint = 'https://mainnet.helius-rpc.com/?api-key=offline-secret'
  const read = (suffix = '', method = 'GET') =>
    exploreApi(new Request('https://mki-antt.network/api/launches' + suffix, { method }), endpoint)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body).method])
    if (String(url) === endpoint) throw Error(endpoint)
    return Response.json({ jsonrpc: '2.0', id: 1, result: networks.devnet.genesis })
  })
  assert.equal((await read('', 'POST')).status, 405)
  for (const q of [
    '?url=example',
    '?address=' + testMint,
    '?before=something',
    '?before=' + sig(2) + '&before=' + sig(3),
    '?before=' + '1'.repeat(88),
  ])
    assert.equal((await read(q)).status, 400)
  assert.equal(calls.length, 0)
  const r = await read('?before=' + sig(4))
  assert.equal(r.status, 503)
  assert.equal(await r.text(), '')
  assert.deepEqual(
    calls.map(([url]) => url),
    [networks.mainnet.url, networks.mainnet.backup, endpoint],
  )
  assert(calls.every(([, method]) => method === 'getGenesisHash'))
})
