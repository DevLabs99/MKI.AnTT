// Read-only integration test. Only ever contacts the public devnet endpoint.
// A devnet reset or pruned transaction history can make these references unavailable.
import assert from 'node:assert/strict'
import network from '../src/transaction-network.json' with { type: 'json' }
import { devnetConnection, genesis } from '../src/deployment.ts'
import { deployment, build, WSOL, USDC, defaultPools } from '../src/transactions.ts'
import { inspectSwap } from '../src/transaction-sdk.ts'
const rpc = devnetConnection()
assert.equal(await rpc.getGenesisHash(), genesis)
const installed = await deployment(rpc, network.program, network.deployedSlot)
assert.equal(installed.deployedSlot, network.deployedSlot)
assert.equal(installed.accountHash, build.binary)
assert.equal(installed.buildHash, build.binary)
const address = network.program
const tx = await rpc.getTransaction(network.deployment, {
  commitment: 'finalized',
  maxSupportedTransactionVersion: 0,
})
assert(tx?.meta && tx.meta.err === null)
assert.equal(tx.slot, network.deployedSlot)
const keys = tx.transaction.message.staticAccountKeys.map(String)
assert(keys.includes(address) && keys.includes(installed.programData))
assert.equal(installed.authority, keys[0])
const deploymentStatus = await rpc.getSignatureStatuses([network.deployment], {
  searchTransactionHistory: true,
})
assert.equal(deploymentStatus.value[0]?.confirmationStatus, 'finalized')
console.log('Matching finalized deployment', address, installed.buildHash, tx.slot)
const pairs = new Set()
assert.equal(network.swaps.length, 4)
assert.equal(new Set(network.swaps).size, 4)
let spent = 0n
let previousSlot = network.deployedSlot
for (const s of network.swaps) {
  const receipt = await inspectSwap(s, rpc)
  assert(receipt.ok && receipt.status === 'finalized')
  assert(receipt.slot > previousSlot)
  previousSlot = receipt.slot
  assert.equal(receipt.trader, keys[0])
  assert.equal(receipt.program, address)
  assert.equal(receipt.guardHash, build.binary)
  assert.equal(receipt.modelHash, build.models)
  assert.equal(receipt.quote.from, WSOL)
  assert.equal(receipt.quote.to, USDC)
  assert(defaultPools.includes(receipt.quote.request.pool))
  assert(BigInt(receipt.paid) > 0n && BigInt(receipt.received) > 0n)
  if (receipt.quote.request.mode === 'in') assert.equal(receipt.paid, '1000000')
  else assert.equal(receipt.received, '10000')
  spent += BigInt(receipt.paid)
  assert.equal(receipt.used, String(spent))
  pairs.add(receipt.quote.venue + ' ' + receipt.quote.request.mode)
  console.log(
    receipt.quote.venue,
    receipt.quote.request.mode,
    receipt.status,
    receipt.slot,
    'paid',
    receipt.paid,
    'received',
    receipt.received,
  )
}
assert.deepEqual(pairs, new Set(['DLMM in', 'DLMM out', 'DAMM v2 in', 'DAMM v2 out']))
