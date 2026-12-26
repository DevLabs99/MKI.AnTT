import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js'
import { archive, openArchive, makeProject } from '../src/workspace.ts'
import { reference, terms, validateReport, shareParams, manifestId } from '../src/genesis.ts'
import { nativeResult } from '../src/native-build.ts'
import { postcondition } from '../src/settlement-client.ts'
import { changes, poolSnapshot, decodePool, inspectProgram, replaySnapshot } from '../src/chain.ts'
import { review, execute } from '../src/deployment.ts'
import { checkRegistry, publishRecord } from '../src/guard-client.ts'
import { u64 } from '../src/guards.ts'
import { compileSettlement } from '../scripts/genesis-compile.mjs'
import { trace } from '../lab/genesis.mjs'
import { cluster, key, wallet } from './devnet-vm.mjs'
const read = (k) => JSON.parse(readFileSync(k))
test('strict order inputs and exact integer rounding at u64 boundaries', () => {
  for (const field of Object.keys(reference))
    for (const value of ['', '1e2', '-1', '01', ' 5', '1.0', 5, null, String(u64 + 1n)])
      assert.throws(() => terms({ ...reference, [field]: value }))
  for (const patch of [{ tolerance: '10000' }, { cap: '9999' }, { quote: '0' }, { bad: '0' }])
    assert.throws(() => terms({ ...reference, ...patch }))
  for (const q of [1n, 9999n, 10000n, 10001n, u64])
    for (const n of [0n, 1n, 50n, 9999n]) {
      const target = q - (q * n) / 10000n
      const x = terms({ quote: String(q), tolerance: String(n), cap: String(q), received: String(target) })
      assert.equal(x.minimum, target)
      assert(x.pass)
    }
  const p = key().publicKey
  const ix = postcondition(
    p,
    { ...reference, quote: '10001' },
    { trader: p, debit: p, credit: p, fromMint: p, toMint: p, beforeIn: 123n, beforeOut: 5n },
  )
  assert.equal(ix.data.length, 73)
  assert.equal(ix.data[0], 5)
  assert.deepEqual(
    Array.from({ length: 9 }, (_, i) => ix.data.readBigUInt64LE(1 + i * 8)),
    [123n, 5n, 10001n, 50n, 9951n, 1n, 1n, 0n, 50n],
  )
})
test('signed SPL settlement, rejection, rollback and maximum values', async () => {
  const b = await compileSettlement()
  for (const p of [reference, { ...reference, received: '9949' }]) {
    const cases = trace(p, b)
    assert.equal(cases.length, 8)
    assert.equal(cases[0].code, terms(p).pass ? 0 : 7108)
    assert(cases.slice(2).every((c) => c.code && c.input === '0' && c.output === '0'))
  }
  const large = { quote: String(u64), received: String(u64), cap: String(u64), tolerance: '0' }
  assert.equal(trace(large, await compileSettlement(large))[0].output, String(u64))
})
test('receipts bind order, binary, proofs, trace outcomes and the share ID', async () => {
  const b = await compileSettlement()
  for (const r of read('src/settlements.json')) {
    await validateReport(r.order, b, r)
    assert(shareParams(r.order, r.id).endsWith(r.id))
    await assert.rejects(validateReport({ ...r.order, received: '1' }, b, r))
    await assert.rejects(validateReport(r.order, b, { ...r, id: '0'.repeat(64) }))
    for (const mutate of [
      (v) => (v.cases[2].output = '10'),
      (v) => (v.cases[2].code = 0),
      (v) => (v.commitments.proof = 'a'.repeat(64)),
      (v) => (v.tools.lean = 'other'),
    ]) {
      const { id, ...body } = structuredClone(r)
      mutate(body)
      await assert.rejects(validateReport(r.order, b, { ...body, id: await manifestId(body) }))
    }
  }
})
for (const [id, source] of Object.entries(read('src/templates.json')))
  test(id + ' ZIP, source binding, execution and rejection on LiteSVM', async () => {
    const files = Object.fromEntries(
      Object.entries(source).map(([path, text]) => {
        assert.equal(readFileSync('samples/' + id + '/' + path, 'utf8'), text)
        return [path, Buffer.from(text)]
      }),
    )
    const imported = openArchive(id, archive(makeProject(id, files, undefined, true)), true)
    const build = read('public/builds/' + id + '.json')
    const b = await nativeResult(imported.files, build)
    await assert.rejects(nativeResult({ ...files, 'src/lib.rs': new Uint8Array(1) }, build))
    await assert.rejects(nativeResult(files, { ...build, hash: '0'.repeat(64) }))
    const payer = key(),
      rpc = cluster(payer)
    const programId =
      id === 'rust' ? key().publicKey : new PublicKey('Fg6PaFpoGXkYsidMpWxTWqkZ7FEfcYkgMQHGXSyq8dpe')
    rpc.vm.addProgram(programId.toBase58(), b.so)
    async function send(received, authority = payer.publicKey) {
      const body = Buffer.alloc(16)
      body.writeBigUInt64LE(9950n)
      body.writeBigUInt64LE(received, 8)
      const data =
        id === 'anchor'
          ? Buffer.concat([createHash('sha256').update('global:settle').digest().subarray(0, 8), body])
          : body
      const tx = new Transaction({
        feePayer: payer.publicKey,
        recentBlockhash: (await rpc.getLatestBlockhash()).blockhash,
      })
      tx.add(
        new TransactionInstruction({
          programId,
          data,
          keys: [{ pubkey: authority, isSigner: authority.equals(payer.publicKey), isWritable: false }],
        }),
      )
      tx.sign(payer)
      return rpc.sendRawTransaction(tx.serialize())
    }
    await send(9950n)
    await assert.rejects(send(9949n), /6000|0x1770/)
    await assert.rejects(send(9950n, key().publicKey))
  })
test('Meteora account snapshots reproduce both pool formats and reject inconsistent reserves', async () => {
  for (const s of read('src/pools.json')) {
    const value = s.accounts.map((a) => ({
      ...a,
      owner: new PublicKey(a.owner),
      data: Buffer.from(a.base64, 'base64'),
    }))
    const context = { slot: s.slot }
    const rpc = {
      getGenesisHash: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
      getAccountInfoAndContext: async () => ({ context, value: value[0] }),
      getMultipleAccountsInfoAndContext: async (keys) => {
        assert.deepEqual(
          keys.map((k) => k.toBase58()),
          [s.address, ...s.legs.map((l) => l.vault), ...s.legs.map((l) => l.mint)],
        )
        return { context, value }
      },
    }
    assert.deepEqual(await poolSnapshot(s.address, rpc), s)
    value[1].data[0] ^= 1
    await assert.rejects(poolSnapshot(s.address, rpc))
    value[0].data[0] ^= 1
    assert.throws(() => decodePool(value[0]))
  }
})
test('devnet deployment, registration and monitoring use the same commitments', async () => {
  const auth = key(),
    rpc = cluster(auth),
    b = await compileSettlement()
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
  const program = new PublicKey(v.program)
  const base = await inspectProgram(v.program, 'devnet', rpc)
  assert.equal(base.receipt, null)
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
  assert(current.receipt.bytesMatch && current.receipt.authorityMatches)
  assert.equal((await checkRegistry(rpc, program, b)).record, current.receipt.address)
  assert.deepEqual(changes(current, { ...current, authority: null, slot: '99', hash: 'other' }), [
    'slot',
    'authority',
    'hash',
  ])
  assert.throws(() => changes(current, { ...current, network: 'mainnet' }))
  await assert.rejects(inspectProgram(v.program, 'mainnet', rpc), /cluster/)
  await assert.rejects(
    replaySnapshot({ network: 'devnet', unsigned: t.serialize().toString('base64') }, rpc),
    /unsigned/,
  )
})
