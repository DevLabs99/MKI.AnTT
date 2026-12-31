// Local public-key fixture. Reconstruct every instruction with the official Squads SDK.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { LiteSVM, Rent, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getTransactionDecoder } from '@solana/kit'
import * as sq from '@sqds/multisig'
import {
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  PublicKey,
  ComputeBudgetProgram,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
} from '@solana/web3.js'
import { pk, message } from '../src/launch/venue.ts'
import oldPlan from '../src/launch/upgrade-plan.json' with { type: 'json' }
import { voteInstructions, verifyProposal, checkUpgradeEffect, costs } from '../src/launch/upgrade.ts'
import { checkBinary } from '../src/launch/mainnet.ts'
import oldBuild from '../src/launch/graduation.json' with { type: 'json' }
import build from '../src/launch/opening.json' with { type: 'json' }
import pins from '../src/launch/mainnet.json' with { type: 'json' }
const b = new LiteSVM().withSigverify(false).withTransactionHistory(0n)
b.setRent(new Rent(2575n, 1, 50))
b.warpToSlot(488222000n)
const elf = readFileSync('public/builds/launch-guard-v3.so')
const hash = (buf) => createHash('sha256').update(buf).digest('hex')
const actors = pins.operators.map(pk),
  payer = actors[0],
  vault = pk(pins.vault),
  program = pk(pins.program),
  pd = pk(pins.data),
  multisigPda = pk(pins.multisig),
  loader = pk(pins.loader)
const seed = 'MKI-G3-' + hash(elf).slice(0, 24)
const buf = await PublicKey.createWithSeed(payer, seed, loader)
const put = (a, o, d, l, e = false) =>
  b.setAccount({
    address: String(a),
    programAddress: String(o),
    data: d,
    lamports: BigInt(l),
    space: BigInt(d.length),
    executable: e,
  })
const members = [actors[0], actors[2], actors[1]].map((key) => ({ key, permissions: { mask: 7 } }))
const [initial] = sq.accounts.Multisig.fromArgs({
  createKey: payer,
  configAuthority: SystemProgram.programId,
  threshold: 2,
  timeLock: 0,
  transactionIndex: 1,
  staleTransactionIndex: 0,
  rentCollector: null,
  bump: 255,
  members,
}).serialize()
const state = Buffer.alloc(231)
initial.copy(state)
assert.equal(hash(state), oldPlan.multiHash)
put(multisigPda, pins.squads, state, 924425)
for (const a of actors) put(a, SystemProgram.programId, Buffer.alloc(0), 100_000_000)
const squads = readFileSync('.build/launch-mainnet/squads.so')
assert.equal(hash(squads), 'dec8d3e0fae58c7c8f2416e5f67c25e673f047afd6dd2bba4a47e0b29a01d34c')
b.addProgram(pins.squads, squads)
await checkBinary(elf, build)
const old = readFileSync('public/builds/launch-guard-v2.so')
await checkBinary(old, oldBuild)
const pdHeader = Buffer.alloc(45)
pdHeader.writeUInt32LE(3)
pdHeader.writeBigUInt64LE(488209170n, 4)
pdHeader[12] = 1
vault.toBuffer().copy(pdHeader, 13)
put(pd, loader, Buffer.concat([pdHeader, old]), 42943275)
put(program, loader, Buffer.concat([Buffer.from([2, 0, 0, 0]), pd.toBuffer()]), 422300, true)
const data = (a) => Buffer.from(b.getAccount(String(a)).data)
const amt = (a) => Number(b.getBalance(String(a)) || 0)
put(
  buf,
  loader,
  Buffer.concat([Buffer.from([1, 0, 0, 0, 1]), payer.toBuffer(), elf]),
  b.minimumBalanceForRentExemption(BigInt(37 + elf.length)),
)
const key = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const upgrade = new TransactionInstruction({
  programId: loader,
  keys: [
    key(pd, true),
    key(program, true),
    key(buf, true),
    key(payer, true),
    key(SYSVAR_RENT_PUBKEY),
    key(SYSVAR_CLOCK_PUBKEY),
    key(vault, false, true),
  ],
  data: Buffer.from([3, 0, 0, 0]),
})
const txMessage = new TransactionMessage({
  payerKey: vault,
  recentBlockhash: b.latestBlockhash(),
  instructions: [upgrade],
})
const basic = { multisigPda, transactionIndex: 2n }
const [tx] = sq.getTransactionPda({ multisigPda, index: 2n }),
  [proposal] = sq.getProposalPda(basic)
const give = new TransactionInstruction({
  programId: loader,
  keys: [key(buf, true), key(payer, false, true), key(vault)],
  data: Buffer.from([4, 0, 0, 0]),
})
const create = sq.instructions.vaultTransactionCreate({
  ...basic,
  creator: payer,
  vaultIndex: 0,
  ephemeralSigners: 0,
  transactionMessage: txMessage,
})
const prop = sq.instructions.proposalCreate({ ...basic, creator: payer })
const approve = (member) => sq.instructions.proposalApprove({ ...basic, member })
const submit = [give, create, prop, approve(payer)]
function apply(actor, ixs) {
  const m = message(
    String(actor),
    [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 500000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
      ...ixs,
    ],
    b.latestBlockhash(),
  )
  const result = b.sendTransaction(getTransactionDecoder().decode(m.serialize()))
  if (result instanceof FailedTransactionMetadata) {
    console.log(result.meta().logs().slice(-16))
    throw Error(String(result.err()))
  }
  console.log('transaction', m.serialize().length, 'bytes', result.computeUnitsConsumed(), 'CU')
  b.expireBlockhash()
}
const wire = (ix) => ({
  program: String(ix.programId),
  keys: ix.keys.map((k) => [String(k.pubkey), +k.isWritable, +k.isSigner]),
  data: Buffer.from(ix.data).toString('base64'),
})
const before = amt(payer)
apply(payer, submit)
const params = {
  seed,
  buffer: String(buf),
  tx: String(tx),
  proposal: String(proposal),
  multiHash: hash(data(multisigPda)),
  txHash: hash(data(tx)),
  proposalHash: '',
  sizes: [data(tx).length, data(proposal).length],
  submit: submit.map(wire),
}
const status = data(proposal)

status.fill(0, 49, 57)
params.proposalHash = hash(status)
const connection = { getAccountInfo: async (a) => ({ data: data(a) }) }
const execute = async (member) =>
  (await sq.instructions.vaultTransactionExecute({ ...basic, member, connection })).instruction
const finish = async (member) => [approve(member), await execute(member)]
params.votes = await Promise.all(actors.slice(1).map(async (a) => (await finish(a)).map(wire)))

if (process.argv.includes('--write')) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync('src/launch/opening-plan.json', JSON.stringify(params, null, 2) + '\n')
  process.exit(0)
}
const plan = JSON.parse(readFileSync('src/launch/opening-plan.json'))
assert.deepEqual(params, plan)
assert.deepEqual(voteInstructions(String(payer), false).slice(2).map(wire), params.submit)
for (const [i, a] of actors.slice(1).entries())
  assert.deepEqual(voteInstructions(String(a), true).slice(2).map(wire), params.votes[i])
const acc = (a) => {
  const v = b.getAccount(String(a))
  return v?.exists
    ? {
        owner: pk(v.programAddress),
        lamports: Number(v.lamports),
        data: Buffer.from(v.data),
        executable: v.executable,
      }
    : null
}
const rent = { buffer: 49885475, data: 49906075, tx: 1302950, proposal: 1251450, existing: 42943275 }
const r = { upload: null, executing: false, quote: costs(rent, 138000, 23), balances: [before, 0, 0], rent }
await checkUpgradeEffect(r, String(payer), [payer, buf, tx, proposal, multisigPda].map(acc), 488222000)
const vals = [buf, tx, proposal, multisigPda].map(acc)
await verifyProposal(...vals, rent)
for (const a of vals) {
  a.data[a.data.length - 1] ^= 1
  await assert.rejects(verifyProposal(...vals, rent))
  a.data[a.data.length - 1] ^= 1
}
console.log(
  'Verified the buffer handoff, serialized vault upgrade, both eligible voters and proposal identity.',
)
// This JS bank predates SIMD-0433. Isolate the CPI and refund checks by
// preallocating space locally, leaving the v2 rent balance untouched.
const expanded = Buffer.alloc(45 + elf.length)
data(pd).copy(expanded)
put(pd, loader, expanded, rent.existing)
const second = actors[1]
const execution = {
  ...r,
  executing: true,
  buf: acc(buf),
  multi: acc(multisigPda),
  tx: acc(tx),
  quote: costs(rent, 144000, 24),
  balances: actors.map(amt),
}
apply(second, await finish(second))
const post = [payer, buf, tx, proposal, multisigPda, second, program, pd].map(acc)
await checkUpgradeEffect(execution, String(second), post, 488222000)
post[0].lamports--
await assert.rejects(checkUpgradeEffect(execution, String(second), post, 488222000), /refund/)
console.log('Verified second vote and execution, v3 program, 2-of-3 authority, exact refund and fee.')
