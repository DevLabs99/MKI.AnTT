import test from 'node:test'
import assert from 'node:assert/strict'
import { Keypair } from '@solana/web3.js'
import { defaults } from '../src/launch/policy.ts'
import { instructions, message } from '../src/launch/venue.ts'
import { social, metadata, blank, normalize } from '../src/launch/profile.ts'
import { checkOrder, display, raw, creatorInput, tokenAccount, maxBuy } from '../src/launch/trades.ts'
import { rpc, checkSwapResult } from '../src/launch/client.ts'
import { link, addressBytes, pack, unpack, header } from '../src/launch/record.ts'
import { tokenMetadata } from '../src/launch/metadata-api.ts'
const id = () => String(Keypair.generate().publicKey)
const p = {
  ...blank,
  name: 'Test',
  symbol: 'TEST',
  description: 'Devnet launch',
  website: 'example.org',
  twitter: '@example',
  telegram: 't.me/example',
}
test('Canonical contact URLs and Metaplex metadata', () => {
  const a = normalize(p)
  assert.equal(a.website, 'https://example.org/')
  assert.equal(a.twitter, 'https://x.com/example')
  assert.equal(a.telegram, 'https://t.me/example')
  assert.equal(social('twitter', 'https://twitter.com/example?s=20'), a.twitter)
  const m = metadata(p, 'https://example.org/m/a')
  assert.equal(m.external_url, a.website)
  assert.deepEqual(m.extensions, { website: a.website, twitter: a.twitter, telegram: a.telegram })
  for (const [key, link] of [
    ['website', 'http://example.net'],
    ['website', 'javascript:alert(1)'],
    ['website', 'https://user:pass@x.com'],
    ['website', 'http://localhost'],
    ['twitter', 'x.com.evil.org/example'],
    ['twitter', 'https://x.com/hey/other'],
    ['telegram', 'https://evil.example/t.me/hi'],
    ['telegram', 'javascript:alert(1)'],
  ])
    assert.throws(() => social(key, link))
  assert.throws(() => normalize({ ...p, description: 'a'.repeat(281) }))
  assert.throws(() => normalize({ ...p, image: 'PHN2Zz4=' }))
})
test('Sealed profile roundtrip, reject mutable, extra, malformed and arbitrary data', () => {
  const data = new Uint8Array([1, ...new Uint8Array(header - 1), ...pack(p)])
  assert.deepEqual(unpack(data), normalize(p))
  assert.throws(() => unpack(new Uint8Array([...data, 0])))
  for (const i of [0, 1, 33, 38]) {
    const b = data.slice()
    b[i] ^= 1
    assert.throws(() => unpack(b))
  }
  assert.throws(() => addressBytes('hi'))
})
test('Only canonical record routes can trigger reads, writes are refused', async () => {
  const url = link(Keypair.generate().publicKey.toBytes())
  assert.equal((await tokenMetadata(new Request(url, { method: 'POST' }))).status, 405)
  assert.equal((await tokenMetadata(new Request(url + '?routed=0'), [])).status, 503)
  assert.equal((await tokenMetadata(new Request(url + '.html'))).status, 404)
  assert.equal((await tokenMetadata(new Request('https://mki-antt.network/m/bad'))).status, 404)
})
test('70-byte immutable record URI fits every profile even at maximum name, ticker and partner size', async () => {
  const a = Keypair.generate().publicKey,
    uri = link(a.toBytes())
  assert.equal(uri.length, 70)
  assert.deepEqual(addressBytes(uri.split('/').pop()), a.toBytes())
  for (const reserve of ['0.01', '0.1', '1', '10'])
    for (const supply of [1000000, 1e9]) {
      const actor = id(),
        r = await instructions(
          {
            ...defaults,
            name: 'N'.repeat(32),
            symbol: 'X'.repeat(10),
            uri,
            partner: id(),
            reserve,
            supply,
          },
          actor,
          id(),
          id(),
        )
      assert(message(actor, r.ixs, id()).serialize().length <= 1232)
    }
})
test('Exact SOL and six-decimal units, reserve cap and optional purchase', () => {
  for (const d of [6, 9])
    for (const n of [1n, 999n, 2500000n, 10n ** 15n]) assert.equal(raw(display(n, d), d), n)
  for (const n of [
    '-1',
    '0',
    '1e-5',
    '0.0000001',
    '1,2',
    'NaN',
    '1.',
    '000001.1234567',
    '9007199254740993',
  ])
    assert.throws(() => raw(n, 6))
  assert.equal(creatorInput('', 100n), 0n)
  assert.throws(() => creatorInput('0.1', 10000000n))
  assert.equal(creatorInput('0.01', 10000000n), 10000000n)
  for (const n of [1n, 99n, 101n, 7839440n, 10000000n]) {
    const a = maxBuy(n)
    assert.equal(a - (a + 99n) / 100n, n)
  }
})
test('Creator intent and side-specific limits cannot be reused on the wrong account or venue', () => {
  const creator = id(),
    r = { terms: { creator, threshold: 10000000n }, current: { quote: 0n, migrated: false } }
  const buy = { side: 'Buy', input: 100000n, creatorBuy: true }
  checkOrder(r, creator, 0n, buy)
  assert.throws(() => checkOrder(r, id(), 0n, buy))
  assert.throws(() => checkOrder(r, creator, 5n, { side: 'Sell', input: 6n }))
  r.current.quote = 1n
  assert.throws(() => checkOrder(r, creator, 0n, buy))
  r.current.quote = r.terms.threshold
  assert.throws(() => checkOrder(r, creator, 20n, { side: 'Sell', input: 20n }))
  r.current.migrated = true
  checkOrder(r, creator, 20n, { side: 'Sell', input: 20n })
  assert.throws(() => checkOrder(r, creator, 0n, buy))
  assert.notEqual(tokenAccount(creator, id()), tokenAccount(creator, id()))
})
test('Exact output floor, debit ceiling and sell input must match the reviewed swap', () => {
  const sell = { side: 'Sell', before: 500n, input: 40n, minimum: 6500n }
  assert.equal(checkSwapResult(sell, 460n, -1500, 5000), 6500n)
  assert.throws(() => checkSwapResult(sell, 459n, -1500, 5000))
  assert.throws(() => checkSwapResult(sell, 460n, -1499, 5000))
  const buy = { side: 'Buy', before: 0n, input: 100000n, minimum: 50n }
  assert.equal(checkSwapResult(buy, 50n, 105000, 5000), 50n)
  assert.throws(() => checkSwapResult(buy, 49n, 105000, 5000))
  assert.throws(() => checkSwapResult(buy, 51n, 3000000, 5000))
})
test('Only public reads may use a fallback, which must verify devnet first', async (t) => {
  const log = []
  const devnet = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
  let wrong = true
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body)
    const primary = new URL(url).host === 'api.devnet.solana.com'
    log.push([primary, method])
    if (primary && log.length === 1) return new Response(null, { status: 429 })
    if (primary && method === 'sendTransaction') return new Response(null, { status: 429 })
    return Response.json({
      id: 1,
      jsonrpc: '2.0',
      result: method === 'getGenesisHash' ? (wrong ? 'other' : devnet) : primary ? 7 : 9,
    })
  })
  assert.equal(await rpc('getBlockHeight'), 7)
  assert.deepEqual(log, [
    [true, 'getBlockHeight'],
    [false, 'getGenesisHash'],
    [true, 'getBlockHeight'],
  ])
  log.length = 0
  wrong = false
  assert.equal(await rpc('getBlockHeight'), 9)
  assert.deepEqual(log, [
    [true, 'getBlockHeight'],
    [false, 'getGenesisHash'],
    [false, 'getBlockHeight'],
  ])
  log.length = 0
  await assert.rejects(rpc('sendTransaction', ['test']), /429/)
  assert.deepEqual(log, [[true, 'sendTransaction']])
})

test('Hosted manual redirect rejection, full devnet failover and sealed profile with all three links', async (t) => {
  const url = link(Keypair.generate().publicKey.toBytes())
  const data = Buffer.concat([Buffer.from([1]), Buffer.alloc(header - 1), pack(p)])
  const log = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body)
    assert.equal(init.redirect, 'manual')
    const host = new URL(url).host
    log.push([host, method])
    if (host === 'first.test')
      return new Response(null, { status: 302, headers: { location: 'https://different.test/' } })
    return Response.json({
      jsonrpc: '2.0',
      id: 1,
      result:
        method === 'getGenesisHash'
          ? 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
          : {
              value: {
                owner: 'recr1L3PCGKLbckBqMNcJhuuyU1zgo8nBhfLVsJNwr5',
                data: [data.toString('base64'), 'base64'],
                executable: false,
              },
            },
    })
  })
  const get = (method = 'GET') =>
    tokenMetadata(new Request(url, { method }), ['https://first.test', 'https://second.test'])
  const r = await get()
  assert.equal(r.status, 200)
  assert.deepEqual(log, [
    ['first.test', 'getGenesisHash'],
    ['second.test', 'getGenesisHash'],
    ['second.test', 'getAccountInfo'],
  ])
  const j = await r.json()
  assert.deepEqual(j.extensions, {
    website: 'https://example.org/',
    twitter: 'https://x.com/example',
    telegram: 'https://t.me/example',
  })
  assert.equal(j.telegram, j.extensions.telegram)
  assert.equal(j.image, undefined)
  const h = await get('HEAD')
  assert.equal(h.status, 200)
  assert.equal(await h.text(), '')
  assert.equal(log.length, 6)
})
