// Use finalized program images captured by launch:capture for the selected cluster. Never use a funded key in this suite.
import { LiteSVM, Rent, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { Keypair, ComputeBudgetProgram, SystemProgram } from '@solana/web3.js'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import * as k from '@solana/kit'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { defaults, supplies, reserves, sha, shares } from '../src/launch/policy.ts'
import { claimInstructions, checkClaimResult, checkClaimDebit } from '../src/launch/rewards.ts'
import { derivePositionNftAccount } from '@meteora-ag/cp-amm-sdk'
import { poolLock } from '../src/launch/client.ts'
import {
  instructions,
  shape,
  PROGRAM as DEV_PROGRAM,
  DBC,
  DAMM,
  DAMM_CONFIG,
  CUSTOM_CONFIG,
  WSOL,
  toWeb3,
  decodeLaunch,
  message,
  pk,
} from '../src/launch/venue.ts'
import { networks } from '../src/launch/networks.ts'
import { maxBuy, swapInstructions, tokens, tokenAccount } from '../src/launch/trades.ts'
import { recordProgram, unpack, header } from '../src/launch/record.ts'
import { uploadPlan } from '../src/launch/upload.ts'
import { blank } from '../src/launch/profile.ts'
import { checkBinary } from '../src/launch/mainnet.ts'
import { marketRow } from '../src/launch/explore-api.ts'
import { checkTransaction } from '../src/launch/relay-policy.ts'
import { testMint } from './launch-mint.mjs'
import { openingOrder } from '../src/launch/creator.ts'
const opening = process.argv.includes('--opening')
const graduation = opening || process.argv.includes('--graduation')
let vanity = opening ? await testMint() : null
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
    (opening
      ? 'public/builds/launch-guard-v3.so'
      : graduation
        ? 'public/builds/launch-guard-v2.so'
        : 'public/builds/launch-guard.so'),
)
if (graduation) {
  const meta = JSON.parse(
    fs.readFileSync(opening ? 'src/launch/opening.json' : 'src/launch/graduation.json'),
  )
  assert.equal(await sha(guard), meta.binary)
} else if (main) await checkBinary(guard)
const vm = new LiteSVM().withLogBytesLimit(23000n)
if (opening) vm.setRent(new Rent(2575n, 1, 50))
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
  ...(main ? [['custom', CUSTOM_CONFIG]] : []),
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
if (opening && process.argv.includes('--client')) {
  const { checkOpeningClient } = await import('./launch-opening-client.mjs')
  await checkOpeningClient(vm, user, guard, vanity)
  process.exit(0)
}
function acc(addr) {
  const a = vm.getAccount(addr)
  return a?.exists ? { owner: pk(a.programAddress), data: a.data } : null
}
const dec = k.getTransactionDecoder()
const proofs = new Map()
async function execute(ixs, signers = [], shouldFail = false, failureProgram = PROGRAM) {
  const tx = message(who, ixs, vm.latestBlockhash())
  tx.sign([user, ...signers.filter((x) => x.secretKey)])
  for (const s of signers.filter((x) => !x.secretKey)) {
    const [sig] = await s.signTransactions([dec.decode(tx.serialize())])
    tx.addSignature(pk(s.address), sig[s.address])
  }
  if (opening && !shouldFail && !ixs.some((x) => String(x.programId) === recordProgram)) {
    const wire = Buffer.from(tx.serialize()).toString('base64')
    const last = ixs.at(-1)
    const h = new Headers()
    if (String(last.programId) === PROGRAM) {
      const mint = String(last.keys[3].pubkey)
      proofs.set(mint, { sig: k.getBase58Decoder().decode(tx.signatures[0]), wire })
    }
    const proof = tx.message.staticAccountKeys.map((key) => proofs.get(String(key))).find(Boolean)
    if (proof) h.set('x-mki-launch', proof.sig)
    await checkTransaction('sendTransaction', [wire], h, async () => proof.wire)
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
async function launch(spec, change, failureProgram, commit = !vanity) {
  const mint = vanity || (opening ? await testMint() : key()),
    cfg = key()
  const plan = await instructions(
    spec,
    who,
    String(cfg.publicKey),
    String(mint.publicKey),
    chain.name,
    opening,
  )
  const { ixs, terms } = plan
  if (change) await change(ixs, terms)
  if (!change && !commit) {
    // A simulated bank leaves the reusable disposable vanity mint uninitialized.
    const tx = message(who, ixs, vm.latestBlockhash())
    tx.sign([user, cfg, mint])
    const result = vm.simulateTransaction(dec.decode(tx.serialize()))
    if (result instanceof FailedTransactionMetadata)
      throw Error(spec.supply + '/' + spec.reserve + ' ' + result.meta().logs().slice(-3).join(' '))
    const get = (id) => {
      const a = result.postAccounts().find((a) => a.address === id)
      return a && { owner: pk(a.programAddress), data: a.data }
    }
    decodeLaunch(get(terms.config), get(terms.pool), get(terms.mint), terms, true)
    const openingCap = (terms.start ** 2n * BigInt(spec.supply) * 1_000_000n + (1n << 127n)) >> 128n
    assert.equal(openingCap, 30_000_000_000n)
    return terms
  }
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
const demo = {
  ...defaults,
  partner,
  reserve: graduation ? '500' : defaults.reserve,
  ...(graduation ? { curveFeeBps: 375, poolFeeBps: 375, creatorPct: 100 } : {}),
}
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
const initialDemo = { ...demo }
const terms = await launch(demo)
demo.uri = '' // Leave packet room for intentional account and instruction mutations.
for (const supply of supplies)
  for (const reserve of targets)
    if (supply !== demo.supply || reserve !== demo.reserve) {
      const i = Number(reserve) - 100
      await launch({
        ...demo,
        supply,
        reserve,
        creatorPct: supply === supplies[0] ? 100 : 0,
        partner: '',
        ...(graduation ? { curveFeeBps: 25 + (i % 351), poolFeeBps: 375 - (i % 366) } : {}),
      })
    }
await launch(demo, (ixs) => {
  ixs.at(-1).data[2] ^= 1
})
await launch(demo, (ixs) => {
  ixs.at(-1).data[1]++
})
await launch(demo, (ixs) => {
  ixs.at(-1).keys[4].pubkey = key().publicKey
})
await launch(demo, (ixs) => {
  ixs.push(SystemProgram.transfer({ fromPubkey: user.publicKey, toPubkey: key().publicKey, lamports: 1 }))
})
const changeConfig = (change) => (ixs) => {
  const decoded = d.getCreateConfig2InstructionDataDecoder().decode(ixs.at(-3).data)
  change(decoded.configParameters)
  ixs.at(-3).data = Buffer.from(d.getCreateConfig2InstructionDataEncoder().encode(decoded))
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
  changeConfig((c) => Object.assign(c, shape(demo, opening))),
)
if (graduation) {
  // V2 fails in DBC. The v3 guard checks the precise threshold even when DBC accepts it.
  await launch(
    demo,
    changeConfig((c) => {
      c.migrationQuoteThreshold -= 1n
    }),
    opening ? PROGRAM : DBC,
  )
  await launch(
    demo,
    changeConfig((c) => {
      c.migratedPoolFee.poolFeeBps = 374
    }),
  )
  await launch(
    demo,
    changeConfig((c) => {
      c.poolFees.baseFee.cliffFeeNumerator = 37400000n
    }),
  )
  await launch(
    demo,
    changeConfig((c) => {
      c.migratedPoolFee.collectFeeMode = 1
    }),
  )
  for (const offset of [3, 5]) {
    await launch(demo, (ixs) => ixs.at(-1).data.writeUInt16LE(376, offset))
    await launch(demo, (ixs) => ixs.at(-1).data.writeUInt16LE(0, offset))
  }
  for (const id of [0x0101, 0x1fff, 0x2000, 0x2322, 0xffff]) {
    await launch(demo, (ixs) => ixs.at(-1).data.writeUInt16BE(id, 0))
  }
  await launch(
    demo,
    changeConfig((c) => {
      c.curve[0].liquidity -= 1n
    }),
  )
}
if (opening) {
  console.log('All 802 original-price and target combinations verified at 30 SOL')
  const wrong = key(),
    config = key()
  const badMint = await instructions(
    demo,
    who,
    String(config.publicKey),
    String(wrong.publicKey),
    chain.name,
    true,
  )
  if (!String(wrong.publicKey).endsWith('MKi')) await execute(badMint.ixs, [config, wrong], true)
  const orderSpec = {
    ...initialDemo,
    supply: 1_000_000_000,
    reserve: '397',
    creatorPct: 100,
    curveFeeBps: 250,
    poolFeeBps: 250,
  }
  const rent = Number(vm.minimumBalanceForRentExemption(165n))
  const order = await openingOrder(
    orderSpec,
    who,
    String(config.publicKey),
    String(vanity.publicKey),
    500_000_000n,
    rent,
  )
  await execute(order.setup, [config])
  const data = order.launch[5].data
  for (const [delta, program] of [
    [1n, DBC],
    [-1n, PROGRAM],
  ]) {
    data.writeBigUInt64LE(order.first.output + delta, 16)
    await execute(order.launch, [vanity], true, program)
    for (const addr of [order.terms.mint, order.terms.pool, order.terms.metadata, order.dest, order.wrap])
      assert(!acc(addr), 'Buy failure must roll back mint and pool')
    assert(acc(order.terms.config))
  }
  data.writeBigUInt64LE(order.first.output, 16)
  const tx = message(who, order.launch, vm.latestBlockhash())
  tx.sign([user, vanity])
  const sim = vm.simulateTransaction(dec.decode(tx.serialize()))
  if (sim instanceof FailedTransactionMetadata) throw Error(sim.meta().logs().slice(-3).join(' '))
  const get = (id) => {
    const a = sim.postAccounts().find((a) => a.address === id)
    return a && { owner: pk(a.programAddress), data: a.data }
  }
  const state = decodeLaunch(
    acc(order.terms.config),
    get(order.terms.pool),
    get(order.terms.mint),
    order.terms,
  )
  assert.equal(state.quote, order.first.net)
  assert.equal(tokens(get(order.dest), who, order.terms.mint), order.first.output)
  assert.equal(state.creatorFees, 10_000_000n)
  assert.equal(state.base + order.first.output, state.supply)
  console.log('Verified atomic first buy, two rollback cases, no prior trading and exact creator balance.')
  Object.assign(terms, await launch(initialDemo, undefined, undefined, true))
  vanity = null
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
  if (method === 'getMultipleAccounts') assert(params[0].length <= 10, 'Public RPC batch limit')
  if (method === 'getAccountInfo') result = { context: { slot: 0n }, value: raw(params[0]) }
  else if (method === 'getMultipleAccounts') result = { context: { slot: 0n }, value: params[0].map(raw) }
  else if (method === 'getTokenAccountsByOwner') {
    assert.equal(params[0], who)
    const all = await Promise.all(migratedPositions.map(derivePositionNftAccount))
    result = {
      context: { slot: 0n },
      value: all.map((pubkey) => ({ pubkey, account: raw(pubkey) })).filter((e) => e.account),
    }
    // Force a second position lookup batch. Only the real launch position matches.
    const sample = result.value[0].account
    for (let i = 0; i < 12; i++) {
      const bytes = Buffer.from(sample.data[0], 'base64')
      key().publicKey.toBuffer().copy(bytes, 0)
      result.value.unshift({
        pubkey: String(key().publicKey),
        account: { ...sample, data: [bytes.toString('base64'), 'base64'] },
      })
    }
  } else if (method === 'getEpochInfo') result = { epoch: 0n }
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
let migratedPositions = []
const migrate = async (early = false) => {
  const r = await client.migration.migrateToDammV2({ payer, pool })
  migratedPositions = [r.firstPositionNftKeypair.address, r.secondPositionNftKeypair.address]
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
  amountIn: graduation ? maxBuy(terms.threshold, terms.curveFeeBps) : 11000000n,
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
const amm = await d.deriveDammV2PoolAddress(terms.graduationConfig, terms.mint, WSOL)
assert.equal(String(acc(amm).owner), DAMM)
assert(poolLock(acc(amm), terms.mint, terms).fullyLocked)
if (graduation) assert.throws(() => poolLock(acc(amm), terms.mint, { ...terms, poolFeeBps: 374 }), /fee/)
console.log('Verified DAMM v2 pool', amm)
if (opening) {
  const { listing, pools } = marketRow({ terms, mint: terms.mint, amm }, [
    acc(terms.config),
    acc(pool),
    acc(terms.mint),
    acc(amm),
  ])
  assert.equal(listing.graduated, true)
  assert.equal(listing.raised, listing.target)
  assert.equal(pools.at(-1), amm)
  assert(listing.capSol > 30)
  console.log('Explore switched to DAMM v2 at graduation with 100% progress')
}

if (main) {
  const second = await launch({
    ...demo,
    uri: '',
    reserve: graduation ? '237' : '0.1',
    ...(graduation ? { curveFeeBps: 125, poolFeeBps: 250, creatorPct: 60 } : {}),
  })
  const pair = await d.deriveDammV2PoolAddress(second.graduationConfig, second.mint, WSOL)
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
  const left = await checkTrade(terms, amm, 'Buy', graduation ? 1_000_000_000n : 100000n)
  if (graduation) {
    const lock = poolLock(acc(amm), terms.mint, terms)
    const ata = tokenAccount(who, terms.mint)
    const report = () => ({ terms, current: readState(), amm })
    for (const action of ['Claim pre-bond', 'Claim post-bond']) {
      await assert.rejects(claimInstructions(report(), partner, action, null), /creator wallet/)
      const { claim, ixs, signers } = await claimInstructions(report(), who, action, acc(ata))
      assert.equal(claim.amount, action === 'Claim pre-bond' ? st.creatorFees : 29_999_999n)
      const before = vm.getBalance(who)
      await execute(ixs, signers)
      const debit = Number(before - vm.getBalance(who)),
        fee = 5000 * (1 + signers.length)
      const deposit = checkClaimResult(
        claim,
        terms,
        readState().creatorFees,
        acc(amm),
        claim.position ? acc(claim.position) : null,
        acc(ata),
      )
      checkClaimDebit(claim, deposit, fee, debit)
      assert.throws(() => checkClaimDebit(claim, deposit, fee, debit + 1))
      assert.deepEqual(poolLock(acc(amm), terms.mint, terms), lock)
      await assert.rejects(claimInstructions(report(), who, action, acc(ata)), /No claimable/)
      console.log(action, claim.amount, 'lamports paid, permanent lock unchanged')
    }
  }
  await checkTrade(terms, amm, 'Sell', left / 50n)
}
if (graduation) {
  // The creator can claim even without buying or previously opening a token account.
  const t = await launch({ ...demo, reserve: '114', creatorPct: 60, poolFeeBps: 25 })
  const buyer = key(),
    address = String(buyer.publicKey)
  vm.airdrop(address, 2_000_000_000n)
  const tx = await client.pool.swap2({
    owner: k.createNoopSigner(address),
    pool: t.pool,
    swapBaseForQuote: false,
    swapMode: d.SwapMode.ExactIn,
    amountIn: 1_000_000_000n,
    minimumAmountOut: 1n,
    referralTokenAccount: null,
  })
  const buy = message(address, tx.instructions.map(toWeb3), vm.latestBlockhash())
  buy.sign([buyer])
  assert(!(vm.sendTransaction(dec.decode(buy.serialize())) instanceof FailedTransactionMetadata))
  const current = () => decodeLaunch(acc(t.config), acc(t.pool), acc(t.mint), t)
  assert.equal(current().creatorFees, 18_000_000n)
  assert.equal(current().partnerFees, 12_000_000n)
  const ata = tokenAccount(who, t.mint)
  assert.equal(acc(ata), null)
  const report = { terms: t, current: current(), amm: null }
  await assert.rejects(claimInstructions(report, who, 'Claim post-bond', null), /not graduated/)
  const { claim, ixs, signers } = await claimInstructions(report, who, 'Claim pre-bond', null)
  const before = vm.getBalance(who)
  await execute(ixs, signers)
  const deposit = checkClaimResult(claim, t, current().creatorFees, null, null, {
    ...acc(ata),
    lamports: Number(vm.getBalance(ata)),
  })
  assert(deposit > 0)
  checkClaimDebit(claim, deposit, 5000, Number(before - vm.getBalance(who)))
  assert.equal(current().partnerFees, 12_000_000n)
  console.log('Creator without an initial buy claimed 60% of net fees and left the partner balance intact.')
}
