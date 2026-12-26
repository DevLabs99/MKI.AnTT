import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PublicKey, Transaction } from '@solana/web3.js'
import { cluster, key, wallet } from './devnet-vm.mjs'
import {
  certificate,
  checkCertificate,
  generate,
  preset,
  policy,
  matchEvidence,
  u64,
} from '../src/guards.ts'
import {
  guardClient,
  checkRegistry,
  publishRecord,
  recordAddress,
  decodeRecord,
} from '../src/guard-client.ts'
import { execute, review } from '../src/deployment.ts'
import { compileGuard } from '../scripts/guard-build.mjs'
import { pilot } from '../scripts/guard-pilot.mjs'
import { exercise } from '../lab/guard-run.mjs'

test('canonical numeric inputs only, including boundary policy rates', () => {
  for (const delta of [
    { creatorBps: '10001' },
    { creatorBps: '001' },
    { limit: '100' },
    { limit: String(u64 + 1n) },
    { total: '0' },
    { total: '1000001' },
    { limit: '1; abort()' },
    { total: 3 },
    { unknown: true },
  ])
    assert.throws(() => policy({ ...preset, ...delta }))
  for (const rate of [0n, 1n, 2500n, 3333n, 5000n, 9999n, 10000n]) {
    const p = { ...preset, creatorBps: String(rate), limit: String(u64) }
    const src = generate(p)
    assert.ok(src.program.includes('const RATE: u64 = ' + rate + ';'))
    for (const language of ['lean', 'antt']) assert.ok(src.proofs[language].includes('r * ' + rate))
    for (const n of [1n, 2n, 9999n, 10000n, 10001n, u64 - 1n, u64]) {
      const w = certificate(n, rate)
      assert.ok(checkCertificate(p, w))
      assert.equal(w[1], (n * rate) / 10000n)
      for (let i = 0; i < 7; i++) {
        const broken = [...w]
        broken[i]++
        assert.equal(checkCertificate(p, broken), false)
      }
    }
  }
})
test('computed artifact, authority checks, rent and negative cases match the evidence', async () => {
  const b = await compileGuard()
  const e = JSON.parse(readFileSync(new URL('../src/guard-record.json', import.meta.url)))
  const actual = exercise(preset, b)
  matchEvidence(preset, b, e)
  assert.deepEqual(actual.cases, e.cases)
  assert.deepEqual(actual.deltas, ['50', '51'])
  for (const edit of [
    (r) => r.cases.pop(),
    (r) => (r.cases[1].code = 0),
    (r) => (r.cases[0].cu = -1),
    (r) => (r.commitments.binary = 'fake'),
    (r) => (r.native.lean = 'other'),
    (r) => (r.words[4] = '0'),
  ]) {
    const altered = structuredClone(e)
    edit(altered)
    assert.throws(() => matchEvidence(preset, b, altered))
  }
})
test('loader deploy, registration, atomic payout, upgrades and stale records', async () => {
  const auth = key(),
    other = key(),
    rpc = cluster(auth, other),
    b = await compileGuard()
  const w = wallet(auth)
  const load = async (mode, target = '', build = b) =>
    execute(
      rpc,
      w,
      build.build,
      await review(rpc, auth.publicKey, build.build, { mode, target, extra: mode === 'deploy' ? 4096 : 0 }),
      () => {},
      () => {},
    )
  const { verified } = await load('deploy')
  const program = new PublicKey(verified.program)
  const reg = (signer, id = BigInt(verified.deployedSlot)) =>
    publishRecord(program, program, signer.publicKey, id, BigInt(b.build.so.length), b.commitments)
  const send = async (k, ix) => {
    const t = new Transaction({
      feePayer: k.publicKey,
      recentBlockhash: (await rpc.getLatestBlockhash()).blockhash,
    }).add(ix)
    t.sign(k)
    return rpc.sendRawTransaction(t.serialize())
  }
  await assert.rejects(checkRegistry(rpc, program, b), /No release record/)
  await assert.rejects(send(other, reg(other)), /0x1b68|7016/)
  await assert.rejects(send(auth, reg(auth, 5n)), /0x1b67|7015/)
  const p = await pilot(rpc, auth, program, b)
  assert.deepEqual(
    p.receipts.map((x) => x.label),
    ['Register', 'Payout and refund'],
  )
  assert.ok(p.receipts.every((x) => x.bytes > 0 && x.bytes <= 1232))
  assert.equal(p.registry.bytes, 232)
  assert.equal(p.registry.publisher, auth.publicKey.toBase58())
  await assert.rejects(send(auth, reg(auth)), /SVM/)
  const address = recordAddress(program, program, BigInt(verified.deployedSlot))
  const bytes = (await rpc.getAccountInfo(address)).data
  assert.deepEqual(decodeRecord(bytes).hashes, b.commitments)
  assert.throws(() => decodeRecord(bytes.subarray(0, 224)))
  for (const field of ['proof', 'specification', 'compiler', 'binary'])
    await assert.rejects(
      checkRegistry(rpc, program, { ...b, commitments: { ...b.commitments, [field]: '00'.repeat(32) } }),
      /commitments differ/,
    )
  await assert.rejects(
    checkRegistry({ ...rpc, getGenesisHash: async () => 'wrong cluster' }, program, b),
    /Devnet/,
  )
  const client = guardClient(program, auth.publicKey, other.publicKey, key().publicKey)
  await send(auth, client.open())
  const later = await load('upgrade', verified.program)
  assert.notEqual(later.verified.deployedSlot, verified.deployedSlot)
  await assert.rejects(checkRegistry(rpc, program, b), /No release record/)
  await send(auth, reg(auth, BigInt(later.verified.deployedSlot)))
  const current = await checkRegistry(rpc, program, b)
  assert.notEqual(current.record, p.registry.record)
  await assert.rejects(send(auth, client.pay(b.words.map(BigInt))), /0x1b63|7011/)
  const changed = await compileGuard({ ...preset, creatorBps: '3333' })
  await load('upgrade', verified.program, changed)
  // A vault created under the old policy cannot pay under a new rate.
  await assert.rejects(send(auth, client.pay(changed.words.map(BigInt))), /0x1b62|7010/)
  await send(auth, client.close())
  assert.equal(await rpc.getAccountInfo(client.vault), null)
  await assert.rejects(checkRegistry(rpc, program, b), /bytes differ/)
  await assert.rejects(checkRegistry(rpc, program, changed), /No release record/)
})
