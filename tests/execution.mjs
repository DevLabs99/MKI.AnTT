import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PublicKey, Transaction } from '@solana/web3.js'
import records from '../src/execution-records.json' with { type: 'json' }
import {
  actor,
  guardAddress,
  checkReport,
  parseRequest,
  routeAddress,
  composeExecution,
} from '../src/execution.ts'
import { quote, capture } from '../src/market.mjs'
import { certificate, u64 } from '../src/guards.ts'
import { digest } from '../src/engine.ts'
import { compileGuard } from '../lab/execution.mjs'
import { cluster, key, wallet } from './devnet-vm.mjs'
import { review, execute } from '../src/deployment.ts'
import { inspectProgram, changes } from '../src/chain.ts'
import { checkRegistry, publishRecord } from '../src/guard-client.ts'
test('20,000 exact integer boundaries including u64, fractional discounts and 1-unit trades', () => {
  for (let i = 0n; i < 10000n; i++) {
    for (const n of [i + 1n, u64 - i]) {
      const [, discount, minimum] = certificate(n, i)
      assert.equal(discount, (n * i) / 10000n)
      assert.equal(minimum, n - discount)
      assert(minimum > 0n && minimum <= n)
      assert((minimum - 1n) * 10000n < n * (10000n - i))
    }
  }
})
test('only explicit, canonical exact-input plans are admitted', async () => {
  const order = records[0].request
  for (const change of [
    { side: 'AtoC' },
    { side: ['BtoA'] },
    { amount: '0' },
    { amount: '1.5' },
    { amount: 10 },
    { pool: 'x' },
    { amount: String(u64) },
    { tolerance: '10000' },
    { tolerance: '-1' },
    { rpc: 'file:' },
    { elf: 'test' },
  ])
    assert.throws(() => parseRequest({ ...order, ...change }))
  await assert.rejects(capture(order, true, { getGenesisHash: async () => 'other' }), /mainnet/)
})
for (const r of records) {
  const { request, snapshot } = r
  test(r.q.venue + ' rebuild and mutation checks', async () => {
    const q = await quote(request, snapshot)
    const b = await compileGuard(request, q.out)
    await checkReport(r, request, q, b)
    for (const mutate of [
      (o) => (o.q.minimum = '1'),
      (o) => o.snapshot.slot++,
      (o) => (o.cases[0].output = '1'),
      (o) => (o.cases[2].code = 0),
      (o) => (o.cases[3].logs = []),
      (o) => (o.commitments.source = '0'.repeat(64)),
      (o) => (o.commitments.rehearsal = o.commitments.binary),
      (o) => (o.snapshot.deployment.hash = '0'.repeat(64)),
      (o) => (o.tools.lean = '4.0'),
      (o) => o.cases.pop(),
      (o) => (o.request.side = 'other'),
    ]) {
      const modified = structuredClone(r)
      mutate(modified)
      const { id, ...body } = modified
      modified.id = await digest(JSON.stringify(body))
      await assert.rejects(checkReport(modified, request, q, b))
    }
    const bad = structuredClone(snapshot)
    bad.records[q.to].owner = actor
    await assert.rejects(quote(request, bad))
    const a = {
      trader: new PublicKey(actor),
      debit: routeAddress(actor, q.from),
      credit: routeAddress(actor, q.to),
      fromMint: new PublicKey(q.from),
      toMint: new PublicKey(q.to),
      beforeIn: BigInt(request.amount),
      beforeOut: 0n,
    }
    const compose = (swap) => composeExecution(new PublicKey(guardAddress), request, swap, a)
    const [start, swap, end] = compose(q)
    assert.equal(start.data[0], 6)
    assert.equal(end.data[0], 5)
    assert.equal(swap.data.readBigUInt64LE(16), BigInt(q.minimum))
    assert.equal(end.data.readBigUInt64LE(33), BigInt(q.minimum))
    for (const index of [0, 8, 16, 24]) {
      const copy = structuredClone(q),
        data = Buffer.from(copy.instruction.data, 'base64')
      data[index] ^= 1
      copy.instruction.data = data.toString('base64')
      assert.throws(() => compose(copy))
    }
    const copy = structuredClone(q)
    copy.instruction.accounts[6].address = q.to === copy.instruction.accounts[6].address ? q.from : q.to
    assert.throws(() => compose(copy))
  })
}
test('a v2 guard deploys and commits all six hashes to a deployment-specific PDA', async () => {
  const r = records[1],
    auth = key(),
    rpc = cluster(auth),
    b = await compileGuard(r.request, r.q.out)
  b.commitments = r.commitments
  rpc.getAccountInfoAndContext = async (k) => ({
    value: await rpc.getAccountInfo(k),
    context: { slot: rpc.slot() },
  })
  const plan = await review(rpc, auth.publicKey, b.build, { mode: 'deploy', target: '', extra: 4096 })
  const { verified: v } = await execute(
    rpc,
    wallet(auth),
    b.build,
    plan,
    () => {},
    () => {},
  )
  const program = new PublicKey(v.program),
    base = await inspectProgram(v.program, 'devnet', rpc)
  const t = new Transaction({
    feePayer: auth.publicKey,
    recentBlockhash: (await rpc.getLatestBlockhash()).blockhash,
  })
  t.add(
    publishRecord(
      program,
      program,
      auth.publicKey,
      BigInt(v.deployedSlot),
      BigInt(b.build.so.length),
      b.commitments,
    ),
  )
  t.sign(auth)
  await rpc.sendRawTransaction(t.serialize())
  const current = await inspectProgram(v.program, 'devnet', rpc)
  assert.deepEqual(changes(base, current), ['receipt'])
  assert.deepEqual(current.receipt.hashes, r.commitments)
  assert.equal(current.receipt.version, 2)
  assert(current.receipt.bytesMatch && current.receipt.authorityMatches)
  assert.equal((await checkRegistry(rpc, program, b)).record, current.receipt.address)
  for (const field of Object.keys(r.commitments))
    await assert.rejects(
      checkRegistry(rpc, program, { ...b, commitments: { ...r.commitments, [field]: 'f'.repeat(64) } }),
    )
})
