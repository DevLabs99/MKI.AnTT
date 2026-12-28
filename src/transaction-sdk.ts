// The high-level API only reads and submits on devnet. No provider signAndSend
// shortcut, opaque route bytes, remote signing capability or private key input.
import { Buffer } from 'buffer'
import { SYSVAR_CLOCK_PUBKEY, Transaction, VersionedTransaction, type AccountInfo } from '@solana/web3.js'
import { getBase58Decoder } from '@solana/kit'
import { devnetConnection, type Wallet } from './deployment.ts'
import { digest } from './engine.ts'
import { routeAddress } from './execution.ts'
import { SPL } from './settlement-client.ts'
import {
  build,
  compose,
  dailyAddress,
  deployment,
  devnetQuote,
  pk,
  type Order14,
  type Policy,
  type Route,
  type Snapshot,
} from './transactions.ts'
import { inspectSwap } from './transaction-explorer.ts'
export { inspectSwap }
export { compare, discover, devnetQuote, assess } from './transactions.ts'

type Account = AccountInfo<Buffer> | null
export function balance(a: Account, user: string, mint: string) {
  if (!a) return 0n
  if (
    !a.owner.equals(SPL) ||
    a.data.length !== 165 ||
    a.data[108] !== 1 ||
    !a.data.subarray(0, 32).equals(pk(mint).toBuffer()) ||
    !a.data.subarray(32, 64).equals(pk(user).toBuffer()) ||
    a.data.readUInt32LE(72) ||
    a.data.readUInt32LE(129)
  )
    throw Error('A token account is frozen, delegated, has a close authority or does not match the wallet.')
  return a.data.readBigUInt64LE(64)
}
async function accounts(
  rpc: ReturnType<typeof devnetConnection>,
  program: string,
  trader: string,
  q: Route,
) {
  const guard = pk(program),
    owner = pk(trader)
  const {
    context,
    value: [input, output, ledger, clock, payer],
  } = await rpc.getMultipleAccountsInfoAndContext(
    [
      routeAddress(trader, q.from),
      routeAddress(trader, q.to),
      dailyAddress(guard, owner, pk(q.from)),
      SYSVAR_CLOCK_PUBKEY,
      owner,
    ],
    { commitment: 'confirmed', minContextSlot: q.slot },
  )
  if (
    !clock ||
    clock.data.length !== 40 ||
    Number(clock.data.readBigUInt64LE(0)) !== context.slot ||
    context.slot - q.slot > 150
  )
    throw Error('Quote expired. Refresh the routes.')
  const counter = ledger?.owner.equals(guard) ? ledger : null
  if (
    ledger &&
    (counter
      ? ledger.data.length !== 16
      : String(ledger.owner) !== '11111111111111111111111111111111' || ledger.data.length !== 0)
  )
    throw Error('Unexpected daily account.')
  const day = clock.data.readBigInt64LE(32) / 86400n
  const spent = counter && counter.data.readBigUInt64LE(0) === day ? counter.data.readBigUInt64LE(8) : 0n
  return {
    day,
    spent,
    lamports: payer?.lamports ?? 0,
    slot: context.slot,
    needsLedger: !counter,
    createIn: !input,
    createOut: !output,
    beforeIn: balance(input, trader, q.from),
    beforeOut: balance(output, trader, q.to),
  }
}
export type Intent = {
  order: Order14
  policy: Policy
  program: string
  wallet: Wallet
  requireWalletApproval: true
}
export type Evidence = { format: 'mki.transaction/1'; signature: string; snapshot: Snapshot }
function owner(w: Wallet) {
  if (!w.publicKey || !w.signTransaction) throw Error('Connect a wallet with transaction signing enabled.')
  return String(w.publicKey)
}
type PreviewIntent = Pick<Intent, 'order' | 'program' | 'policy'>
async function prepare(intent: PreviewIntent, trader: string, rpc: ReturnType<typeof devnetConnection>) {
  const { order, program, policy } = structuredClone({
    order: intent.order,
    program: intent.program,
    policy: intent.policy,
  })
  const verified = await deployment(rpc, program)
  const { route: q, snapshot } = await devnetQuote(order, trader, rpc)
  const s = await accounts(rpc, program, trader, q)
  const { tx, wrap, daily, topup } = compose(program, trader, q, policy, s)
  const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash({
    commitment: 'confirmed',
    minContextSlot: s.slot,
  })
  tx.recentBlockhash = blockhash
  const message = tx.compileMessage()
  const bytes = Buffer.from(message.serialize())
  const unsigned = tx.serialize({ requireAllSignatures: false, verifySignatures: false })
  if (unsigned.length > 1232) throw Error('Route exceeds the transaction size limit.')
  const [fee, ataRent, counterRent] = await Promise.all([
    rpc.getFeeForMessage(message, 'confirmed'),
    s.createIn || s.createOut ? rpc.getMinimumBalanceForRentExemption(165) : 0,
    s.needsLedger ? rpc.getMinimumBalanceForRentExemption(16) : 0,
  ])
  if (fee.value === null) throw Error('Could not price the network fee.')
  const rent = (Number(s.createIn) + Number(s.createOut)) * ataRent + counterRent
  const needed = BigInt(fee.value + rent) + topup + BigInt(policy.reserve)
  if (BigInt(s.lamports) < needed)
    throw Error(
      'Insufficient devnet SOL. Need ' + needed + ' lamports including reserve, wrapping and rent.',
    )
  const { value: sim } = await rpc.simulateTransaction(new VersionedTransaction(message), {
    commitment: 'confirmed',
    sigVerify: false,
    minContextSlot: s.slot,
  })
  if (sim.err) throw Error('Simulation rejected the transaction. ' + JSON.stringify(sim.err))
  const data = sim.returnData
  if (data?.programId !== program || data.data[1] !== 'base64') throw Error('Missing guard return data.')
  const result = Buffer.from(data.data[0], 'base64')
  if (result.length !== 32) throw Error('Invalid settlement report.')
  const paid = result.readBigUInt64LE(0),
    received = result.readBigUInt64LE(8)
  if (
    !paid ||
    paid > BigInt(q.maximum) ||
    received < BigInt(q.minimum) ||
    result.readBigUInt64LE(16) !== s.day ||
    result.readBigUInt64LE(24) !== s.spent + paid ||
    (order.mode === 'in' ? paid !== BigInt(q.input) : received !== BigInt(q.out))
  )
    throw Error('Simulation disagrees with the quote or budget.')
  const hash = await digest(bytes)
  const summary = {
    program,
    trader,
    guardHash: build.binary,
    models: build.models,
    authority: verified.authority,
    deployedSlot: verified.deployedSlot,
    quote: q,
    policy,
    spent: String(s.spent),
    daily: String(daily),
    wrap:
      wrap === 1
        ? 'Wrap input and close'
        : wrap === 2
          ? 'Unwrap output'
          : wrap === 3
            ? 'Top up existing WSOL'
            : 'Use SPL accounts',
    topup: String(topup),
    rent,
    fee: fee.value,
    needed: String(needed),
    paid: String(paid),
    received: String(received),
    cu: sim.unitsConsumed,
    bytes: unsigned.length,
    lastValidBlockHeight,
    expiresAtSlot: q.slot + 150,
    hash,
  }
  return {
    summary,
    bytes,
    unsigned,
    snapshot,
    slot: s.slot,
    verified,
    program,
    quoteSlot: q.slot,
    lastValidBlockHeight,
  }
}
// The agent can read spend, cost and the simulated result using public addresses.
// It receives neither transaction bytes nor a closure that can ask for a signature.
export async function simulateSwap(intent: PreviewIntent, trader: string, rpc = devnetConnection()) {
  return (await prepare(intent, String(pk(trader)), rpc)).summary
}
export async function reviewSwap(intent: Intent, rpc = devnetConnection()) {
  if (intent.requireWalletApproval !== true) throw Error('Wallet approval is mandatory.')
  const { wallet } = intent,
    trader = owner(wallet)
  const { summary, bytes, unsigned, snapshot, slot, verified, program, quoteSlot, lastValidBlockHeight } =
    await prepare(intent, trader, rpc)
  const unchanged = async () => {
    if (owner(wallet) !== trader) throw Error('Wallet changed. Review again.')
    const current = await deployment(rpc, program, slot)
    if (current.deployedSlot !== verified.deployedSlot || current.authority !== verified.authority)
      throw Error('Guard changed. Review again.')
    if (
      current.observedSlot > quoteSlot + 150 ||
      (await rpc.getBlockHeight('confirmed')) >= lastValidBlockHeight
    )
      throw Error('Signing window expired. Refresh the quote.')
  }
  let used = false
  async function signAndSend(save: (e: Evidence) => void | Promise<void>) {
    if (used) throw Error('Review already used. Check the signature before retrying.')
    used = true
    await unchanged()
    if (owner(wallet) !== trader) throw Error('Wallet changed.')
    const signed = await wallet.signTransaction!(Transaction.from(unsigned))
    if (!bytes.equals(signed.serializeMessage()) || !signed.signature || !signed.verifySignatures())
      throw Error('Wallet changed the transaction or omitted a signature.')
    const raw = signed.serialize()
    const signature = getBase58Decoder().decode(signed.signature)
    if (!Transaction.from(raw).serializeMessage().equals(bytes)) throw Error('Unexpected signed message.')
    await unchanged()
    if (owner(wallet) !== trader) throw Error('Wallet changed.')
    const evidence: Evidence = { format: 'mki.transaction/1', signature, snapshot }
    await save(structuredClone(evidence))
    const sent = await rpc.sendRawTransaction(raw, {
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      minContextSlot: slot,
      maxRetries: 2,
    })
    if (sent !== signature) throw Error('RPC signature mismatch. Check the saved signature.')
    return evidence
  }
  return { summary: structuredClone(summary), signAndSend }
}
export type Review = Awaited<ReturnType<typeof reviewSwap>>
export async function verifyAndExecute(
  intent: Intent,
  approve: (summary: Review['summary']) => Promise<boolean>,
  save: (e: Evidence) => void | Promise<void>,
) {
  const review = await reviewSwap(intent)
  if ((await approve(review.summary)) !== true) throw Error('Review declined.')
  return review.signAndSend(save)
}
