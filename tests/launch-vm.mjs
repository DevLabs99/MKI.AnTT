// Use finalized program images captured by launch:capture for the selected cluster. Never use a funded key in this suite.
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
  PROGRAM as DEV_PROGRAM,
  DBC,
  DAMM,
  DAMM_CONFIG,
  WSOL,
  toWeb3,
  decodeLaunch,
  message,
  pk,
} from '../src/launch/venue.ts'
import { networks } from '../src/launch/networks.ts'
import { swapInstructions, tokens, tokenAccount } from '../src/launch/trades.ts'
import { recordProgram, unpack, header } from '../src/launch/record.ts'
import { uploadPlan } from '../src/launch/upload.ts'
import { blank } from '../src/launch/profile.ts'
import { checkBinary } from '../src/launch/mainnet.ts'
const graduation = process.argv.includes('--graduation')
const main = graduation || process.argv.includes('--mainnet')
const targets = graduation ? Array.from({ length: 401 }, (_, i) => String(i + 100)) : reserves
const chain = main ? networks.mainnet : networks.devnet
const PROGRAM = main ? chain.program : DEV_PROGRAM
const key = () => Keypair.generate(),
  user = key(),
  who = String(user.publicKey),
  partner = String(key().publicKey)
const dir = main ? '.build/launch-mainnet/' : '.build/launch/',
  read = (n) => fs.readFileSync(dir + n)
const guard = fs.readFileSync(
  process.env.MKI_GUARD ||
    (graduation ? 'public/builds/launch-guard-v2.so' : 'public/builds/launch-guard.so'),
)
if (graduation) {
  const meta = JSON.parse(fs.readFileSync('src/launch/graduation.json'))
  assert.equal(await sha(guard), meta.binary)
} else if (main) await checkBinary(guard)
const vm = new LiteSVM().withLogBytesLimit(23000n)
if (main) {
  const clock = vm.getClock()
  clock.slot = 487964890n
  clock.unixTimestamp = BigInt(Math.floor(Date.now() / 1000)) - 120n
  vm.setClock(clock)
}
vm.airdrop(who, graduation ? 1_200_000_000_000n : 50000000000n)
for (const [file, id, expected] of main
  ? [
      ['dbc', DBC, 'e2bfc853c1a1778dd8ee40ea9a0f3edf5587442360c57c685e7e3024ad0cad47'],
      [
        'metaplex',
        d.METAPLEX_PROGRAM_ID,
        '31f0a627dba051a938de650464e55cc5397a4be0fd496929c1f9cf02fe5e9011',
      ],
      ['damm', DAMM, 'd4fc8fcaab6d71d1515be7350324d5b767ccc3a68d16fd272809503b79e3c72f'],
      ['record', recordProgram, 'dbc470deb72b63724a7faf7d27c3b82ac6f6f69b6d423fa1e8c503ea34beff15'],
    ]
  : [
      ['dbc', DBC, '5edf76d972abaf355048db5d9003bc4dfa843cd98a5f93785430dac371678ad3'],
      [
        'metaplex',
        d.METAPLEX_PROGRAM_ID,
        'bb0842f6d5740eabe8f9fb3b723b9ecd89cadf9f48ef9ad6a9dc6cfa8a9658e4',
      ],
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
async function execute(ixs, signers = [], shouldFail = false, failureProgram = PROGRAM) {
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
    assert(log.includes(failureProgram + ' failed'), log)
    return log.split('\n').at(-1)
  }
  return Number(result.computeUnitsConsumed())
}
async function launch(spec, change, failureProgram) {
  const mint = key(),
    cfg = key()
  const plan = await instructions(spec, who, String(cfg.publicKey), String(mint.publicKey), chain.name)
  const { ixs, terms } = plan
  if (change) await change(ixs, terms)
  const result = await execute(ixs, [cfg, mint], !!change, failureProgram)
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
const demo = { ...defaults, partner, reserve: graduation ? '500' : defaults.reserve }
if (main) {
  const profile = {
    ...blank,
    name: demo.name,
    symbol: demo.symbol,
    website: 'https://mki-antt.network/',
    description: 'MKI '.repeat(60),
    twitter: '@example',
    telegram: 't.me/example',
  }
  const plan = await uploadPlan(who, profile, {
    main: true,
    chain,
    readiness: async () => {},
    rpc: async (method, [n]) => {
      if (method === 'getAccountInfo') return { value: null }
      if (method === 'getMinimumBalanceForRentExemption')
        return Number(vm.minimumBalanceForRentExemption(BigInt(n)))
      if (method === 'getBalance') return { value: Number(vm.getBalance(who)) }
      throw Error(method)
    },
  })
  for (const step of plan.steps) await execute(step.ixs)
  const sealed = acc(plan.record)
  assert.equal(String(sealed.owner), recordProgram)
  assert.equal(unpack(sealed.data).symbol, profile.symbol)
  assert.deepEqual(Buffer.from(sealed.data.subarray(header)), Buffer.from(plan.payload))
  demo.uri = plan.uri
  console.log('Verified sealed mainnet profile in LiteSVM', plan.uri)
}
const terms = await launch(demo)
demo.uri = '' // Leave packet room for intentional account and instruction mutations.
for (const supply of supplies)
  for (const reserve of targets)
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
  { ...demo, reserve: graduation ? '499' : '0.1' },
  changeConfig((c) => Object.assign(c, shape(demo))),
)
if (graduation) {
  // DBC detects this inconsistent supply before invoking the guard.
  await launch(
    demo,
    changeConfig((c) => {
      c.migrationQuoteThreshold -= 1n
    }),
    DBC,
  )
  for (const id of [0x0101, 0x1fff, 0x2000, 0x2322, 0xffff]) {
    await launch(demo, (ixs) => ixs[4].data.writeUInt16BE(id, 0))
  }
  await launch(
    demo,
    changeConfig((c) => {
      c.curve[0].liquidity -= 1n
    }),
  )
}
const transport = async ({ payload: { id, method, params } }) => {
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
}
const rpc = k.createSolanaRpcFromTransport(transport)
globalThis.fetch = async (url, init) => {
  assert.equal(String(url), chain.url)
  const result = await transport({ payload: JSON.parse(init.body) })
  return new Response(
    JSON.stringify(result, (_, v) => (typeof v === 'bigint' ? Number(v) : v)),
    { headers: { 'content-type': 'application/json' } },
  )
}
const client = new d.DynamicBondingCurveClient(rpc)
const payer = k.createNoopSigner(who),
  pool = terms.pool
const migrate = async (early = false) => {
  const r = await client.migration.migrateToDammV2({ payer, pool })
  return execute(
    [ComputeBudgetProgram.setComputeUnitLimit({ units: 750000 }), ...r.instructions.map(toWeb3)],
    [r.firstPositionNftKeypair, r.secondPositionNftKeypair],
    early,
    DBC,
  )
}
if (graduation) {
  assert.match(await migrate(true), /0x1786/)
  const before = decodeLaunch(acc(terms.config), acc(pool), acc(terms.mint), terms)
  assert.equal(before.quote, 0n)
  assert(!before.migrated)
  console.log('Blocked early migration before the reserve was reached')
}
const r = await client.pool.swap2({
  owner: payer,
  pool,
  swapBaseForQuote: false,
  swapMode: d.SwapMode.PartialFill,
  amountIn: graduation ? 510_000_000_000n : 11000000n,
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

if (main) {
  const second = await launch({ ...demo, uri: '', reserve: graduation ? '237' : '0.1' })
  const pair = await d.deriveDammV2PoolAddress(DAMM_CONFIG, second.mint, WSOL)
  const checkTrade = async (t, amm, side, input, creatorBuy = false) => {
    const clock = vm.getClock()
    clock.unixTimestamp += 5n
    clock.slot += 12n
    vm.setClock(clock)
    const balance = () => tokens(acc(tokenAccount(who, t.mint)), who, t.mint)
    const before = balance()
    const report = {
      terms: t,
      current: decodeLaunch(acc(t.config), acc(t.pool), acc(t.mint), t),
      observedSlot: Number(vm.getClock().slot),
      amm,
    }
    const { trade, ixs } = await swapInstructions(report, who, before, { side, input, creatorBuy })
    const prior = vm.getBalance(who)
    await execute(ixs)
    const actual = side === 'Buy' ? balance() - before : vm.getBalance(who) - prior + 5000n
    assert(actual >= trade.minimum)
    if (side === 'Sell') assert.equal(balance(), before - input)
    console.log(
      'Verified',
      trade.venue,
      creatorBuy ? 'creator buy' : side,
      'output',
      actual,
      'minimum',
      trade.minimum,
    )
    return balance()
  }
  const balance = await checkTrade(second, pair, 'Buy', 2000000n, true)
  await checkTrade(second, pair, 'Sell', balance / 4n)
  const left = await checkTrade(terms, amm, 'Buy', 100000n)
  await checkTrade(terms, amm, 'Sell', left / 50n)
}
