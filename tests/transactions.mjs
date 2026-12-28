import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Keypair, Transaction, PublicKey, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import { getBase58Decoder } from '@solana/kit'
import {
  build,
  defaultPools,
  price,
  compare,
  devnetQuote,
  discover,
  compose,
  assess,
  USDC,
  WSOL,
} from '../src/transactions.ts'
import { reviewSwap, simulateSwap, inspectSwap, verifyAndExecute } from '../src/transaction-sdk.ts'
import { digest } from '../src/engine.ts'
import { genesis } from '../src/deployment.ts'
import { programData } from '../src/guard-client.ts'
import { guardAddress as program, actor } from '../src/execution.ts'
import captured from './fixtures/devnet-swap.json' with { type: 'json' }
const { snapshot } = captured
const so = fs.readFileSync('public/builds/transaction-guard.so')
const order = { pool: defaultPools[1], side: 'AtoB', amount: '1000000', tolerance: '50', mode: 'in' }
const policy = {
  pools: defaultPools,
  mints: [WSOL, USDC],
  perTrade: '1000000',
  daily: '3000000',
  reserve: '5000000',
  maxSlippageBps: '50',
}
const q = await price(order, snapshot)
const state = { spent: 0n, beforeIn: 0n, beforeOut: 0n, createIn: true, createOut: true }
test('release metadata binds the two model sources and the deployed image', async () => {
  const sources = Object.fromEntries(
    ['lean', 'antt'].map((k) => [k, fs.readFileSync('proofs/transactions/Guard.' + k, 'utf8')]),
  )
  assert.equal(await digest(JSON.stringify(sources)), build.models)
  assert.equal(await digest(so), build.binary)
  assert.equal(so.length, build.bytes)
  assert.equal(build.target, 'sbpfv3-solana-solana')
  assert.equal(so.readUInt32LE(48), 3)
  assert(so.includes(Buffer.from(build.models, 'hex')))
})
test('witness and rounding agree with direct integer arithmetic for all 10,000 supported tolerances', () => {
  for (let i = 0n; i < 10000n; i++) {
    const out = BigInt(q.out),
      min = out - (out * i) / 10000n
    const v = assess(
      { ...q, minimum: String(min), request: { ...q.request, tolerance: String(i) } },
      { ...policy, maxSlippageBps: '9999' },
      0n,
    )
    assert.equal(v.floor, min)
    assert.equal(v.rem, (out * i) % 10000n)
  }
})
test('incompatible quotes, slippage, account substitution and forged swap bytes fail closed', async () => {
  assert.throws(() => compare([q, { ...q, to: WSOL }]), /same pair/)
  assert.throws(() => assess(q, { ...policy, maxSlippageBps: '49' }, 0n), /Slippage/)
  assert.throws(() => assess(q, { ...policy, mints: [WSOL] }, 0n), /approved/)
  assert.throws(() => assess(q, { ...policy, pools: [] }, 0n), /approved/)
  assert.throws(() => assess(q, { ...policy, perTrade: '999999' }, 0n), /per-trade/)
  assert.throws(() => assess(q, policy, 2000001n), /UTC/)
  assert.equal(assess(q, policy, 2000000n).cap, 1000000n)
  for (const mutate of [
    (r) => (r.instruction.accounts[2].address = actor),
    (r) => (r.instruction.program = program),
    (r) => (r.instruction.data = 'AA=='),
    (r) => (r.minimum = '1'),
  ]) {
    const bad = structuredClone(q)
    mutate(bad)
    assert.throws(() => compose(program, actor, bad, policy, state))
  }
  await assert.rejects(price({ ...order, mode: 'partial' }, snapshot), /exact/)
})
test('exact output ranks the lower debit cap first and rejects a cap one unit too small', async () => {
  const a = await price({ ...order, mode: 'out', amount: '10000' }, snapshot)
  const max = BigInt(a.input) + (BigInt(a.input) * 50n) / 10000n
  assert.equal(a.maximum, String(max))
  assert.equal(compare([{ ...a, maximum: String(max + 1n) }, a])[0], a)
  assert.throws(() => assess({ ...a, maximum: String(max - 1n) }, policy, 0n))
})
test('cluster, signature format and wallet consent are checked before a send', async () => {
  const bad = { getGenesisHash: async () => 'mainnet' }
  await assert.rejects(devnetQuote(order, actor, bad), /devnet/)
  await assert.rejects(discover(WSOL, USDC, bad), /devnet/)
  await assert.rejects(inspectSwap('not-a-signature'), /signature/)
  await assert.rejects(verifyAndExecute({ requireWalletApproval: false }), /approval/)
})
// The RPC below is an isolated test double backed by captured account bytes.
// Real instruction execution and return data are tested in transactions-native.
function fixture() {
  const k = Keypair.generate(),
    address = String(k.publicKey)
  const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
  const pd = programData(new PublicKey(program))
  const header = Buffer.alloc(36),
    data = Buffer.alloc(45)
  header.writeUInt32LE(2)
  header.set(pd.toBytes(), 4)
  data.writeUInt32LE(3)
  data.writeBigUInt64LE(123n, 4)
  const bytes = Buffer.concat([data, so])
  const stats = { sign: 0, send: 0, height: 1, slot: snapshot.slot, network: genesis }
  const wallet = {
    publicKey: k.publicKey,
    signTransaction: async (tx) => {
      stats.sign++
      tx.sign(k)
      return tx
    },
  }
  const intent = { wallet, order, program, policy, requireWalletApproval: true }
  const rpc = {
    getGenesisHash: async () => stats.network,
    getMultipleAccountsInfoAndContext: async (keys) => ({
      context: { slot: stats.slot },
      value: keys.map((k) => {
        const a = snapshot.records[String(k)]
        if (String(k) === address) return { lamports: 1e9 }
        if (String(k) === program) return { owner: loader, executable: true, data: header }
        if (k.equals(pd)) return { owner: loader, executable: false, data: bytes }
        return a ? { ...a, owner: new PublicKey(a.owner), data: Buffer.from(a.data, 'base64') } : null
      }),
    }),
    getBlockHeight: async () => stats.height,
    getLatestBlockhash: async () => ({ blockhash: genesis, lastValidBlockHeight: 100 }),
    getFeeForMessage: async () => ({ value: 5000 }),
    getMinimumBalanceForRentExemption: async () => 1000000,
    simulateTransaction: async (tx, opt) => {
      assert.equal(opt.sigVerify, false)
      const report = Buffer.alloc(32)
      report.writeBigUInt64LE(BigInt(q.input), 0)
      report.writeBigUInt64LE(BigInt(q.out), 8)
      const clock = Buffer.from(snapshot.records[String(SYSVAR_CLOCK_PUBKEY)].data, 'base64')
      report.writeBigUInt64LE(clock.readBigInt64LE(32) / 86400n, 16)
      report.writeBigUInt64LE(BigInt(q.input), 24)
      return {
        value: {
          err: null,
          returnData: { programId: program, data: [report.toString('base64'), 'base64'] },
        },
      }
    },
    sendRawTransaction: async (raw, opt) => {
      const t = Transaction.from(raw)
      assert(t.verifySignatures())
      assert.equal(opt.skipPreflight, false)
      stats.send++
      return getBase58Decoder().decode(t.signature)
    },
  }
  return { intent, rpc, stats, bytes, k }
}
test('no signature on review, save the public receipt before submission, never resubmit', async () => {
  const { intent, rpc, stats } = fixture()
  const review = await reviewSwap(intent, rpc)
  assert.equal(stats.sign, 0)
  assert.equal(review.summary.quote.out, q.out)
  let saved
  const result = await review.signAndSend((e) => {
    assert.equal(stats.send, 0)
    saved = e
  })
  assert.deepEqual(result, saved)
  assert.equal(stats.send, 1)
  assert.deepEqual(Object.keys(result), ['format', 'signature', 'snapshot'])
  await assert.rejects(
    review.signAndSend(() => {}),
    /already used/,
  )
})
test('wallet mutation, expiry, bytecode drift and network changes stop signing or submission', async () => {
  for (const attack of ['wallet', 'time', 'block', 'message', 'program', 'network', 'denied']) {
    const { intent, rpc, stats, bytes, k } = fixture()
    const review = await reviewSwap(intent, rpc)
    if (attack === 'wallet') intent.wallet.publicKey = Keypair.generate().publicKey
    if (attack === 'time') stats.slot += 151
    if (attack === 'block') stats.height = 100
    if (attack === 'program') bytes[50] ^= 1
    if (attack === 'network') stats.network = 'different'
    if (attack === 'message')
      intent.wallet.signTransaction = async (tx) => {
        tx.instructions.at(-1).data[0] = 13
        tx.sign(k)
        return tx
      }
    if (attack === 'denied')
      intent.wallet.signTransaction = async () => {
        throw Error('Declined')
      }
    await assert.rejects(review.signAndSend(() => {}))
    assert.equal(stats.send, 0)
  }
})
test('an unsuccessful simulation, false deltas and a low SOL reserve cannot advance to signing', async () => {
  for (const attack of ['failed', 'return', 'unfunded']) {
    const { rpc, intent, stats } = fixture()
    if (attack === 'unfunded') intent.policy = { ...policy, reserve: '1000000000' }
    else
      rpc.simulateTransaction = async () => ({
        value: {
          err: attack === 'failed' ? 'stale' : null,
          returnData: { programId: program, data: [Buffer.alloc(32).toString('base64'), 'base64'] },
        },
      })
    await assert.rejects(reviewSwap(intent, rpc))
    assert.equal(stats.sign, 0)
  }
})

test('a failed receipt write stops submission even when saved asynchronously', async () => {
  const { intent, rpc, stats } = fixture()
  const review = await reviewSwap(intent, rpc)
  await assert.rejects(
    review.signAndSend(async () => {
      await Promise.resolve()
      throw Error('storage failed')
    }),
    /storage failed/,
  )
  assert.equal(stats.sign, 1)
  assert.equal(stats.send, 0)
})

test('agent simulation returns a public review only and enforces the same limits', async () => {
  const { intent, rpc, stats, k } = fixture()
  const probe = { program, order, policy }
  const preview = await simulateSwap(probe, String(k.publicKey), rpc)
  assert.deepEqual(preview, (await reviewSwap(intent, rpc)).summary)
  assert(!('signAndSend' in preview))
  await assert.rejects(
    simulateSwap({ ...probe, policy: { ...policy, perTrade: '1' } }, String(k.publicKey), rpc),
    /per-trade/,
  )
  assert.equal(stats.send, 0)
  assert.equal(stats.sign, 0)
})
