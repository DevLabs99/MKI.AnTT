// Live chain checks only. This script has no signing path.
import assert from 'node:assert/strict'
import {
  network,
  verifyPilot,
  routes,
  previewPilot,
  pilotQuote,
  pilotState,
  reviewPilot,
} from '../src/pilot-sdk.ts'
import { pilotFeed, inspectPilot } from '../src/pilot-records.ts'
import { devnetConnection } from '../src/deployment.ts'
import { mainUSDC } from '../src/pilot-policy.ts'
import { WSOL, pk } from '../src/transactions.ts'
const rpc = devnetConnection(),
  dev = network.devnet
const guard = await verifyPilot(rpc)
assert(guard.matches)
const all = [dev.deployment, ...dev.circuit, dev.policy, ...dev.swaps]
const statuses = (await rpc.getSignatureStatuses(all, { searchTransactionHistory: true })).value
for (const status of statuses) {
  assert.equal(status?.confirmationStatus, 'finalized')
  assert.equal(status.err, null)
}
assert.equal(statuses[0].slot, dev.deployedSlot)
let spend = 0n
for (const [i, sig] of dev.swaps.entries()) {
  const r = await inspectPilot(sig, rpc)
  assert(r.ok && r.confirmation === 'finalized' && r.trader === dev.authority)
  assert.equal(r.quote.request.mode, i < 2 ? 'in' : 'out')
  assert.equal(r.quote.request.pool, routes.devnet[i % 2].pool)
  spend += BigInt(r.paid)
  assert.equal(r.used, String(spend))
  console.log('finalized', r.slot, r.quote.venue, r.paid, r.received, r.compute, r.slippageBps)
}
const state = await pilotState(dev.authority, rpc)
assert(state.policy && state.circuit.open)
const feed = await pilotFeed(rpc)
assert(feed.rows.length >= 4 && !feed.unavailable)
console.log('feed', feed.totals)
const order = {
  cluster: 'devnet',
  pool: routes.devnet[0].pool,
  mode: 'in',
  amount: '100000',
  tolerance: '50',
}
const simulation = await previewPilot(order, dev.authority, rpc)
assert.equal(simulation.paid, order.amount)
assert(simulation.compute <= simulation.units && !('signAndSend' in simulation))
let prompted = false
const wallet = {
  publicKey: pk(dev.authority),
  signTransaction: async () => {
    prompted = true
    throw Error('declined')
  },
}
const review = await reviewPilot({ kind: 'swap', order }, wallet, true, rpc)
await assert.rejects(
  review.signAndSend(() => assert.fail()),
  /declined/,
)
assert(prompted)
await assert.rejects(
  review.signAndSend(() => assert.fail()),
  /already used/,
)
for (const mode of ['in', 'out']) {
  const q = await pilotQuote({
    ...order,
    cluster: 'mainnet',
    pool: routes.mainnet[0].pool,
    mode,
    amount: mode === 'in' ? '1000000' : '10000',
  })
  assert.equal(q.route.from, WSOL)
  assert.equal(q.route.to, mainUSDC)
  console.log('mainnet read', mode, q.route.slot, q.route.input, q.route.out)
}
