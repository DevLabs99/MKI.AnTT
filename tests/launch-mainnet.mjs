import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ComputeBudgetProgram, Keypair, SystemProgram, VersionedTransaction } from '@solana/web3.js'
import { mainnet, devnet, launchClient } from '../src/launch/client.ts'
import { checkAddresses, checkBinary, verifiedGuard, loader, payer } from '../src/launch/mainnet.ts'
import { reconstruct, payerProtection, verifyOperator } from '../src/launch/operator.ts'
import {
  cap,
  fee,
  estimate,
  checkEffect,
  nextStep,
  totalSteps,
  walletCost,
  deploymentReview,
  simulateStep,
} from '../src/launch/deploy.ts'
import { networks, routeNetwork, assertLocation, deploymentRoute } from '../src/launch/networks.ts'
import { defaults, reserves, supplies } from '../src/launch/policy.ts'
import { pk, message, instructions } from '../src/launch/venue.ts'
import { tokenMetadata } from '../src/launch/metadata-api.ts'
import { pack, link, recordProgram, header } from '../src/launch/record.ts'
import { blank } from '../src/launch/profile.ts'
import { uploadPlan } from '../src/launch/upload.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
const code = readFileSync('public/builds/launch-guard.so')
const rent = { program: 422300, buffer: 28502675, data: 28523275 }
const hash = '11111111111111111111111111111111'
const address = () => String(Keypair.generate().publicKey)
const acct = (data, executable = false) => ({ owner: loader, executable, data, lamports: rent.buffer })
const buffer = (bytes) => acct(Buffer.concat([Buffer.from([1, 0, 0, 0, 1]), pk(payer).toBuffer(), bytes]))
const program = acct(Buffer.concat([Buffer.from([2, 0, 0, 0]), pk(pins.data).toBuffer()]), true)
const programData = acct(
  Buffer.concat([Buffer.from([3, 0, 0, 0, 30, 0, 0, 0, 0, 0, 0, 0, 1]), pk(pins.vault).toBuffer(), code]),
)
const lag = { code: -32016, message: 'Minimum context slot has not been reached' }
const reply = (result) => Response.json({ id: 1, jsonrpc: '2.0', result })
const behind = () => Response.json({ id: 1, jsonrpc: '2.0', error: lag })
test('Lagging mainnet reads retain finalized commitment, slot, header slice and history limit', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const request = JSON.parse(init.body)
    calls.push({ url, ...request })
    if (calls.length % 2) return behind()
    return reply(request.method === 'getMultipleAccounts' ? { context: { slot: 51 }, value: [null] } : [])
  })
  assert.equal((await mainnet.multiple([pins.program], 50, true)).slot, 51)
  const opts = { minContextSlot: 51, commitment: 'finalized', limit: 200 }
  assert.deepEqual(await mainnet.rpc('getSignaturesForAddress', [pins.buffer, opts]), [])
  assert.equal(calls.length, 4)
  assert.deepEqual(calls[0], calls[1])
  assert.deepEqual(calls[2], calls[3])
  assert.deepEqual(calls[1].params[1], {
    commitment: 'finalized',
    minContextSlot: 50,
    encoding: 'base64',
    dataSlice: { offset: 0, length: 45 },
  })
  assert.deepEqual(calls[3].params[1], opts)
})
test('Slot lag never replays a simulation or send, and stale account data fails closed', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body)
    calls.push([url, method])
    return method === 'getMultipleAccounts' ? reply({ context: { slot: 49 }, value: [null] }) : behind()
  })
  for (const method of ['simulateTransaction', 'sendTransaction'])
    await assert.rejects(mainnet.rpc(method, ['test', { minContextSlot: 50 }]), /rejected/)
  await assert.rejects(mainnet.multiple([pins.program], 50), /Invalid finalized/)
  assert.deepEqual(
    calls,
    ['simulateTransaction', 'sendTransaction', 'getMultipleAccounts'].map((method) => [
      networks.mainnet.url,
      method,
    ]),
  )
})
test('Persistent slot lag only falls back to a verified mainnet read at the same floor', async (t) => {
  const client = launchClient('mainnet')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method, params } = JSON.parse(init.body)
    calls.push({ url, method, params })
    if (url === networks.mainnet.url) return behind()
    if (method === 'getGenesisHash') return reply(pins.genesis)
    return reply({ context: { slot: 50 }, value: [null] })
  })
  assert.equal((await client.multiple([pins.program], 50)).slot, 50)
  assert.equal(calls.length, 6)
  assert.deepEqual(calls[4], { url: networks.mainnet.backup, method: 'getGenesisHash', params: [] })
  assert.deepEqual(calls[5], { ...calls[0], url: networks.mainnet.backup })
})
test('Failed refresh keeps the finalized receipt and refuses a backup on the wrong chain', async (t) => {
  const raw = JSON.stringify({ sig: '1'.repeat(88), expiry: 200 })
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const slot = Math.max(...Object.values(pins.venueSlots)) + 1
  const reads = []
  let removed = false
  globalThis.window = {}
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => raw,
      removeItem: () => {
        removed = true
      },
    },
  })
  t.after(() => {
    delete globalThis.window
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage)
    else delete globalThis.localStorage
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method, params } = JSON.parse(init.body)
    if (method === 'getGenesisHash')
      return reply(url === networks.mainnet.url ? pins.genesis : networks.devnet.genesis)
    if (method === 'getSignatureStatuses')
      return reply({ value: [{ confirmationStatus: 'finalized', slot }] })
    reads.push([url, method, params[1].minContextSlot])
    return behind()
  })
  await assert.rejects(deploymentReview(code), /still catching up/)
  assert.deepEqual(reads, Array(4).fill([networks.mainnet.url, 'getMultipleAccounts', slot]))
  assert.equal(removed, false)
})
test('Mainnet is explicit, receipts, explorers and token profiles are scoped by chain', async () => {
  assert.equal(routeNetwork('#launch'), 'devnet')
  assert.equal(routeNetwork('#launch/sig'), 'devnet')
  assert.equal(routeNetwork('#launch/mainnetX'), 'devnet')
  assert.equal(routeNetwork('#launch/mainnet'), 'mainnet')
  assert.equal(routeNetwork(deploymentRoute), 'mainnet')
  assert.equal(mainnet.explorer('sig', true), 'https://explorer.solana.com/tx/sig')
  assert.match(devnet.explorer('sig', true), /cluster=devnet/)
  const mint = address(),
    cfg = address(),
    actor = address(),
    partner = address()
  const url = link(pk(actor).toBytes(), 'mainnet')
  assert.match(url, /\.network\/t\//)
  assert.equal(url.length, 70)
  for (const supply of supplies)
    for (const reserve of reserves) {
      const spec = {
        ...defaults,
        name: 'A'.repeat(32),
        symbol: 'B'.repeat(10),
        supply,
        reserve,
        partner,
        uri: url,
      }
      const plan = await instructions(spec, actor, cfg, mint, 'mainnet')
      assert.equal(plan.terms.cluster, pins.genesis)
      assert.equal(plan.terms.guard, pins.program)
      assert.equal(String(plan.ixs.at(-1).programId), pins.program)
      assert(message(actor, plan.ixs, hash).serialize().length <= 1232)
      await assert.rejects(instructions(spec, actor, cfg, mint), /different network/)
    }
  await assert.rejects(
    instructions({ ...defaults, uri: link(pk(actor).toBytes()) }, actor, cfg, mint, 'mainnet'),
    /different network/,
  )
  const dev = await instructions(defaults, actor, cfg, mint)
  const main = await instructions(defaults, actor, cfg, mint, 'mainnet')
  assert.notEqual(dev.hash, main.hash)
})
test('No mainnet upload or launch on devnet genesis, no wallet or broadcast', async (t) => {
  const log = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, networks.mainnet.url)
    const { method } = JSON.parse(init.body)
    log.push(method)
    return Response.json({ jsonrpc: '2.0', id: 1, result: networks.devnet.genesis })
  })
  await assert.rejects(mainnet.prepare(defaults, payer), /Wrong network/)
  await assert.rejects(
    uploadPlan(payer, { ...blank, ...defaults, description: 'test' }, mainnet),
    /Wrong network/,
  )
  await assert.rejects(
    mainnet.signSend(
      { actor: payer },
      { publicKey: pk(payer), signTransaction: () => assert.fail('wallet invoked') },
      () => {},
    ),
    /Wrong network/,
  )
  assert.deepEqual(log, ['getGenesisHash', 'getGenesisHash', 'getGenesisHash'])
})
test('Origin and cluster changes interrupt a wallet review', () => {
  const prior = globalThis.window
  try {
    const win = { location: { hash: deploymentRoute, origin: 'https://mki-antt.network' } }
    globalThis.window = win
    win.self = win.top = win
    assertLocation('mainnet', deploymentRoute)
    win.location.hash = '#launch'
    assert.throws(() => assertLocation('mainnet', deploymentRoute))
    win.location.hash = deploymentRoute
    win.top = {}
    assert.throws(() => assertLocation('mainnet'))
    win.top = win
    win.location.origin = 'https://example.com'
    assert.throws(() => assertLocation('mainnet'))
  } finally {
    if (!prior) delete globalThis.window
    else globalThis.window = prior
  }
})
test('Mainnet sealed profile decoder refuses devnet data and unsealed records', async (t) => {
  const uri = link(pk(payer).toBytes(), 'mainnet')
  let genesis = networks.devnet.genesis
  const data = Buffer.concat([
    Buffer.of(1),
    Buffer.alloc(header - 1),
    pack({ ...defaults, ...blank, website: 'https://example.com' }),
  ])
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body)
    assert([networks.mainnet.url, networks.mainnet.backup].includes(url))
    return Response.json({
      jsonrpc: '2.0',
      id: 1,
      result:
        method === 'getGenesisHash'
          ? genesis
          : {
              value: { owner: recordProgram, executable: false, data: [data.toString('base64'), 'base64'] },
            },
    })
  })
  assert.equal((await tokenMetadata(new Request(uri))).status, 503)
  genesis = pins.genesis
  const result = await tokenMetadata(new Request(uri))
  assert.equal((await result.json()).symbol, defaults.symbol)
  assert.equal((await tokenMetadata(new Request(uri, { method: 'HEAD' }))).status, 200)
  assert.equal((await tokenMetadata(new Request(uri, { method: 'POST' }))).status, 405)
  data[1] = 1
  assert.notEqual((await tokenMetadata(new Request(uri))).status, 200)
})
test('Seeded accounts, exact code and vault are mandatory, authority or code drift stops signing', async () => {
  await checkAddresses()
  assert.equal(await verifiedGuard(program, programData, 31), 30)
  await assert.rejects(verifiedGuard(null, programData, 31))
  await assert.rejects(verifiedGuard(program, programData, 29))
  await assert.rejects(verifiedGuard(program, { ...programData, owner: pk(hash) }, 31))
  for (const pos of [4, 12, 13, 45, programData.data.length - 1]) {
    const bytes = Buffer.from(programData.data)
    bytes[pos] ^= 128
    await assert.rejects(verifiedGuard(program, acct(bytes), 31))
  }
  await assert.rejects(checkBinary(code.subarray(1)))
})
test('Finalized upload resumes exactly, with bounded wallet fees and room for Lighthouse on all packets', () => {
  let current = null,
    total = 0
  for (let i = 0; i < totalSteps; i++) {
    const s = nextStep(code, current, rent)
    assert.equal(s.index, i)
    total += s.debit
    const tx = message(payer, s.ixs, hash)
    const base = reconstruct(s.ixs, hash, tx)
    assert.equal(base.cost, fee)
    assert.deepEqual(base.tx.serialize(), tx.serialize())
    const protectedTx = message(
      payer,
      [
        ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100000 }),
        ComputeBudgetProgram.setComputeUnitLimit({ units: 120000 }),
        ...s.ixs.slice(2),
        payerProtection(1000000),
      ],
      hash,
    )
    assert(protectedTx.serialize().length <= 1232)
    const alt = reconstruct(s.ixs, hash, protectedTx)
    assert.equal(alt.cost, 17000)
    assert.equal(alt.floor, 1000000)
    assert.deepEqual(alt.tx.serialize(), protectedTx.serialize())
    if (s.after) current = buffer(s.after)
    else {
      assert.equal(i, totalSteps - 1)
      assert.deepEqual(current.data.subarray(37), code)
      assert.equal(String(s.ixs.at(-1).keys[2].pubkey), pins.vault)
    }
  }
  assert.equal(total, estimate(rent))
  assert(total <= cap)
  assert.equal(totalSteps, 14)
})
test('Final deployment accepts only closed accounts or a drained, unchanged loader header', async () => {
  const step = nextStep(code, buffer(code), rent)
  assert.equal(step.index, totalSteps - 1)
  const pay = { ...acct(Buffer.alloc(0)), owner: SystemProgram.programId }
  const before = pay.lamports + step.debit
  const drained = { ...buffer(Buffer.alloc(0)), lamports: 0 }
  const empty = { ...drained, data: Buffer.alloc(0) }
  const check = (buf, pd = programData, payerBefore = before) =>
    checkEffect(step, payerBefore, [pay, buf, program, pd], 30)
  // Committed bank state, empty RPC account, and the pre-cleanup simulation.
  for (const buf of [null, empty, { ...empty, owner: SystemProgram.programId }, drained]) await check(buf)
  for (const buf of [
    { ...drained, lamports: 1 },
    { ...empty, lamports: 1 },
    { ...drained, executable: true },
    { ...drained, owner: SystemProgram.programId },
    { ...drained, data: drained.data.subarray(0, 36) },
    { ...drained, data: Buffer.concat([drained.data, Buffer.alloc(1)]) },
    { ...buffer(code), lamports: 0 },
  ])
    await assert.rejects(check(buf), /reclaim the buffer/)
  for (const offset of [0, 4, 5, 36]) {
    const data = Buffer.from(drained.data)
    data[offset] ^= 1
    await assert.rejects(check({ ...drained, data }), /reclaim the buffer/)
  }
  await assert.rejects(check(drained, programData, before + 1), /payer debit/)
  for (const offset of [13, 45]) {
    const data = Buffer.from(programData.data)
    data[offset] ^= 1
    await assert.rejects(check(drained, { ...programData, data }), /authority mismatch|reviewed build/)
  }
})
test('Step 14 retries only a missing blockhash once and still validates the unsigned result', async (t) => {
  const step = nextStep(code, buffer(code), rent)
  const pay = { ...acct(Buffer.alloc(0)), owner: SystemProgram.programId }
  const drained = { ...buffer(Buffer.alloc(0)), lamports: 0 }
  const accounts = [pay, drained, program, programData].map((a) => ({
    ...a,
    owner: String(a.owner),
    data: [a.data.toString('base64'), 'base64'],
  }))
  const review = { step, balance: pay.lamports + step.debit, slot: 29 }
  const simulations = []
  let errors = ['BlockhashNotFound']
  let blockhashSlot = 42
  const delays = []
  t.mock.method(globalThis, 'setTimeout', (resolve, delay) => {
    delays.push(delay)
    queueMicrotask(resolve)
  })
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { method, params } = JSON.parse(init.body)
    if (method === 'getLatestBlockhash')
      return reply({
        context: { slot: blockhashSlot },
        value: { blockhash: hash, lastValidBlockHeight: 150 },
      })
    if (method === 'getFeeForMessage') return reply({ value: fee })
    assert.equal(method, 'simulateTransaction')
    simulations.push(params)
    const err = errors.shift()
    return reply({
      context: { slot: err ? 30 : blockhashSlot + 1 },
      value: err ? { err } : { err: null, accounts, unitsConsumed: 5340 },
    })
  })
  assert.equal((await simulateStep(review)).compute, 5340)
  assert.equal(simulations.length, 2)
  assert.equal(simulations[0][1].sigVerify, false)
  assert.deepEqual(simulations[0], simulations[1])
  assert.deepEqual(delays, [7200])
  blockhashSlot = 90
  errors = ['BlockhashNotFound', 'BlockhashNotFound']
  await assert.rejects(simulateStep(review), /BlockhashNotFound/)
  assert.equal(simulations.length, 4)
  assert.deepEqual(delays, [7200, 10000])
  errors = ['AccountNotFound']
  await assert.rejects(simulateStep(review), /AccountNotFound/)
  assert.equal(simulations.length, 5)
  accounts[1].lamports = 1
  await assert.rejects(simulateStep(review), /reclaim the buffer/)
  blockhashSlot = review.slot - 1
  await assert.rejects(simulateStep(review), /fresh deployment blockhash/)
  assert.equal(delays.length, 2)
  assert.equal(simulations.length, 6)
})
test('Wrong buffer, out-of-policy fee and unexpected simulated debits stop deployment', async () => {
  const s = nextStep(code, null, rent)
  const pay = acct(Buffer.alloc(0))
  pay.owner = SystemProgram.programId
  pay.lamports = 12000000
  await checkEffect(s, pay.lamports + s.debit, [pay, buffer(s.after), null, null], 70)
  await assert.rejects(checkEffect(s, pay.lamports + s.debit + 1, [pay, buffer(s.after), null, null], 70))
  for (const offset of [0, 4, 5, 37, 37 + 513]) {
    const b = buffer(s.after)
    b.data[offset] ^= 1
    assert.throws(() => nextStep(code, b, rent))
  }
  assert.throws(() => estimate({ ...rent, data: 30000000 }))
  assert.throws(() => walletCost(cap, fee, fee + 1))
  assert.throws(() => walletCost(estimate(rent), fee, 65001))
  assert.equal(walletCost(estimate(rent), fee, 8000).total, estimate(rent) + 2000)
})
test('Refuse wallet-injected transfers, excessive prices, changed data or signers and invalid signatures', async () => {
  const { ixs } = nextStep(code, null, rent)
  const tx = message(payer, ixs, hash)
  const edit = (fn) => {
    const t = VersionedTransaction.deserialize(tx.serialize())
    fn(t.message)
    assert.throws(() => reconstruct(ixs, hash, t))
  }
  edit((m) => (m.recentBlockhash = address()))
  edit((m) => (m.staticAccountKeys[0] = pk(address())))
  edit((m) => (m.compiledInstructions[2].data[4] ^= 1))
  edit((m) => m.header.numReadonlyUnsignedAccounts--)
  edit((m) => m.compiledInstructions[1].data.fill(255, 1))
  const bad = payerProtection(1000)
  bad.data[2] ^= 1
  const transfer = SystemProgram.transfer({ fromPubkey: pk(payer), toPubkey: pk(address()), lamports: 1 })
  for (const ix of [bad, transfer])
    assert.throws(() => reconstruct(ixs, hash, message(payer, [...ixs, ix], hash)))
  await assert.rejects(
    verifyOperator({ publicKey: pk(payer), signTransaction: async (t) => t }, ixs, tx),
    /invalid/,
  )
})
