// Offline only. Neither the browser nor the server can reach a real provider.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Keypair, SystemProgram, VersionedTransaction } from '@solana/web3.js'
import { launchRpc } from '../src/launch/gateway.ts'
import { launchClient } from '../src/launch/client.ts'
import { instructions, message } from '../src/launch/venue.ts'
import { defaults } from '../src/launch/policy.ts'
import { networks } from '../src/launch/networks.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }

const origin = 'https://mki-antt.network',
  gateway = origin + '/api/launch-rpc'
const endpoint = 'https://mainnet.helius-rpc.com/?api-key=offline-secret'
const response = (result, id = 1) => Response.json({ jsonrpc: '2.0', id, result })
const request = (method, params = [], headers = {}, url = gateway, extra = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params, ...extra }),
  })
const opts = { encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: false, maxRetries: 0 }
const wire = (tx) => Buffer.from(tx.serialize()).toString('base64')
const send = (tx, options = opts) => launchRpc(request('sendTransaction', [wire(tx), options]), endpoint)
function browser(t) {
  globalThis.window = { location: { origin, hash: '#launch/mainnet' } }
  t.after(() => delete globalThis.window)
  return launchClient('mainnet')
}

test('Primary outage promotes only verified, same-origin mainnet. Signed requests never fail over or replay', async (t) => {
  const c = browser(t)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body)
    calls.push([url, method])
    if (url === gateway && method === 'getGenesisHash') return response(pins.genesis)
    return new Response(null, { status: 403 })
  })
  await assert.rejects(c.rpc('sendTransaction', ['test', opts]))
  await assert.rejects(c.rpc('simulateTransaction', ['test', { sigVerify: true }]))
  assert.equal(calls.length, 2)
  assert.equal(c.usingBackup, false)
  await c.cluster()
  assert.equal(c.usingBackup, true)
  await assert.rejects(c.rpc('sendTransaction', ['test', opts]))
  assert.deepEqual(calls, [
    [networks.mainnet.url, 'sendTransaction'],
    [networks.mainnet.url, 'simulateTransaction'],
    [networks.mainnet.url, 'getGenesisHash'],
    [gateway, 'getGenesisHash'],
    [gateway, 'sendTransaction'],
  ])
})
test('Wrong primary or backup genesis cannot authorize a fallback', async (t) => {
  const c = browser(t)
  const calls = []
  let down = false
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url)
    if (down && url === networks.mainnet.url) throw Error('Unavailable')
    return response(networks.devnet.genesis)
  })
  await assert.rejects(c.cluster(), /Wrong network/)
  down = true
  await assert.rejects(c.cluster(), /network could not be verified/)
  assert.equal(c.usingBackup, false)
  assert.deepEqual(calls, [networks.mainnet.url, networks.mainnet.url, gateway])
})

test('Reject foreign origins, unsupported methods, option injection, oversized bodies and general transfers before RPC', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    throw Error('No upstream expected')
  })
  const actor = Keypair.generate()
  const tx = message(
    String(actor.publicKey),
    [
      SystemProgram.transfer({
        fromPubkey: actor.publicKey,
        toPubkey: Keypair.generate().publicKey,
        lamports: 1,
      }),
    ],
    pins.program,
  )
  tx.sign([actor])
  for (const req of [
    request('getGenesisHash', [], { origin: 'https://other.example' }),
    request('getGenesisHash', [], { 'sec-fetch-site': 'cross-site' }),
    request('getGenesisHash', [], {}, gateway + '?url=test'),
    request('getGenesisHash', [], {}, gateway, { endpoint: 'https://example.org' }),
    request('getGenesisHash', [], { 'content-type': 'text/plain' }),
    request('getProgramAccounts', [pins.program]),
    request('getMultipleAccounts', [Array(11).fill(pins.program), { encoding: 'base64' }]),
    request('getAccountInfo', [pins.buffer, { encoding: 'base64', commitment: 'processed' }]),
    request('getTransaction', ['a'.repeat(9000)]),
    request('sendTransaction', [wire(tx), opts]),
    request('getFeeForMessage', [
      Buffer.from(tx.message.serialize()).toString('base64'),
      { commitment: 'confirmed' },
    ]),
    request('simulateTransaction', [
      wire(tx),
      {
        encoding: 'base64',
        sigVerify: false,
        commitment: 'confirmed',
        accounts: { encoding: 'base64', addresses: Array(5).fill(pins.program) },
      },
    ]),
  ]) {
    const r = await launchRpc(req, endpoint)
    assert(r.status >= 400 && r.status < 500)
    assert.equal(r.headers.get('access-control-allow-origin'), null)
  }
  for (const target of [
    'https://other.example',
    'http://mainnet.helius-rpc.com',
    'https://mainnet.helius-rpc.com.example',
    undefined,
  ])
    assert.equal((await launchRpc(request('getGenesisHash'), target)).status, 503)
  assert.equal(calls, 0)
})
test('Relay verifies all signatures and exact MKI setup, pins preflight, sanitizes errors and never automatically resends', async (t) => {
  const actor = Keypair.generate(),
    cfg = Keypair.generate()
  const { ixs } = await instructions(
    { ...defaults, reserve: '237' },
    String(actor.publicKey),
    String(cfg.publicKey),
    String(Keypair.generate().publicKey),
    'mainnet',
    true,
  )
  const { ComputeBudgetProgram } = await import('@solana/web3.js')
  const setup = [ixs[0], ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 }), ixs[1]]
  const build = () => message(String(actor.publicKey), setup, pins.program)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, endpoint)
    assert.equal(init.redirect, 'manual')
    assert.deepEqual(Object.keys(init.headers), ['content-type'])
    const { method, params } = JSON.parse(init.body)
    calls.push(method)
    if (method === 'getGenesisHash') return response(pins.genesis)
    assert.deepEqual(params, [wire(tx), opts])
    return Response.json({ id: 1, jsonrpc: '2.0', error: { message: endpoint, code: -32002 } })
  })
  const tx = build()
  assert.equal((await send(tx)).status, 400)
  tx.sign([actor])
  assert.equal((await send(tx)).status, 400)
  tx.sign([cfg])
  tx.signatures[1][0] ^= 1
  assert.equal((await send(tx)).status, 400)
  tx.signatures[1][0] ^= 1
  for (const delta of [{ maxRetries: 1 }, { skipPreflight: true }, { preflightCommitment: 'processed' }])
    assert.equal((await send(tx, { ...opts, ...delta })).status, 400)
  const bad = VersionedTransaction.deserialize(tx.serialize())
  bad.message.compiledInstructions[2].data[226] ^= 1
  bad.sign([actor, cfg])
  assert.equal((await send(bad)).status, 400)
  assert.deepEqual(calls, [])
  const r = await send(tx)
  assert.equal(r.status, 200)
  const error = await r.json()
  assert.equal(error.error.code, -32000)
  assert.doesNotMatch(JSON.stringify(error), /offline-secret|helius-rpc/)
  assert.deepEqual(calls, ['getGenesisHash', 'sendTransaction'])
})
test('Wrong upstream cluster, redirects or timeouts cannot leak provider details. Per-worker limits bound reads', async (t) => {
  const target = endpoint + '2'
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    if (calls === 1) return response('wrong')
    if (calls === 2) return Response.redirect('https://example.org')
    throw Error(target)
  })
  for (let i = 0; i < 3; i++) {
    const r = await launchRpc(request('getBalance', [pins.program]), target)
    assert.equal(r.status, 503)
    assert.equal(await r.text(), '')
  }
  assert.equal(calls, 3)
  for (let i = 0; i < 180; i++)
    await launchRpc(request('forbidden', [], { 'cf-connecting-ip': '192.0.2.10' }), target)
  assert.equal(
    (await launchRpc(request('getGenesisHash', [], { 'cf-connecting-ip': '192.0.2.10' }), target)).status,
    429,
  )
  assert.equal(calls, 3)
})
