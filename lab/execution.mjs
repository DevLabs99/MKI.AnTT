// Only ever sends transactions to an in-memory bank. The external RPC is read-only.
import { Clock, LiteSVM, FailedTransactionMetadata } from 'litesvm'
import { getTransactionDecoder } from '@solana/kit'
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SYSVAR_CLOCK_PUBKEY,
} from '@solana/web3.js'
import assert from 'node:assert/strict'
import { asset } from '../scripts/genesis-compile.mjs'
import { compileBytes, digest } from '../src/engine.ts'
import { checker } from './prove.mjs'
import { SPL } from '../src/settlement-client.ts'
import {
  checkReport,
  parseRequest,
  actor,
  guardAddress,
  routeAddress,
  buildExecution,
  composeExecution,
} from '../src/execution.ts'
import { capture, quote } from '../src/market.mjs'
const trader = Keypair.fromSeed(Buffer.alloc(32, 87)),
  guard = new PublicKey(guardAddress)
const addr = (k) => String(k)
const WSOL = 'So11111111111111111111111111111111111111112'
const attr = (pubkey, i) => ({ pubkey, isSigner: i === 2, isWritable: i !== 2 })
function xfer(source, sink, n) {
  const data = Buffer.alloc(9)
  data[0] = 3
  data.writeBigUInt64LE(n, 1)
  return new TransactionInstruction({
    programId: SPL,
    keys: [source, sink, trader.publicKey].map(attr),
    data,
  })
}
export async function compileGuard(request, out) {
  const wasm = Uint8Array.from(asset('rattlec.wasm')).buffer
  return buildExecution(request, out, JSON.parse(asset('examples.json')).lib, (q) => compileBytes(q, wasm))
}
export function simulate(request, snapshot, elf, q, b) {
  assert.equal(String(trader.publicKey), actor)
  const accounts = {
    trader: trader.publicKey,
    fromMint: new PublicKey(q.from),
    toMint: new PublicKey(q.to),
    debit: routeAddress(actor, q.from),
    credit: routeAddress(actor, q.to),
    beforeIn: BigInt(request.amount) + 2n,
    beforeOut: 0n,
  }
  const sink = Keypair.fromSeed(Buffer.alloc(32, 89)).publicKey
  const { records } = snapshot
  const clock = Buffer.from(records[String(SYSVAR_CLOCK_PUBKEY)].data, 'base64')
  const pid = q.instruction.program
  const vm = new LiteSVM().withLogBytesLimit(7200n)
  vm.addProgram(pid, elf)
  vm.addProgram(guardAddress, b.build.so)
  vm.setClock(
    new Clock(
      clock.readBigUInt64LE(0),
      clock.readBigInt64LE(8),
      clock.readBigUInt64LE(16),
      clock.readBigUInt64LE(24),
      clock.readBigInt64LE(32),
    ),
  )
  vm.airdrop(actor, 100000000n)
  const set = (address, owner, data, lamports) =>
    vm.setAccount({
      address,
      programAddress: owner,
      executable: false,
      lamports,
      data,
      space: BigInt(data.length),
    })
  function token(k, mint, amount) {
    const data = Buffer.alloc(165)
    data.set(mint.toBytes())
    data.set(trader.publicKey.toBytes(), 32)
    data.writeBigUInt64LE(amount, 64)
    data[108] = 1
    const reserve = 2039280n,
      native = String(mint) === WSOL
    if (native) {
      data.writeUInt32LE(1, 109)
      data.writeBigUInt64LE(reserve, 113)
    }
    set(addr(k), addr(SPL), data, reserve + (native ? amount : 0n))
  }
  const read = (k) => Buffer.from(vm.getAccount(addr(k)).data).readBigUInt64LE(64)
  const apply = (label, expect, adjust) => {
    for (const [address, r] of Object.entries(records)) {
      if (!r || r.executable || ![pid, addr(SPL)].includes(r.owner)) continue
      set(address, r.owner, Buffer.from(r.data, 'base64'), BigInt(r.lamports))
    }
    const { debit, credit, fromMint, toMint, beforeIn, beforeOut } = accounts
    token(debit, fromMint, beforeIn)
    token(credit, toMint, beforeOut)
    const [start, swap, end] = composeExecution(guard, request, q, accounts)
    const extra = []
    if (adjust > 0n) {
      token(sink, toMint, 0n)
      extra.push(xfer(credit, sink, adjust))
    }
    if (expect === 7107) {
      token(sink, fromMint, 0n)
      extra.push(xfer(debit, sink, 1n))
    }
    if (expect === 7110) token(debit, fromMint, beforeIn - 1n)
    if (expect === 7005) end.data[65] ^= 1
    const initial = read(debit)
    vm.expireBlockhash()
    const tx = new Transaction({ feePayer: trader.publicKey, recentBlockhash: vm.latestBlockhash() }).add(
      start,
      swap,
      ...extra,
      end,
    )
    tx.sign(trader)
    const raw = tx.serialize(),
      wire = getTransactionDecoder().decode(raw)
    const sim = vm.simulateTransaction(wire)
    const sent = vm.sendTransaction(wire)
    const failed = sent instanceof FailedTransactionMetadata
    const meta = failed ? sent.meta() : sent,
      logs = meta.logs()
    const code = failed ? (sent.err().err?.()?.code ?? -1) : 0
    if (
      code !== expect ||
      failed !== (expect !== 0) ||
      !logs.includes(
        'Program ' +
          guardAddress +
          (expect ? ' failed: custom program error: 0x' + expect.toString(16) : ' success'),
      )
    )
      throw Error(
        label +
          ' expected ' +
          expect +
          ' got ' +
          code +
          ' ' +
          (failed ? String(sent.err()) : '') +
          ' ' +
          logs.join('\n').slice(-1450),
      )
    assert.equal(sim instanceof FailedTransactionMetadata, failed)
    assert.equal(sim.meta().computeUnitsConsumed(), meta.computeUnitsConsumed())
    if (expect !== 7110) assert(logs.includes('Program ' + pid + ' success'))
    const input = initial - read(debit),
      output = read(credit) - beforeOut
    assert.equal(input, failed ? 0n : BigInt(request.amount))
    assert.equal(output, failed ? 0n : BigInt(q.out) - adjust)
    if (failed)
      for (const [address, r] of Object.entries(records)) {
        if (r && !r.executable && [pid, addr(SPL)].includes(r.owner))
          assert(Buffer.from(vm.getAccount(address).data).equals(Buffer.from(r.data, 'base64')))
      }
    return {
      label,
      code,
      input: String(input),
      output: String(output),
      bytes: raw.length,
      cu: Number(meta.computeUnitsConsumed()),
      logs,
    }
  }
  const slack = BigInt(q.out) - BigInt(q.minimum)
  return [
    apply('Quoted swap', 0, 0n),
    apply('At the minimum', 0, slack),
    apply('One unit short', 7108, slack + 1n),
    apply('Extra debit', 7107, 0n),
    apply('Stale balance', 7110, 0n),
    apply('Altered certificate', 7005, 0n),
  ]
}
export async function execute(plan, input) {
  const request = parseRequest(plan)
  const { snapshot, elf } = input ?? (await capture(request, true))
  const q = await quote(request, snapshot)
  const d = snapshot.deployment
  if (!d || d.program !== q.instruction.program || (await digest(elf)) !== d.hash)
    throw Error('Program mismatch.')
  const b = await compileGuard(request, q.out)
  const cases = simulate(request, snapshot, elf, q, b)
  const checks = await Promise.all(['lean', 'antt'].map((k) => checker(k, b.proofs[k])))
  for (const c of checks) if (!c.pass || c.exitCode !== 0) throw Error(c.mode + ' ' + c.log.slice(-710))
  const tools = { lean: checks[0].version, antt: checks[1].version, litesvm: '1.6.4' }
  const rehearsal = await digest(JSON.stringify({ request, q, cases, tools }))
  const body = {
    format: 'mki.execution/1',
    request,
    snapshot,
    q,
    tools,
    build: b.lock.checksum,
    commitments: { ...b.commitments, rehearsal },
    cases,
  }
  const report = { ...body, id: await digest(JSON.stringify(body)) }
  await checkReport(report, request, q, b)
  return { report, b }
}
