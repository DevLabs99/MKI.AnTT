// Public devnet evidence and optional ephemeral simulations. No wallet signatures or sends.
import assert from 'node:assert/strict'
import { Keypair } from '@solana/web3.js'
import {
  getCreateConfig2InstructionDataDecoder,
  getCreateConfig2InstructionDataEncoder,
} from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getPositionDecoder, POSITION_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
import { rpc, receipt } from '../src/launch/client.ts'
import { instructions, message, shape, PROGRAM, DBC, DAMM } from '../src/launch/venue.ts'
import { defaults, supplies, reserves, shares } from '../src/launch/policy.ts'
import f from '../src/launch/flight.json' with { type: 'json' }

const report = await receipt(f.launch)
const { current, terms } = report
assert.equal(report.hash, f.specHash)
assert.equal(report.launchSlot, f.launchSlot)
assert.equal(terms.pool, f.pool)
assert.equal(terms.mint, f.mint)
assert.equal(report.amm, f.amm)
assert(current.migrated)
assert.equal(current.quote, terms.threshold)
const split = shares(current.creatorFees + current.partnerFees, terms.creatorPct)
assert(current.creatorFees > 0n)
assert.equal(current.creatorFees, split.creator)
assert.equal(current.partnerFees, split.partner)
assert.equal(report.program.deployedSlot, f.guardSlot)
assert(report.liquidity.permanent > 0n)
const sigs = [f.deployment, f.launch, f.buy, f.migration]
const { value: status } = await rpc('getSignatureStatuses', [sigs, { searchTransactionHistory: true }])
assert.deepEqual(
  status.map((s) => s.slot),
  [f.guardSlot, f.launchSlot, f.buySlot, f.migrationSlot],
)
for (const s of status) {
  assert.equal(s.confirmationStatus, 'finalized')
  assert.equal(s.err, null)
}
async function tx(sig) {
  const r = await rpc('getTransaction', [
    sig,
    { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 },
  ])
  assert.equal(r.meta.err, null)
  const m = r.transaction.message
  const venue = m.instructions.find((i) => m.accountKeys[i.programIdIndex] === DBC)
  assert(venue)
  return { r, keys: venue.accounts.map((i) => m.accountKeys[i]) }
}
const swap = await tx(f.buy)
assert(swap.keys.includes(f.pool))
assert(swap.keys.includes(f.mint))
const { r, keys } = await tx(f.migration)
assert.equal(keys[0], f.pool)
assert.equal(keys[4], f.amm)
assert(keys.includes(DAMM))
assert(r.meta.logMessages.some((l) => l.includes('MigrationDammV2')))
const {
  value: [account],
} = await rpc('getMultipleAccounts', [[keys[7]], { encoding: 'base64', commitment: 'finalized' }])
assert.equal(account.owner, DAMM)
const lp = getPositionDecoder().decode(Buffer.from(account.data[0], 'base64'))
assert.deepEqual(Buffer.from(lp.discriminator), Buffer.from(POSITION_DISCRIMINATOR))
assert.equal(lp.pool, f.amm)
assert.equal(lp.nftMint, keys[5])
assert.equal(lp.unlockedLiquidity, 0n)
assert.equal(lp.vestedLiquidity, 0n)
assert(lp.permanentLockedLiquidity > 0n)
assert(report.liquidity.permanent >= lp.permanentLockedLiquidity)
console.log(
  'Finalized guard, creation, purchase, DAMM v2 migration and permanent position verified.',
  keys[7],
)
await assert.rejects(receipt(f.buy), /not a guarded/)
if (process.argv.includes('--simulate')) {
  const actor = terms.creator,
    partner = terms.partner
  const run = async (spec, change, expected = PROGRAM) => {
    const id = () => String(Keypair.generate().publicKey)
    const { ixs } = await instructions(spec, actor, id(), id())
    if (change) {
      const decoded = getCreateConfig2InstructionDataDecoder().decode(ixs[2].data)
      change(decoded.configParameters)
      ixs[2].data = Buffer.from(getCreateConfig2InstructionDataEncoder().encode(decoded))
    }
    const {
      value: { blockhash },
    } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])
    const tx = message(actor, ixs, blockhash)
    const { value: v } = await rpc('simulateTransaction', [
      Buffer.from(tx.serialize()).toString('base64'),
      { encoding: 'base64', sigVerify: false, commitment: 'confirmed' },
    ])
    if (change) {
      assert(
        v.err && v.logs.some((s) => s.includes(expected + ' failed')),
        JSON.stringify([v.err, v.logs.slice(-6)]),
      )
      if (expected === DBC) assert(v.logs.some((l) => l.includes('InvalidTokenSupply')))
      console.log('Rejected altered policy', expected === DBC ? 'DBC' : 'MKI guard', v.err)
    } else {
      assert.equal(v.err, null, JSON.stringify(v.err))
      console.log('Simulated', spec.supply, spec.reserve, v.unitsConsumed, 'CU')
    }
    await new Promise((r) => setTimeout(r, 480))
  }
  const spec = { ...defaults, partner }
  for (const supply of supplies) for (const reserve of reserves) await run({ ...spec, supply, reserve })
  await run(
    spec,
    (c) => {
      c.migrationQuoteThreshold--
    },
    DBC,
  )
  await run({ ...spec, reserve: '0.1' }, (c) => Object.assign(c, shape(spec)))
  await run(spec, (c) => {
    c.creatorTradingFeePercentage = 21
  })
  await run(spec, (c) => {
    c.creatorPermanentLockedLiquidityPercentage = 99
    c.creatorLiquidityPercentage = 1
  })
}
