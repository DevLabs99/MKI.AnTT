// Look up a signature independently of any supplied snapshot. Rebuild the
// signed message before reporting a match. No explorer path accepts a wallet.
import { Buffer } from 'buffer'
import { Transaction, type TransactionResponse } from '@solana/web3.js'
import { getBase58Encoder } from '@solana/kit'
import { devnetConnection } from './deployment.ts'
import { digest } from './engine.ts'
import {
  build,
  compose,
  devnet,
  deployment,
  price,
  type Order14,
  type Route,
  type Snapshot,
} from './transactions.ts'
import type { Evidence } from './transaction-sdk.ts'

import { composePilot, build as pilotBuild } from './pilot-policy.ts'
export async function decodeSigned(
  signature: string,
  rec: TransactionResponse,
  snapshot?: Snapshot,
  pilot = false,
) {
  const models = pilot ? pilotBuild.models : build.models
  const { message, signatures } = rec.transaction
  const tx = Transaction.populate(message, signatures)
  if (signatures[0] !== signature || signatures.length !== 1 || !tx.verifySignatures() || !tx.feePayer)
    throw Error('Could not verify the signed message.')
  const n = tx.instructions.length
  if (n < (pilot ? 5 : 3) || n > (pilot ? 9 : 7)) throw Error('Expected a guarded Meteora swap.')
  const [pre, swap, post] = tx.instructions.slice(-3),
    t = pre.data
  if (
    t.length !== (pilot ? 184 : 168) ||
    t[0] !== (pilot ? 16 : 14) ||
    t[1] > 1 ||
    t[2] > 1 ||
    t[3] > 3 ||
    pre.keys.length !== (pilot ? 11 : 10) ||
    post.data.length !== 1 ||
    post.data[0] !== (pilot ? 17 : 15) ||
    t.subarray(104, 136).toString('hex') !== models
  )
    throw Error(pilot ? 'No matching pilot certificate.' : 'No matching v1.4 model commitment.')
  const at = (i: number) => String(pre.keys[i].pubkey)
  const program = String(pre.programId),
    trader = at(0),
    from = at(3),
    to = at(4),
    pool = at(5)
  const word = (i: number) => t.readBigUInt64LE(i)
  const request: Order14 = {
    pool,
    amount: String(word(t[2] ? 16 : 8)),
    mode: t[2] ? 'out' : 'in',
    side: String(swap.keys[6]?.pubkey) === from ? 'AtoB' : 'BtoA',
    tolerance: String(t.readUInt16LE(4)),
  }
  const stateId = t.subarray(136, 168).toString('hex')
  const policy = {
    pools: [pool],
    mints: [from, to],
    perTrade: String(word(56)),
    daily: String(word(64)),
    reserve: String(word(72)),
    maxSlippageBps: String(t.readUInt16LE(6)),
  }
  const quote: Route = {
    from,
    to,
    request,
    stateId,
    slot: Number(word(80)),
    input: String(word(8)),
    out: String(word(16)),
    maximum: String(word(8) + (t[2] ? word(24) : 0n)),
    minimum: String(word(16) - (t[2] ? 0n : word(24))),
    venue: t[1] ? 'DAMM v2' : 'DLMM',
    fee: String(word(88)),
    feeMint: word(96) === 0n ? from : to,
    decimals: [],
    bins: [],
    instruction: {
      program: String(swap.programId),
      data: swap.data.toString('base64'),
      accounts: swap.keys.map((k) => ({
        address: String(k.pubkey),
        role: Number(k.isWritable) + 2 * Number(k.isSigner),
      })),
    },
  }
  const created = (i: number) =>
    tx.instructions
      .slice(0, n - 3)
      .some((ix) => ix.keys.length === 6 && String(ix.keys[1].pubkey) === at(i))
  const topup = t[3] === 3 ? tx.instructions[n - 5].data.readBigUInt64LE(4) : 0n
  const state = {
    beforeIn: t[3] === 1 ? 0n : word(40) - topup,
    beforeOut: word(48),
    createIn: created(1),
    createOut: created(2),
    spent: 0n,
  }
  if (snapshot && (await digest(JSON.stringify(snapshot))) !== stateId)
    throw Error('Receipt snapshot differs from the signed state hash.')
  const selected = snapshot ? await price(request, snapshot, trader) : quote
  const rebuilt = pilot
    ? composePilot(
        program,
        trader,
        selected,
        policy,
        state,
        String(word(168)),
        String(word(176)),
        tx.instructions[0].data.readUInt32LE(1),
        Number(tx.instructions[1].data.readBigUInt64LE(1)),
      ).tx
    : compose(program, trader, selected, policy, state).tx
  rebuilt.recentBlockhash = message.recentBlockhash
  if (!rebuilt.serializeMessage().equals(message.serialize()))
    throw Error('Reconstructed transaction differs from the signature.')
  if (!rec.meta) throw Error('Missing transaction metadata.')
  const ok = rec.meta.err === null
  const logs = rec.meta.logMessages ?? []
  const prefix = 'Program return: ' + program + ' '
  const encoded = [...logs]
    .reverse()
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
  const result = Buffer.from(encoded ?? '', 'base64')
  if (
    ok &&
    (result.length !== 32 || logs.filter((l) => l === 'Program ' + program + ' success').length !== 2)
  )
    throw Error('Missing the final guard result. RPC logs may be truncated.')
  const paid = ok ? result.readBigUInt64LE(0) : 0n,
    received = ok ? result.readBigUInt64LE(8) : 0n
  if (
    ok &&
    (rec.slot < quote.slot ||
      rec.slot > quote.slot + 150 ||
      paid === 0n ||
      paid > BigInt(quote.maximum) ||
      received < BigInt(quote.minimum) ||
      result.readBigUInt64LE(24) < paid ||
      result.readBigUInt64LE(24) > word(64) ||
      (t[2] ? received !== word(16) : paid !== word(8)))
  )
    throw Error('Guard result does not satisfy the signed terms.')
  // A temporary native ATA may be created and closed inside the transaction.
  // All other accounts have independent pre/post balances in RPC metadata.
  if (ok)
    for (const i of [1, 2]) {
      if (t[3] === i) continue
      const index = message.accountKeys.findIndex((k) => String(k) === at(i))
      const read = (balances: typeof rec.meta.preTokenBalances) =>
        balances?.find((b) => b.accountIndex === index)
      const a = read(rec.meta.preTokenBalances),
        b = read(rec.meta.postTokenBalances)
      if (
        !b ||
        b.mint !== at(i + 2) ||
        b.owner !== trader ||
        (a && (a.mint !== b.mint || a.owner !== trader)) ||
        BigInt(a?.uiTokenAmount.amount ?? 0) + (i === 1 ? topup : 0n) !== word(i === 1 ? 40 : 48) ||
        BigInt(b.uiTokenAmount.amount) - BigInt(a?.uiTokenAmount.amount ?? 0) !==
          (i === 1 ? topup - paid : received)
      )
        throw Error('Token balance metadata disagrees with settlement.')
    }
  return {
    signature,
    program,
    slot: rec.slot,
    ok,
    error: rec.meta.err,
    networkFee: rec.meta.fee,
    paid: String(paid),
    received: String(received),
    used: ok ? String(result.readBigUInt64LE(24)) : null,
    trader,
    quote,
    policy,
    modelHash: models,
    messageHash: await digest(message.serialize()),
    reproduced: !!snapshot,
  }
}
export async function inspectSwap(input: string | Evidence, rpc = devnetConnection()) {
  if (typeof input !== 'string' && (input?.format !== 'mki.transaction/1' || !input.snapshot))
    throw Error('Choose a v1.4 transaction receipt.')
  const sig = typeof input === 'string' ? input : input.signature
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(sig) || getBase58Encoder().encode(sig).length !== 64)
    throw Error('Enter a Solana transaction signature.')
  await devnet(rpc)
  const rec = await rpc.getTransaction(sig, { commitment: 'confirmed' })
  if (!rec) throw Error('No confirmed devnet transaction found yet. Check again shortly.')
  const result = await decodeSigned(sig, rec, typeof input === 'string' ? undefined : input.snapshot)
  const installed = await deployment(rpc, result.program, rec.slot)
  if (installed.deployedSlot >= rec.slot)
    throw Error('The current guard deployment cannot attest to this earlier slot.')
  const status = (await rpc.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0]
  if (
    !status ||
    status.slot !== rec.slot ||
    (status.err === null) !== result.ok ||
    !['confirmed', 'finalized'].includes(status.confirmationStatus ?? '')
  )
    throw Error('RPC signature status is unavailable or inconsistent.')
  return {
    ...result,
    status: status.confirmationStatus,
    authority: installed.authority,
    guardHash: build.binary,
  }
}
