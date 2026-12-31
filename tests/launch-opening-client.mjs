// Offline JSON-RPC adapter over the same LiteSVM bank as launch-vm. Only disposable keys can sign.
// Exercise the production launch planner, both wallet reviews, signed simulations and receipt checks.
import assert from 'node:assert/strict'
import * as sq from '@sqds/multisig'
import { SystemProgram, VersionedTransaction } from '@solana/web3.js'
import { getTransactionDecoder, getBase58Decoder } from '@solana/kit'
import { FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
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
  globalThis.fetch = async (_url, opts) => {
    const { method, params, id } = JSON.parse(opts.body)
    try {
      return Response.json({ jsonrpc: '2.0', id, result: stub(method, params) })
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
    const config = await mainnet.signSend(setup, wallet, () => {})
    assert.equal(await mainnet.waitFinal(config), slot)
    assert.equal(read(setup.terms.mint), null)
    assert.equal(read(setup.terms.pool), null)
    const plan = await mainnet.prepare(spec, who, undefined, mint, 500000000n)
    assert.equal(plan.action, 'Launch')
    assert.equal(plan.hash, setup.hash)
    assert.equal(plan.terms.config, setup.terms.config)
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
    const claim = await mainnet.prepareClaim(sig, who, 'Claim pre-bond')
    assert.equal(claim.claim.amount, 10000000n)
    await mainnet.signSend(claim, wallet, () => {})
    assert.equal((await mainnet.receipt(sig)).current.creatorFees, 0n)
    const skip = await mainnet.prepare(spec, who, undefined, await testMint(), 0n)
    assert.equal(skip.action, 'Launch')
    const empty = await mainnet.receipt(await mainnet.signSend(skip, wallet, () => {}))
    assert.equal(empty.first, undefined)
    assert.equal(empty.current.quote, 0n)
    assert.equal(records.size, 4)
    assert.deepEqual(failures, [])
    console.log(
      'Local wallet flow passed setup, retry, launch with buy, receipt, tampering, claim and no-buy launch',
    )
  } finally {
    globalThis.fetch = saved
  }
}
