// Native execution of the generated sBPF. Fixed keys are exclusively for
// in-memory regression fixtures. No RPC, persisted keypairs or wallet access.
import { LiteSVM, FailedTransactionMetadata } from 'litesvm'
import { getTransactionDecoder } from '@solana/kit'
import { Keypair, Transaction, SystemProgram } from '@solana/web3.js'
import assert from 'node:assert/strict'
import { guardClient } from '../src/guard-client.ts'
import { certificate, u64 } from '../src/guards.ts'
import { checker } from './prove.mjs'
export function exercise(plan, b) {
  const key = (n) => Keypair.fromSeed(Buffer.alloc(32, n))
  const payer = key(21),
    authority = key(22),
    creator = key(23).publicKey,
    treasury = key(24).publicKey
  const outsider = key(25),
    program = key(26).publicKey
  const vm = new LiteSVM(),
    cases = []
  const client = guardClient(program, authority.publicKey, creator, treasury)
  const addr = (k) => k.toBase58()
  vm.addProgram(addr(program), b.build.so)
  for (const k of [payer.publicKey, authority.publicKey, creator, treasury, outsider.publicKey])
    vm.airdrop(addr(k), 50000000n)
  const tracked = [creator, treasury, client.vault, outsider.publicKey]
  function state() {
    return tracked.map((k) => vm.getAccount(addr(k)))
  }
  const tx = (label, ix, code = 0, sign = authority) => {
    const before = state()
    vm.expireBlockhash()
    const t = new Transaction({ feePayer: payer.publicKey, recentBlockhash: vm.latestBlockhash() }).add(ix)
    t.sign(payer, ...(sign ? [sign] : []))
    const raw = t.serialize(),
      wire = getTransactionDecoder().decode(raw)
    const sim = vm.simulateTransaction(wire),
      sent = vm.sendTransaction(wire)
    const failed = sent instanceof FailedTransactionMetadata,
      meta = failed ? sent.meta() : sent
    const observed = failed ? sent.err().err?.()?.code : 0
    assert.equal(failed, code !== 0, label + ' ' + meta.logs().join(' '))
    assert.equal(observed, code, label + ' ' + meta.logs().join(' '))
    assert.equal(sim instanceof FailedTransactionMetadata, failed)
    assert.equal(sim.meta().computeUnitsConsumed(), meta.computeUnitsConsumed())
    if (failed) assert.deepEqual(state(), before, label + ' changed business accounts')
    cases.push({ label, code: observed ?? -1, cu: Number(meta.computeUnitsConsumed()), bytes: raw.length })
  }
  tx('Create policy vault', client.open())
  const storage = { vault: state()[2].data.length, record: 232 }
  const words = b.words.map(BigInt),
    n = words[0],
    r = BigInt(plan.creatorBps),
    limit = BigInt(plan.limit)
  tx('Preserve vault rent', client.pay(words), 7011)
  tx(
    'Fund test vault',
    SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: client.vault, lamports: n * 2n }),
  )
  const wrong = client.pay(words)
  wrong.keys[0].pubkey = outsider.publicKey
  tx('Wrong signer', wrong, 2008, outsider)
  const unsigned = client.pay(words)
  unsigned.keys[0].isSigner = false
  tx('Missing signature', unsigned, 2002, null)
  tx('Swapped recipients', guardClient(program, authority.publicKey, treasury, creator).pay(words), 7008)
  tx(
    'Redirect creator',
    guardClient(program, authority.publicKey, outsider.publicKey, treasury).pay(words),
    7008,
  )
  const other = words[1] === n ? n - 1n : words[1] + 1n
  tx('Incorrect rounding', client.pay([n, other, n - other, ...words.slice(3)]), 7006)
  tx('Unbalanced payout', client.pay([n, words[1], words[2] + 1n, ...words.slice(3)]), 7003)
  tx('Zero payout', client.pay(Array(7).fill(0n)), 7002)
  if (limit < u64) tx('Over allocation cap', client.check(certificate(limit + 1n, r)), 7002)
  for (let i = 3; i < 7; i++) {
    const invalid = [...words]
    invalid[i] += 1n
    tx('Wrong witness ' + ['q', 'r', 'w', 's'][i - 3], client.pay(invalid), i < 5 ? 7004 : 7005)
  }
  tx('Largest allowed certificate', client.check(certificate(limit, r)))
  tx('Malformed certificate', client.check(words.slice(1)), 101)
  const before = state()
  tx('Guarded payout', client.pay(words))
  const after = state()
  const deltas = [0, 1].map((i) => String(after[i].lamports - before[i].lamports))
  assert.deepEqual(deltas, b.words.slice(1, 3))
  assert.equal(before[2].lamports - after[2].lamports, n)
  assert.equal(Buffer.from(after[2].data).readBigUInt64LE(120), 1n)
  tx('Repeated sequence', client.pay(words), 7009)
  tx('Next sequence', client.pay(words, 1n))
  tx('Close test vault', client.close())
  assert.ok(!state()[2].exists || !state()[2].lamports)
  return { cases, deltas, storage }
}

export async function nativeGuard(plan, b) {
  const native = {}
  for (const mode of ['lean', 'antt']) {
    const r = await checker(mode, b.proofs[mode])
    if (!r.pass || r.exitCode !== 0) throw Error(mode + ' failed. ' + r.log.slice(-600))
    native[mode] = r.version
  }
  return {
    format: 'mki.guard-evidence/1',
    plan,
    commitments: b.commitments,
    lock: b.lock.checksum,
    words: b.words,
    native,
    ...exercise(plan, b),
  }
}
