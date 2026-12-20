// Default is in-memory. A public run requires the explicit devnet-only opt-in.
// The script never reads keys, wallet profiles or a configurable RPC endpoint.
import { Connection, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { genesis, inspect, review, execute } from '../src/deployment.ts'
import { key, cluster, compileTest, wallet } from './devnet-vm.mjs'

const live = process.env.MKI_LIVE_DEVNET === '1'
const a = key(),
  b = key(),
  payer = a.publicKey,
  next = b.publicKey
const rpc = live
  ? new Connection('https://api.devnet.solana.com', {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
    })
  : cluster(a)
const original = await compileTest(),
  replacement = await compileTest('hello.rt', true)
const form = { mode: 'deploy', hex: '', accounts: '', target: '', recipient: next.toBase58(), extra: 400 }
const check = async () => assert.equal(await rpc.getGenesisHash(), genesis, 'Devnet required')
async function confirmed(sig) {
  for (let n = 0; n < 60; n++) {
    const s = (await rpc.getSignatureStatuses([sig])).value[0]
    if (s?.confirmationStatus === 'confirmed' || s?.confirmationStatus === 'finalized') {
      assert.equal(s.err, null)
      return s.slot
    }
    await pause(1000)
  }
  throw Error('No confirmation for ' + sig)
}
async function send(ins, k) {
  await check()
  const { blockhash } = await rpc.getLatestBlockhash()
  const tx = new Transaction({ feePayer: k.publicKey, recentBlockhash: blockhash }).add(ins)
  tx.sign(k)
  return confirmed(await rpc.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 3 }))
}
let journal
async function run(mode, build) {
  const plan = await review(rpc, payer, build, { ...form, mode })
  if (mode === 'deploy') form.target = plan.journal.target
  assert(plan.cost < 40_000_000)
  const result = await execute(
    rpc,
    wallet(a),
    build,
    plan,
    (r) => {
      journal = r
    },
    () => {},
  )
  assert(result.verified?.matches)
  const signature = result.journal.txs.at(-1).signature
  console.log(mode, result.verified.observedSlot, signature)
  if (live && mode === 'invoke') {
    const detail = await rpc.getTransaction(signature, {
      commitment: 'confirmed',
      maxSupportedTransactionVersion: 0,
    })
    assert(
      detail?.meta?.logMessages?.some((line) =>
        line.includes(build === original ? 'hello from Rattle' : 'MKI after upgrade'),
      ),
    )
  }
  return result
}
await check()
if (live) {
  console.log('Disposable devnet address', payer.toBase58())
  const airdrop = await rpc.requestAirdrop(payer, 50_000_000)
  await confirmed(airdrop)
}
await send(SystemProgram.transfer({ fromPubkey: payer, toPubkey: next, lamports: 2_000_000 }), a)
try {
  await run('deploy', original)
  await run('invoke', original)
  await run('upgrade', replacement)
  await run('invoke', replacement)
  const moved = await run('transfer', replacement)
  assert.equal(moved.verified.authority, next.toBase58())
  await assert.rejects(review(rpc, payer, original, { ...form, mode: 'upgrade' }), /authority/)
} finally {
  // Only close accounts generated during this run. Never accept an external address.
  if (
    journal?.buffer &&
    !journal.txs.some((x) => x.state === 'pending') &&
    (await rpc.getAccountInfo(new PublicKey(journal.buffer)))
  ) {
    const build = journal.hash === original.hash ? original : replacement
    const plan = await review(rpc, payer, build, { ...form, mode: 'close' }, journal)
    await execute(
      rpc,
      wallet(a),
      build,
      plan,
      () => {},
      () => {},
    )
  }
  if (form.target && (await rpc.getAccountInfo(new PublicKey(form.target)))) {
    const state = await inspect(rpc, form.target, original)
    const signer = state.authority === next.toBase58() ? b : a
    assert.equal(signer.publicKey.toBase58(), state.authority)
    const data = new PublicKey(state.programData),
      target = new PublicKey(form.target)
    const close = new TransactionInstruction({
      programId: new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'),
      data: Buffer.from([5, 0, 0, 0]),
      keys: [
        { pubkey: data, isSigner: false, isWritable: true },
        { pubkey: payer, isSigner: false, isWritable: true },
        { pubkey: signer.publicKey, isSigner: true, isWritable: false },
        { pubkey: target, isSigner: false, isWritable: true },
      ],
    })
    const slot = await send(close, signer)
    assert.equal(await rpc.getAccountInfo(data, { commitment: 'confirmed', minContextSlot: slot }), null)
    console.log('Closed temporary ProgramData and checked removal at slot', slot)
  }
}
console.log(
  live ? 'Public devnet lifecycle passed.' : 'In-memory lifecycle passed. No public transactions.',
)
