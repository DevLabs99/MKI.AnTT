import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import {
  defaults,
  shares,
  validate,
  compare,
  sol,
  modes,
  rehearse,
  supplies,
  reserves,
  sha,
  serialise,
} from '../src/launch/policy.ts'
import { PROGRAM, instructions, message, shape, walletAddress, DEVNET } from '../src/launch/venue.ts'
import { prepare, validateWallet, readiness, signSend, receipt } from '../src/launch/client.ts'
import build from '../src/launch/build.json' with { type: 'json' }
const key = () => Keypair.generate(),
  id = () => String(key().publicKey)
test('All percentages conserve net fees and floor the creator share', () => {
  const max = 2n ** 64n - 1n
  for (const net of [0n, 1n, 99n, 101n, 10000n, 10001n, 100000000n, max])
    for (let i = 0; i <= 100; i++) {
      const r = shares(net, i)
      assert.equal(r.creator + r.partner, net)
      const dust = net * BigInt(i) - r.creator * 100n
      assert(dust >= 0n && dust < 100n)
    }
  for (const n of [-1n, max + 1n]) assert.throws(() => shares(n, 1))
  assert.equal(sol(1n), '0.000000001')
})
test('One-lamport redistribution preserves the total and still rejects', () => {
  const r = rehearse(defaults, modes[1])
  assert.equal(r.actual.creator, 1999n)
  assert.equal(r.actual.partner, 8001n)
  assert.equal(r.passed, false)
  assert.equal(r.failures.length, 1)
  assert.match(r.failures[0], /short 1 lamport/)
  assert.equal(compare(defaults, { ...r.promised, creator: 0n }).length, 2)
})
test('Mutations block signing before RPC for all supported splits', async () => {
  for (const n of [0, 1, 20, 50, 99, 100]) {
    const s = { ...defaults, creatorPct: n }
    assert(rehearse(s, modes[0]).passed)
    for (const m of modes.slice(1)) {
      assert(!rehearse(s, m).passed)
      await assert.rejects(prepare(s, id(), m), /Reset/)
    }
  }
})
test('Strict model inputs and bounded metadata', () => {
  for (const patch of [
    { name: '  ' },
    { name: '🐧'.repeat(9) },
    { name: 'a\u0000' },
    { symbol: 'AA!' },
    { creatorPct: 1.5 },
    { creatorPct: 101 },
    { creatorPct: -1 },
    { creatorPct: NaN },
    { reserve: '1e1' },
    { supply: 2 },
    { uri: 'javascript:alert(1)' },
    { uri: 'https://s:e@example.org' },
    { partner: 'bad' },
  ])
    assert.throws(() => validate({ ...defaults, ...patch }))
  assert.throws(() => walletAddress('11111111111111111111111111111111'))
  assert.throws(() => walletAddress('11111111111111111111111111111111111111111111'))
})
test('All eight canonical profiles fit a single signed packet, even with full metadata', async () => {
  const unique = new Set()
  for (const supply of supplies)
    for (const reserve of reserves) {
      const s = {
        ...defaults,
        supply,
        reserve,
        name: 'A'.repeat(32),
        symbol: 'Q'.repeat(10),
        uri: 'https://example.com/'.padEnd(64, 'a'),
        partner: id(),
      }
      const actor = id(),
        cfg = id(),
        mint = id()
      const r = await instructions(s, actor, cfg, mint)
      const tx = message(actor, r.ixs, id())
      assert(tx.serialize().length <= 1232)
      assert.equal(tx.signatures.length, 3)
      assert.equal(String(r.ixs.at(-1).programId), PROGRAM)
      assert.equal(r.terms.threshold, BigInt(Number(reserve) * 1e9))
      const c = shape(s)
      assert.equal(c.creatorPermanentLockedLiquidityPercentage, 100)
      assert.equal(c.migrationOption, 1)
      assert.equal(c.curve.length, 1)
      unique.add(validate(s))
      const changed = await instructions({ ...s, creatorPct: 21 }, actor, cfg, mint)
      assert.notEqual(changed.hash, r.hash)
      assert.equal(r.hash, await sha(serialise(r.terms)))
    }
  assert.equal(unique.size, 8)
})
test('Verify the exact wallet message and require the right payer signature', async () => {
  const p = key(),
    actor = String(p.publicKey),
    wallet = { publicKey: p.publicKey }
  const { ixs } = await instructions(defaults, actor, id(), id()),
    tx = message(actor, ixs, id()),
    wire = Buffer.from(tx.serialize()).toString('base64')
  const plan = { actor, wire }
  await assert.rejects(validateWallet(wallet, plan, tx), /invalid/)
  tx.sign([p])
  await validateWallet(wallet, plan, tx)
  await assert.rejects(validateWallet({ publicKey: key().publicKey }, plan, tx), /changed/)
  const tampered = VersionedTransaction.deserialize(tx.serialize())
  tampered.message.compiledInstructions[4].data[2] = 100
  tampered.sign([p])
  await assert.rejects(validateWallet(wallet, plan, tampered), /changed/)
})
test('Refuse wrong genesis and missing programs before wallet or send', async () => {
  const fetch = globalThis.fetch,
    p = key(),
    actor = String(p.publicKey),
    methods = []
  try {
    let network = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.devnet.solana.com')
      const { method } = JSON.parse(options.body)
      methods.push(method)
      return Response.json({
        jsonrpc: '2.0',
        id: 1,
        result:
          method === 'getGenesisHash' ? network : { context: { slot: 123 }, value: Array(5).fill(null) },
      })
    }
    await assert.rejects(readiness(), /Wrong network/)
    await assert.rejects(prepare(defaults, actor), /Wrong network/)
    await assert.rejects(
      signSend(
        { actor },
        { publicKey: p.publicKey, signTransaction: () => assert.fail('sign called') },
        () => {},
      ),
      /Wrong network/,
    )
    await assert.rejects(receipt('foo'), /signature/)
    network = DEVNET
    await assert.rejects(readiness(), /Guard missing/)
    assert(!methods.includes('sendTransaction'))
  } finally {
    globalThis.fetch = fetch
  }
})
test('Rust guard includes the exact model digest and matches its release manifest', async () => {
  const sources = Object.fromEntries(
    ['lean', 'antt'].map((k) => [k, fs.readFileSync('proofs/launch/Rules.' + k, 'utf8')]),
  )
  const bin = fs.readFileSync('public/builds/launch-guard.so')
  assert.equal(await sha(JSON.stringify(sources)), build.models)
  assert(bin.includes(Buffer.from(build.models, 'hex')))
  assert.equal(await sha(bin), build.binary)
  assert.equal(bin.length, build.bytes)
  assert.equal(bin.readUInt32LE(48), 3)
  assert(!build.localDraft)
})
