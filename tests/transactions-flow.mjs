// End-to-end loader, client and explorer against one in-memory validator.
// Only read-only market capture talks to a public RPC. No external signer.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Clock, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getTransactionDecoder } from '@solana/kit'
import { PublicKey, Transaction, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import { cluster, key, wallet } from './devnet-vm.mjs'
import { review, execute, devnetConnection } from '../src/deployment.ts'
import { build, defaultPools, WSOL, USDC } from '../src/transactions.ts'
import { reviewSwap, inspectSwap, simulateSwap } from '../src/transaction-sdk.ts'
import { captureDevnet } from '../src/market.mjs'
import { routeAddress } from '../src/execution.ts'
import { SPL } from '../src/settlement-client.ts'
import { digest } from '../src/engine.ts'

const payer = key(),
  trader = String(payer.publicKey),
  rpc = cluster(payer),
  vm = rpc.vm
vm.withLogBytesLimit(12000n)
const image = { hash: build.binary, so: readFileSync('public/builds/transaction-guard.so') }
const cost = await review(rpc, payer.publicKey, image, { mode: 'deploy', extra: 0 })
const { verified } = await execute(
  rpc,
  wallet(payer),
  image,
  cost,
  () => {},
  () => {},
)
const program = verified.program
assert(verified.matches)
assert.equal(verified.authority, trader)
console.log('LiteSVM verified loader-v3 deployment in', cost.count, 'transactions.')
const order = { pool: defaultPools[1], side: 'AtoB', tolerance: '50', amount: '1000000' }
const { snapshot, elf } = process.env.MKI_CACHE
  ? { ...JSON.parse(readFileSync('.build/DAMM.json')), elf: readFileSync('.build/DAMM.so') }
  : await captureDevnet(order, devnetConnection(), true)
assert.equal(await digest(elf), snapshot.deployment.hash)
const pid = snapshot.deployment.program
vm.addProgram(pid, elf)
const c = Buffer.from(snapshot.records[String(SYSVAR_CLOCK_PUBKEY)].data, 'base64')
vm.setClock(
  new Clock(
    c.readBigUInt64LE(0),
    c.readBigInt64LE(8),
    c.readBigUInt64LE(16),
    c.readBigUInt64LE(24),
    c.readBigInt64LE(32),
  ),
)
for (const [address, a] of Object.entries(snapshot.records)) {
  if (a && !a.executable && [pid, String(SPL)].includes(a.owner)) {
    const data = Buffer.from(a.data, 'base64')
    vm.setAccount({
      address,
      programAddress: a.owner,
      data,
      space: BigInt(data.length),
      lamports: BigInt(a.lamports),
      executable: false,
    })
  }
}
// Adapt the VM to web3's unsigned simulation and confirmed-metadata shape.
const originalSend = rpc.sendRawTransaction
const records = new Map()
const output = routeAddress(trader, USDC)
const amount = async () => (await rpc.getAccountInfo(output))?.data.readBigUInt64LE(64)
const policy = {
  pools: defaultPools,
  mints: [WSOL, USDC],
  perTrade: '1000000',
  daily: '2000000',
  maxSlippageBps: '50',
  reserve: '10000000',
}
const intent = {
  order: { ...order, mode: 'in' },
  program,
  policy,
  requireWalletApproval: true,
  wallet: wallet(payer, false),
}
let saved
rpc.getFeeForMessage = async () => ({ value: 5000 })
rpc.simulateTransaction = async (tx, opts) => {
  assert.equal(opts.sigVerify, false)
  const wire = getTransactionDecoder().decode(tx.serialize())
  let result
  try {
    result = vm.withSigverify(false).simulateTransaction(wire)
  } finally {
    vm.withSigverify(true)
  }
  if (result instanceof FailedTransactionMetadata) throw Error(result.meta().logs().join('\n'))
  const meta = result.meta(),
    report = meta.returnData()
  return {
    value: {
      err: null,
      unitsConsumed: Number(meta.computeUnitsConsumed()),
      returnData: {
        programId: String(new PublicKey(report.programId())),
        data: [Buffer.from(report.data()).toString('base64'), 'base64'],
      },
    },
  }
}
rpc.sendRawTransaction = async (raw, opts) => {
  assert.equal(opts.skipPreflight, false)
  const tx = Transaction.from(raw),
    message = tx.compileMessage()
  assert(tx.verifySignatures())
  const before = await amount(),
    logAt = rpc.logs.length,
    slot = rpc.slot()
  const sig = await originalSend(raw),
    after = await amount()
  assert.equal(saved.signature, sig)
  const row = (v) =>
    v === undefined
      ? []
      : [
          {
            accountIndex: message.accountKeys.findIndex((k) => k.equals(output)),
            mint: USDC,
            owner: trader,
            uiTokenAmount: { amount: String(v) },
          },
        ]
  records.set(sig, {
    slot,
    transaction: { message, signatures: [sig] },
    meta: {
      err: null,
      fee: 5000,
      logMessages: rpc.logs.slice(logAt),
      preTokenBalances: row(before),
      postTokenBalances: row(after),
    },
  })
  return sig
}
rpc.getTransaction = async (sig) => records.get(sig)
for (const spent of [0, 1000000]) {
  const preview = await simulateSwap(intent, trader, rpc)
  assert.equal(preview.spent, String(spent))
  const review = await reviewSwap(intent, rpc)
  assert.equal(review.summary.received, preview.received)
  const evidence = await review.signAndSend((e) => {
    saved = e
  })
  const decoded = await inspectSwap(evidence, rpc)
  assert(decoded.ok && decoded.reproduced)
  assert.equal(decoded.received, preview.received)
  assert.equal(decoded.used, String(spent + 1000000))
  assert.equal((await inspectSwap(evidence.signature, rpc)).messageHash, review.summary.hash)
}
await assert.rejects(reviewSwap(intent, rpc), /UTC day budget/)
assert.equal(records.size, 2)
console.log(
  'Two simulated, signed and settled swaps independently checked. Third stopped at the UTC budget.',
)
