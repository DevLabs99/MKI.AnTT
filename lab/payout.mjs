// Compile two local fixtures and fork just the business accounts after a real payout.
// No RPC or user signatures. The transaction payer is separate from the measured balances.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { LiteSVM, FailedTransactionMetadata } from 'litesvm'
import { address, getTransactionDecoder, lamports } from '@solana/kit'
import { Keypair, TransactionInstruction, Transaction, SystemProgram } from '@solana/web3.js'
import { compileBytes } from '../src/engine.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const addr = (k) => address(k.toBase58())
const encode = (...values) => {
  const data = Buffer.alloc(8 * values.length)
  values.forEach((value, i) => data.writeBigUInt64LE(BigInt(value), 8 * i))
  return data
}

export async function replayPayouts(measure) {
  const source = read('fixtures/payout.rt').toString()
  const wasm = new Uint8Array(read('../public/engine/rattlec.wasm')).buffer
  const { lib } = JSON.parse(read('../public/engine/examples.json'))
  const build = (source) => compileBytes({ name: 'payout.rt', source, version: '0.4.0', lib }, wasm)
  const baseline = await build(source.replace('const STRICT: u64 = 1;', 'const STRICT: u64 = 0;'))
  const candidate = await build(source)
  assert.notEqual(baseline.hash, candidate.hash)
  const key = () => Keypair.generate().publicKey
  const programId = key(),
    vault = key(),
    creator = key(),
    treasury = key(),
    outsider = key()
  const authority = Keypair.generate(),
    payer = Keypair.generate(),
    stranger = Keypair.generate()
  const accounts = [vault, creator, treasury, outsider]
  function boot(binary) {
    const vm = new LiteSVM()
    vm.addProgram(addr(programId), binary.so)
    for (const k of [payer, authority, stranger]) vm.airdrop(addr(k.publicKey), lamports(100_000_000n))
    return vm
  }
  function capture(vm) {
    return accounts.map((k) => {
      const a = vm.getAccount(addr(k))
      assert.ok(a.exists)
      return { ...a, data: Buffer.from(a.data) }
    })
  }
  const balances = (rows) => rows.map((a) => a.lamports.toString())
  const initial = boot(baseline)
  const config = Buffer.concat([
    authority.publicKey.toBuffer(),
    creator.toBuffer(),
    treasury.toBuffer(),
    encode(5000),
  ])
  for (const k of accounts) {
    const data = k === vault ? config : Buffer.alloc(0)
    initial.setAccount({
      address: addr(k),
      programAddress: addr(k === vault ? programId : SystemProgram.programId),
      lamports: lamports(10_000_000n),
      data,
      executable: false,
      space: BigInt(data.length),
    })
  }
  function call(vm, row, expectedCode) {
    const { amounts, redirect, unauthorized, swap } = row
    const signer = unauthorized ? stranger : authority
    const before = capture(vm)
    const writable = [vault, swap ? treasury : redirect ? outsider : creator, swap ? creator : treasury]
    const keys = writable.map((pubkey) => ({ pubkey, isSigner: false, isWritable: true }))
    keys.push({ pubkey: signer.publicKey, isSigner: true, isWritable: false })
    vm.expireBlockhash()
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: vm.latestBlockhash() }).add(
      new TransactionInstruction({ programId, keys, data: encode(...amounts) }),
    )
    tx.sign(payer, signer)
    const serialized = tx.serialize()
    const wire = getTransactionDecoder().decode(serialized)
    const sim = vm.simulateTransaction(wire)
    const sent = vm.sendTransaction(wire)
    const failed = sent instanceof FailedTransactionMetadata
    const meta = failed ? sent.meta() : sent
    const code = failed ? sent.err().err?.()?.code : 0
    assert.equal(failed, expectedCode !== 0, row.label + ' ' + meta.logs().join(' '))
    assert.equal(code, expectedCode, row.label)
    assert.equal(sim instanceof FailedTransactionMetadata, failed)
    assert.equal(sim.meta().computeUnitsConsumed(), meta.computeUnitsConsumed())
    const after = capture(vm)
    const expected = before.map((a) => ({ ...a }))
    if (!failed) {
      for (let i = 0; i < 3; i++) {
        expected[accounts.indexOf(writable[i])].lamports += BigInt(amounts[i]) * (i === 0 ? -1n : 1n)
      }
    }
    assert.deepEqual(after, expected, row.label + ' account changes')
    measure?.({ wireBytes: serialized.length, cu: Number(meta.computeUnitsConsumed()), code })
    return { code, cu: Number(meta.computeUnitsConsumed()), balances: balances(after) }
  }
  const seed = call(initial, { label: 'Seed payout', amounts: [40, 20, 20] }, 0)
  const snapshot = capture(initial)
  const cases = [
    { label: 'Odd fee', amounts: [101, 50, 51], codes: [0, 0] },
    { label: 'Round creator up', amounts: [101, 51, 50], codes: [0, 9] },
    { label: 'Redirect creator', amounts: [100, 50, 50], redirect: true, codes: [0, 7] },
    { label: 'Swap recipients', amounts: [101, 50, 51], swap: true, codes: [0, 7] },
    { label: 'Drop one lamport', amounts: [101, 50, 50], codes: [6, 6] },
    { label: 'Wrong authority', amounts: [100, 50, 50], unauthorized: true, codes: [5, 5] },
    { label: 'Carry balances forward', amounts: [20003, 10001, 10002], codes: [0, 0] },
  ]
  function fork(binary, index) {
    const vm = boot(binary)
    for (const a of snapshot) vm.setAccount({ ...a, data: Buffer.from(a.data) })
    assert.deepEqual(capture(vm), snapshot)
    return {
      binaryHash: binary.hash,
      inputHash: binary.manifest.inputHash,
      bytes: binary.so.length,
      steps: cases.map((row) => call(vm, row, row.codes[index])),
    }
  }
  return {
    engine: 'LiteSVM 1.6.4',
    compiler: 'Rattle 0.4.0',
    sourceHash: hash(source),
    bps: 5000,
    seed,
    cases: cases.map(({ codes, ...scenario }) => scenario),
    baseline: fork(baseline, 0),
    candidate: fork(candidate, 1),
  }
}
