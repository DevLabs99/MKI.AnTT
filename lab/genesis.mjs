import { LiteSVM, FailedTransactionMetadata } from 'litesvm'
import { getTransactionDecoder } from '@solana/kit'
import { Keypair, Transaction, TransactionInstruction } from '@solana/web3.js'
import assert from 'node:assert/strict'
import { expected, terms, sortedOrder, manifestId, validateReport } from '../src/genesis.ts'
import { u64 } from '../src/guards.ts'
import { postcondition, SPL } from '../src/settlement-client.ts'
import { checker } from './prove.mjs'
import { compileSettlement } from '../scripts/genesis-compile.mjs'

// These deterministic keys exist solely inside the in-memory test validator.
const key = (n) => Keypair.fromSeed(Buffer.alloc(32, n))
const pk = (n) => key(n).publicKey
const addr = (k) => k.toBase58()
const payer = key(70),
  maker = key(71),
  program = pk(72)
const [debit, credit, fromMint, toMint, poolIn, poolOut] = [73, 74, 75, 76, 77, 78].map(pk)
function transfer(from, to, signer, n) {
  const data = Buffer.alloc(9)
  data[0] = 3
  data.writeBigUInt64LE(n, 1)
  return new TransactionInstruction({
    programId: SPL,
    data,
    keys: [from, to, signer.publicKey].map((pubkey, i) => ({
      pubkey,
      isWritable: i < 2,
      isSigner: i === 2,
    })),
  })
}
export function trace(order, build) {
  const { minimum, received, cap } = terms(order)
  const vm = new LiteSVM().withLogBytesLimit(4096n)
  vm.addProgram(addr(program), build.build.so)
  vm.airdrop(addr(payer.publicKey), 100000000n)
  vm.airdrop(addr(maker.publicKey), 10000000n)
  function put(k, mint, owner, n) {
    const d = Buffer.alloc(165)
    d.set(mint.toBytes())
    d.set(owner.toBytes(), 32)
    d.writeBigUInt64LE(n, 64)
    d[108] = 1
    vm.setAccount({
      address: addr(k),
      lamports: 4000000n,
      programAddress: addr(SPL),
      data: d,
      space: 165n,
      executable: false,
    })
  }
  const read = (k) => Buffer.from(vm.getAccount(addr(k)).data).readBigUInt64LE(64)
  return expected(order).map(([name, code], i) => {
    const out = name === 'Balance decreases' ? 0n : i === 0 ? received : i === 2 ? minimum - 1n : minimum
    const cost = code === 7107 ? cap + 1n : 1n
    const beforeIn = u64,
      beforeOut = 0n
    put(debit, fromMint, payer.publicKey, beforeIn)
    put(credit, toMint, code === 7106 ? maker.publicKey : payer.publicKey, beforeOut)
    put(poolIn, fromMint, maker.publicKey, 0n)
    put(poolOut, toMint, maker.publicKey, u64)
    const tail = postcondition(program, order, {
      trader: payer.publicKey,
      debit,
      credit,
      fromMint,
      toMint: code === 7105 ? pk(79) : toMint,
      beforeIn,
      beforeOut: name === 'Balance decreases' ? out + 1n : 0n,
    })
    if (code === 7005) tail.data[65] ^= 1
    vm.expireBlockhash()
    const t = new Transaction({ feePayer: payer.publicKey, recentBlockhash: vm.latestBlockhash() }).add(
      transfer(debit, poolIn, payer, cost),
      transfer(poolOut, credit, maker, out),
      tail,
    )
    t.sign(payer, maker)
    const raw = t.serialize(),
      wire = getTransactionDecoder().decode(raw)
    const sim = vm.simulateTransaction(wire),
      sent = vm.sendTransaction(wire)
    const failed = sent instanceof FailedTransactionMetadata,
      meta = failed ? sent.meta() : sent
    assert.equal(failed ? sent.err().err?.()?.code : 0, code, name + ' ' + meta.logs().join(' '))
    assert.equal(sim instanceof FailedTransactionMetadata, failed)
    assert.equal(sim.meta().computeUnitsConsumed(), meta.computeUnitsConsumed())
    const input = beforeIn - read(debit),
      output = read(credit) - beforeOut
    assert.equal(input, failed ? 0n : cost)
    assert.equal(output, failed ? 0n : out)
    assert.equal(input, read(poolIn))
    assert.equal(output, u64 - read(poolOut))
    return {
      name,
      code,
      cu: Number(meta.computeUnitsConsumed()),
      bytes: raw.length,
      input: String(input),
      output: String(output),
      logs: meta.logs(),
    }
  })
}
export async function genesis(input) {
  const order = sortedOrder(input)
  terms(input)
  const b = await compileSettlement(order)
  const [lean, antt, cases] = await Promise.all([
    checker('lean', b.proofs.lean),
    checker('antt', b.proofs.antt),
    Promise.resolve().then(() => trace(order, b)),
  ])
  for (const proof of [lean, antt])
    if (!proof.pass || proof.exitCode !== 0) throw Error(proof.log.slice(-1900))
  const body = {
    format: 'mki.genesis/1',
    order,
    build: b.lock.checksum,
    commitments: b.commitments,
    words: b.words,
    tools: { lean: lean.version, antt: antt.version },
    cases,
    verdict: terms(order).pass ? 'pass' : 'blocked',
  }
  const report = { ...body, id: await manifestId(body) }
  await validateReport(order, b, report)
  return { report, b, logs: { lean: lean.log, antt: antt.log } }
}
