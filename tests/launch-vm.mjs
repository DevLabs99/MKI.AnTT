// Use the devnet program images captured by launch:capture. Never use a funded key in this suite.
import { LiteSVM, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { Keypair, ComputeBudgetProgram, SystemProgram } from '@solana/web3.js'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as k from '@solana/kit'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { defaults, supplies, reserves, sha, shares } from '../src/launch/policy.ts'
import { poolLock } from '../src/launch/client.ts'
import {
  instructions,
  shape,
  PROGRAM,
  DBC,
  DAMM,
  DAMM_CONFIG,
  WSOL,
  toWeb3,
  decodeLaunch,
  message,
  pk,
} from '../src/launch/venue.ts'
const key = () => Keypair.generate(),
  user = key(),
  who = String(user.publicKey),
  partner = String(key().publicKey)
const dir = '.build/launch/',
  read = (n) => fs.readFileSync(dir + n)
const guard = fs.readFileSync(process.env.MKI_GUARD || 'public/builds/launch-guard.so')
const vm = new LiteSVM().withLogBytesLimit(23000n)
vm.airdrop(who, 50000000000n)
for (const [file, id, expected] of [
  ['dbc', DBC, '5edf76d972abaf355048db5d9003bc4dfa843cd98a5f93785430dac371678ad3'],
  ['metaplex', d.METAPLEX_PROGRAM_ID, 'bb0842f6d5740eabe8f9fb3b723b9ecd89cadf9f48ef9ad6a9dc6cfa8a9658e4'],
  ['damm', DAMM, 'f37a2decb3180b1254979c574364f8ff4994e9651535eb244a17e6e1074af059'],
]) {
  const bytes = read(file + '.so')
  assert.equal(await sha(bytes), expected)
  vm.addProgram(id, bytes)
}
vm.addProgram(PROGRAM, guard)
for (const [n, address] of [
  ['authority', await d.deriveDbcPoolAuthority()],
  ['wsol', WSOL],
  ['config', DAMM_CONFIG],
]) {
  const ai = JSON.parse(read(n + '.json')),
    data = Buffer.from(ai.data, 'base64')
  vm.setAccount({
    address,
    programAddress: ai.owner,
    data,
    lamports: BigInt(ai.lamports),
    space: BigInt(data.length),
    executable: false,
  })
}
function acc(addr) {
  const a = vm.getAccount(addr)
  return a?.exists ? { owner: pk(a.programAddress), data: a.data } : null
}
const dec = k.getTransactionDecoder()
async function execute(ixs, signers = [], shouldFail = false) {
  const tx = message(who, ixs, vm.latestBlockhash())
  tx.sign([user, ...signers.filter((x) => x.secretKey)])
  for (const s of signers.filter((x) => !x.secretKey)) {
    const [sig] = await s.signTransactions([dec.decode(tx.serialize())])
    tx.addSignature(pk(s.address), sig[s.address])
  }
  const result = vm.sendTransaction(dec.decode(tx.serialize()))
  const failed = result instanceof FailedTransactionMetadata
  if (failed && !shouldFail) {
    console.log(result.meta().logs().slice(-12))
    throw Error('VM error ' + result.err())
  }
  if (shouldFail) {
    assert(failed)
    const log = result.meta().logs().join('\n')
    assert(log.includes(PROGRAM + ' failed'), log)
    return log.split('\n').at(-1)
  }
  return Number(result.computeUnitsConsumed())
}
async function launch(spec, change) {
  const mint = key(),
    cfg = key()
  const plan = await instructions(spec, who, String(cfg.publicKey), String(mint.publicKey))
  const { ixs, terms } = plan
  if (change) await change(ixs, terms)
  const result = await execute(ixs, [cfg, mint], !!change)
  if (change) {
    for (const a of [terms.config, terms.pool, terms.mint, terms.metadata])
      assert(!acc(a), 'Rollback failed')
    console.log('Rolled back', result)
    return
  }
  const state = decodeLaunch(acc(terms.config), acc(terms.pool), acc(terms.mint), terms, true)
  console.log('Launch', spec.supply, spec.reserve, spec.creatorPct, result, 'CU')
  return terms
}
const demo = { ...defaults, partner }
const terms = await launch(demo)
for (const supply of supplies)
  for (const reserve of reserves)
    if (supply !== demo.supply || reserve !== demo.reserve)
      await launch({ ...demo, supply, reserve, creatorPct: supply === supplies[0] ? 100 : 0, partner: '' })
await launch(demo, (ixs) => {
  ixs[4].data[2]++
})
await launch(demo, (ixs) => {
  ixs[4].data[1]++
})
await launch(demo, (ixs) => {
  ixs[4].keys[4].pubkey = key().publicKey
})
await launch(demo, (ixs) => {
  ixs.push(SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: key().publicKey, lamports: 1 }))
})
const changeConfig = (change) => (ixs) => {
  const decoded = d.getCreateConfig2InstructionDataDecoder().decode(ixs[2].data)
  change(decoded.configParameters)
  ixs[2].data = Buffer.from(d.getCreateConfig2InstructionDataEncoder().encode(decoded))
}
await launch(
  demo,
  changeConfig((c) => {
    c.creatorPermanentLockedLiquidityPercentage = 99
    c.creatorLiquidityPercentage = 1
  }),
)
await launch(
  { ...demo, reserve: '0.1' },
  changeConfig((c) => Object.assign(c, shape(demo))),
)
const rpc = k.createSolanaRpcFromTransport(async ({ payload: { id, method, params } }) => {
  const raw = (s) => {
    const a = vm.getAccount(s)
    return a?.exists
      ? {
          owner: a.programAddress,
          executable: a.executable,
          lamports: a.lamports,
          space: a.space,
          rentEpoch: 0n,
          data: [Buffer.from(a.data).toString('base64'), 'base64'],
        }
      : null
  }
  let result
  if (method === 'getAccountInfo') result = { context: { slot: 0n }, value: raw(params[0]) }
  else if (method === 'getMultipleAccounts') result = { context: { slot: 0n }, value: params[0].map(raw) }
  else if (method === 'getEpochInfo') result = { epoch: 0n }
  else if (method === 'getSlot' || method === 'getBlockTime') result = 0n
  else if (method === 'getMinimumBalanceForRentExemption')
    result = vm.minimumBalanceForRentExemption(BigInt(params[0]))
  else throw Error(method)
  return { jsonrpc: '2.0', id, result }
})
const client = new d.DynamicBondingCurveClient(rpc)
const payer = k.createNoopSigner(who),
  pool = terms.pool
const migrate = async () => {
  const r = await client.migration.migrateToDammV2({ payer, pool })
  return execute(
    [ComputeBudgetProgram.setComputeUnitLimit({ units: 750000 }), ...r.instructions.map(toWeb3)],
    [r.firstPositionNftKeypair, r.secondPositionNftKeypair],
  )
}
const r = await client.pool.swap2({
  owner: payer,
  pool,
  swapBaseForQuote: false,
  swapMode: d.SwapMode.PartialFill,
  amountIn: 11000000n,
  minimumAmountOut: 1n,
  referralTokenAccount: null,
})
console.log(
  'Swap',
  await execute([
    ComputeBudgetProgram.setComputeUnitLimit({ units: 600000 }),
    ...r.instructions.map(toWeb3),
  ]),
)
const readState = () => decodeLaunch(acc(terms.config), acc(pool), acc(terms.mint), terms)
const st = readState(),
  split = shares(st.creatorFees + st.partnerFees, demo.creatorPct)
console.log('Swap settled', st)
assert.equal(st.quote, terms.threshold)
assert(st.creatorFees > 0n)
assert.equal(st.creatorFees, split.creator)
console.log('Graduation', await migrate())
assert(readState().migrated)
const amm = await d.deriveDammV2PoolAddress(DAMM_CONFIG, terms.mint, WSOL)
assert.equal(String(acc(amm).owner), DAMM)
assert(poolLock(acc(amm), terms.mint).fullyLocked)
console.log('Verified DAMM v2 pool', amm)
