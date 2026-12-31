// Offline JSON-RPC adapter over the same LiteSVM bank as launch-vm. Only disposable keys can sign.
// Exercise the production launch planner, both wallet reviews, signed simulations and receipt checks.
import assert from 'node:assert/strict'
import * as sq from '@sqds/multisig'
import { SystemProgram, VersionedTransaction } from '@solana/web3.js'
import { getTransactionDecoder, getBase58Decoder } from '@solana/kit'
import { FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { exploreApi } from '../src/launch/explore-api.ts'
import { WSOL } from '../src/launch/venue.ts'
import { launchRpc } from '../src/launch/gateway.ts'
import { mainnet } from '../src/launch/client.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
import { pk } from '../src/launch/venue.ts'
import { defaults } from '../src/launch/policy.ts'
import { tokenAccount } from '../src/launch/trades.ts'
import { testMint } from './launch-mint.mjs'
export async function checkOpeningClient(vm, user, guard, mint) {
  const slot = 488230001
  const actors = pins.operators.map(pk)
  const [initial] = sq.accounts.Multisig.fromArgs({
    createKey: actors[0],
    configAuthority: SystemProgram.programId,
    threshold: 2,
    timeLock: 0,
    transactionIndex: 2,
    staleTransactionIndex: 0,
    rentCollector: null,
    bump: 255,
    members: [actors[0], actors[2], actors[1]].map((key) => ({ key, permissions: { mask: 7 } })),
  }).serialize()
  const multi = Buffer.alloc(231)
  initial.copy(multi)
  function raw(owner, data, executable = false, lamports = 1) {
    return {
      owner,
      lamports: Number(lamports),
      executable,
      data: [Buffer.from(data).toString('base64'), 'base64'],
    }
  }
  const executable = (target) =>
    raw(pins.loader, Buffer.concat([Buffer.of(2, 0, 0, 0), pk(target).toBuffer()]), true)
  function header(n) {
    const h = Buffer.alloc(45)
    h.writeUInt32LE(3)
    h.writeBigUInt64LE(BigInt(n), 4)
    h[12] = 1
    pk(pins.vault).toBuffer().copy(h, 13)
    return h
  }
  const read = (id, post = []) => {
    const a = post.find((x) => x.address === id) || vm.getAccount(id)
    return a && a.exists !== false ? raw(a.programAddress, a.data, a.executable, a.lamports) : null
  }
  const who = String(user.publicKey),
    wallet = {
      publicKey: user.publicKey,
      async signTransaction(tx) {
        tx.sign([user])
        return tx
      },
    }
  const records = new Map()
  const stub = (method, [value, opt] = []) => {
    if (method === 'getGenesisHash') return pins.genesis
    if (method === 'getAccountInfo') return { context: { slot }, value: read(value) }
    if (method === 'getMultipleAccounts') {
      const result =
        value[0] === pins.program
          ? [
              executable(pins.data),
              raw(pins.loader, Buffer.concat([header(slot - 1), guard])),
              null,
              raw(pins.squads, multi),
              null,
              read(value[5]),
              read(value[6]),
            ]
          : opt.dataSlice
            ? [
                ...value.slice(4).map(executable),
                ...['dbc', 'damm', 'meta', 'record'].map((id) =>
                  raw(pins.loader, header(pins.venueSlots[id])),
                ),
              ]
            : value.map((id) => read(id))
      return { context: { slot }, value: result }
    }
    if (method === 'getLatestBlockhash')
      return { value: { blockhash: vm.latestBlockhash(), lastValidBlockHeight: 150 } }
    if (method === 'getBalance') return { value: Number(vm.getBalance(value)) }
    if (method === 'getMinimumBalanceForRentExemption')
      return Number(vm.minimumBalanceForRentExemption(BigInt(value)))
    if (method === 'getFeeForMessage') return { value: Buffer.from(value, 'base64')[1] * 5000 }
    if (method === 'getBlockHeight') return 1
    if (method === 'getTransaction') return records.get(value)
    if (method === 'getSignatureStatuses')
      return {
        value: value.map((id) =>
          records.has(id) ? { confirmationStatus: 'finalized', slot, err: null } : null,
        ),
      }
    if (method === 'simulateTransaction' || method === 'sendTransaction') {
      const bytes = Buffer.from(value, 'base64')
      const msg = VersionedTransaction.deserialize(bytes)
      const tx = getTransactionDecoder().decode(bytes)
      const send = method === 'sendTransaction'
      assert(bytes.length <= 1232)
      vm.withSigverify(send || opt.sigVerify)
      const out = send ? vm.sendTransaction(tx) : vm.simulateTransaction(tx)
      vm.withSigverify(true)
      if (out instanceof FailedTransactionMetadata) throw Error(out.meta().logs().slice(-5).join(' '))
      if (!send) {
        const post = out.postAccounts()
        return {
          value: {
            err: null,
            unitsConsumed: Number(out.meta().computeUnitsConsumed()),
            accounts: opt.accounts.addresses.map((id) => read(id, post)),
          },
        }
      }
      const sig = getBase58Decoder().decode(msg.signatures[0])
      const postTokenBalances = msg.message.staticAccountKeys.flatMap((key, accountIndex) => {
        const a = vm.getAccount(String(key))
        if (!a?.exists || a.data.length !== 165) return []
        const b = Buffer.from(a.data)
        return [
          {
            accountIndex,
            owner: String(pk(b.subarray(32, 64))),
            mint: String(pk(b.subarray(0, 32))),
            uiTokenAmount: { amount: String(b.readBigUInt64LE(64)) },
          },
        ]
      })
      records.set(sig, { slot, meta: { err: null, postTokenBalances }, transaction: [value, 'base64'] })
      return sig
    }
    throw Error('Unsupported local RPC ' + method)
  }
  const saved = globalThis.fetch
  const failures = []
  const unsigned = [],
    signed = [],
    fees = []
  let interruptSigned = true,
    rejectPreview = false
  const origin = 'https://mki-antt.network'
  const provider = 'https://mainnet.helius-rpc.com/?api-key=offline'
  globalThis.window = { location: { origin, hash: '#launch/mainnet' } }
  let primary = 0,
    sent = 0
  globalThis.fetch = async (_url, opts) => {
    const { method, params, id } = JSON.parse(opts.body)
    if (String(_url) === mainnet.chain.url) {
      primary++
      assert.equal(method, 'getGenesisHash')
      return new Response(null, { status: 403 })
    }
    if (String(_url) === origin + '/api/launch-rpc') {
      const headers = new Headers(opts.headers)
      headers.set('origin', origin)
      const r = await launchRpc(new Request(_url, { ...opts, headers }), provider)
      if (!r.ok)
        console.error('Relay rejected', method, r.status, JSON.stringify(params.at(-1))?.slice(0, 80))
      return r
    }
    assert.equal(String(_url), provider)
    if (method === 'sendTransaction') {
      sent++
      assert.equal(params[1].maxRetries, 0)
    }
    try {
      const respond = (result) => Response.json({ jsonrpc: '2.0', id, result })
      if (method === 'getLatestBlockhash') assert.equal(params[0].commitment, 'finalized')
      if (method === 'simulateTransaction') {
        const history = params[1].sigVerify ? signed : unsigned
        history.push(params)
        if (params[1].sigVerify ? interruptSigned : unsigned.length === 1 || rejectPreview)
          return respond({ value: { err: 'BlockhashNotFound' } })
      }
      if (method === 'getFeeForMessage') {
        fees.push(params)
        if (fees.length === 1) return respond({ value: null })
      }
      return respond(stub(method, params))
    } catch (err) {
      failures.push(err)
      return Response.json({ jsonrpc: '2.0', id, error: { message: err.message } })
    }
  }
  try {
    const spec = {
      ...defaults,
      supply: 1_000_000_000,
      reserve: '397',
      creatorPct: 100,
      curveFeeBps: 250,
      poolFeeBps: 250,
      name: '[PINGA.CL]',
      symbol: 'PINGA',
    }
    const setup = await mainnet.prepare(spec, who, undefined, mint, 500000000n)
    assert.equal(setup.action, 'Configure')
    assert.equal(setup.terms.mint, String(mint.publicKey))
    assert.equal(unsigned.length, 2)
    assert.deepEqual(unsigned[0], unsigned[1])
    assert.equal(fees.length, 2)
    assert.deepEqual(fees[0], fees[1])
    await assert.rejects(
      mainnet.signSend(setup, wallet, () => assert.fail('stale transaction submitted')),
      /Start a fresh review/,
    )
    assert.equal(signed.length, 1)
    assert.equal(records.size, 0)
    interruptSigned = false
    rejectPreview = true
    await assert.rejects(mainnet.prepare(spec, who, undefined, mint, 500000000n), /Start a fresh review/)
    assert.equal(unsigned.length, 4)
    assert.deepEqual(unsigned[2], unsigned[3])
    assert.equal(records.size, 0)
    rejectPreview = false
    const ready = await mainnet.prepare(spec, who, undefined, mint, 500000000n)
    assert.equal(ready.action, 'Configure')
    assert.equal(ready.terms.mint, setup.terms.mint)
    console.log(
      'Stale hash and fee retries are bounded and byte-identical, stale signed review stopped before send',
    )
    const config = await mainnet.signSend(ready, wallet, () => {})
    assert.equal(await mainnet.waitFinal(config), slot)
    assert.equal(read(setup.terms.mint), null)
    assert.equal(read(setup.terms.pool), null)
    const plan = await mainnet.prepare(spec, who, undefined, mint, 500000000n)
    assert.equal(plan.action, 'Launch')
    assert.equal(plan.hash, ready.hash)
    assert.equal(plan.terms.config, ready.terms.config)
    assert.equal(plan.terms.mint, setup.terms.mint)
    const retry = await mainnet.prepare(spec, who, undefined, mint, 500000000n)
    assert.equal(retry.hash, plan.hash)
    assert.equal(records.size, 1)
    const sig = await mainnet.signSend(retry, wallet, () => {})
    assert.equal(await mainnet.waitFinal(sig), slot)
    const receipt = await mainnet.receipt(sig)
    assert.equal(receipt.first.input, 500000000n)
    assert.equal(receipt.first.output, plan.first.output)
    assert.equal(receipt.hash, plan.hash)
    assert.equal(receipt.current.creatorFees, 10000000n)
    assert(read(tokenAccount(who, receipt.terms.mint)))
    const entry = records
      .get(sig)
      .meta.postTokenBalances.find((t) => t.owner === who && t.mint === receipt.terms.mint)
    entry.uiTokenAmount.amount = '0'
    await assert.rejects(() => mainnet.receipt(sig), /creator purchase/)
    entry.uiTokenAmount.amount = String(plan.first.output)
    window.location.hash += '/' + sig
    const claim = await mainnet.prepareClaim(sig, who, 'Claim pre-bond')
    assert.equal(claim.claim.amount, 10000000n)
    await mainnet.signSend(claim, wallet, () => {})
    assert.equal((await mainnet.receipt(sig)).current.creatorFees, 0n)
    window.location.hash = '#launch/mainnet'
    const skip = await mainnet.prepare(spec, who, undefined, await testMint(), 0n)
    assert.equal(skip.action, 'Launch')
    const empty = await mainnet.receipt(await mainnet.signSend(skip, wallet, () => {}))
    assert.equal(empty.first, undefined)
    assert.equal(empty.current.quote, 0n)
    assert.equal(records.size, 4)
    assert.deepEqual(failures, [])
    assert.equal(primary, 1)
    assert.equal(sent, 4)
    assert(mainnet.usingBackup)
    console.log(
      'Forced primary outage. Four signed transactions verified by MKI relay and executed once in the local VM.',
    )
    console.log(
      'Local wallet flow passed setup, retry, launch with buy, receipt, tampering, claim and no-buy launch',
    )
    // Feed actual signed v3 transactions from the VM to the production scanner.
    // Include unrelated setup/claim transactions and a failed launch mention.
    const launchedAt = Math.floor(Date.now() / 1000) - 42
    const calls = []
    globalThis.fetch = async (url, opts) => {
      if (url.startsWith('https://api.coingecko.com/'))
        return Response.json({ solana: { usd: 60, last_updated_at: launchedAt } })
      if (url.startsWith('https://api.dexscreener.com/'))
        return Response.json({
          pairs: [
            {
              chainId: 'solana',
              pairAddress: receipt.terms.pool,
              baseToken: { address: receipt.terms.mint },
              quoteToken: { address: WSOL },
              volume: { h24: 35 },
            },
          ],
        })
      const { method, params, id } = JSON.parse(opts.body)
      assert(method.startsWith('get'))
      calls.push(method)
      const history = [...records.keys()].map((signature) => ({
        signature,
        err: null,
        slot,
        blockTime: launchedAt,
      }))
      if (method === 'getSignaturesForAddress') {
        assert.equal(params[0], pins.program)
        assert.equal(params[1].commitment, 'finalized')
        history.push({ ...history[0], err: 'failed' })
      }
      const result = method === 'getSignaturesForAddress' ? history : stub(method, params)
      return Response.json({ jsonrpc: '2.0', id, result })
    }
    const page = await exploreApi(new Request(origin + '/api/launches'))
    assert.equal(page.status, 200)
    const { launches, next, incomplete } = await page.json()
    assert.equal(incomplete, false)
    assert.equal(next, null)
    assert.equal(calls.filter((m) => m === 'getTransaction').length, 4)
    assert.equal(launches.length, 2)
    const starter = launches.find((t) => t.sig === empty.sig)
    const bought = launches.find((t) => t.sig === sig)
    assert.equal(starter.capSol, 30)
    assert.equal(starter.capUsd, 1800)
    assert.equal(starter.raised, 0)
    assert.equal(starter.volume, null)
    assert.equal(bought.target, 397)
    assert.equal(bought.created, launchedAt * 1000)
    assert.equal(bought.volume, 35)
    assert(bought.capSol > 30 && bought.raised > 0 && bought.raised < 0.5)
    console.log(
      'Explore verified both signed launch receipts, price, progress, volume and creation time. Other transactions excluded.',
    )
  } finally {
    delete globalThis.window
    globalThis.fetch = saved
  }
}
