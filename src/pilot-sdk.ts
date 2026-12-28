// No keys or arbitrary instruction bytes in the agent interface. Signing is
// intentionally isolated in a single-use UI review, after a fresh simulation.
import { Buffer } from 'buffer'
import {
  Transaction,
  VersionedTransaction,
  SYSVAR_CLOCK_PUBKEY,
  SystemProgram,
  type Connection,
} from '@solana/web3.js'
import { getBase58Decoder } from '@solana/kit'
import { devnetConnection, inspect, type Wallet } from './deployment.ts'
import { actor, routeAddress } from './execution.ts'
import { examples, type Cluster } from './chain.ts'
import { capture, captureDevnet } from './market.mjs'
import { balance } from './transaction-sdk.ts'
import { digest } from './engine.ts'
import { natural } from './guards.ts'
import {
  WSOL,
  USDC,
  price,
  pk,
  request14,
  defaultPools,
  type Policy,
  type Order14,
  type Snapshot,
} from './transactions.ts'
import {
  pilotAddress,
  circuitAddress,
  decodePolicy,
  decodeCircuit,
  policyTx,
  composePilot,
  mainUSDC,
  build,
  type Action,
} from './pilot-policy.ts'
import { computeLimit, priorityPrice, readFrom } from './pilot-rpc.ts'
import network from './pilot-network.json' with { type: 'json' }
export { network, build }
export const routes = {
  mainnet: [{ pool: examples[0], side: 'AtoB', venue: 'DLMM' }],
  devnet: [
    { pool: defaultPools[0], side: 'BtoA', venue: 'DLMM' },
    { pool: defaultPools[1], side: 'AtoB', venue: 'DAMM v2' },
  ],
} as const
export type Order = {
  cluster: Cluster
  pool: string
  amount: string
  tolerance: string
  mode: 'in' | 'out'
}
const { program } = network.devnet
export function executionOnly(cluster: Cluster): asserts cluster is 'devnet' {
  if (cluster !== 'devnet')
    throw Error('Mainnet signing is locked pending review, multisig custody and a verified deployment.')
}
export function pilotOrder(q: Order): Order14 {
  if (
    !q ||
    Object.keys(q).sort().join(',') !== 'amount,cluster,mode,pool,tolerance' ||
    !['devnet', 'mainnet'].includes(q.cluster) ||
    !['in', 'out'].includes(q.mode)
  )
    throw Error('Choose a network and swap mode.')
  const route = routes[q.cluster].find((x) => x.pool === q.pool)
  if (!route) throw Error('Pool is outside the pilot.')
  if (!natural(q.amount, 1000000n)) throw Error('Amount must be positive.')
  natural(q.tolerance, 100n)
  return { pool: route.pool, side: route.side, amount: q.amount, tolerance: q.tolerance, mode: q.mode }
}
export async function pilotQuote(intent: Order, trader = actor, rpc?: Connection) {
  const q = pilotOrder(intent),
    cluster = intent.cluster
  pk(trader)
  const read = async (rpc: Connection) => {
    const { snapshot } =
      cluster === 'mainnet'
        ? await capture(
            request14(q),
            false,
            rpc,
            new URL(rpc.rpcEndpoint).hostname === 'solana-rpc.publicnode.com',
          )
        : await captureDevnet(request14(q), rpc)
    const route = await price(q, snapshot, trader)
    if (
      route.from !== WSOL ||
      route.to !== (cluster === 'mainnet' ? mainUSDC : USDC) ||
      !natural(route.minimum) ||
      natural(route.maximum) > 1000000n
    )
      throw Error('Route exceeds the pilot limit or has the wrong mint pair.')
    return { route, snapshot }
  }
  return rpc ? read(rpc) : (await readFrom(cluster, read)).result
}
export async function verifyPilot(rpc: Connection, minSlot = 0) {
  const check = await inspect(
    rpc,
    program,
    { hash: build.binary, so: new Uint8Array(build.bytes) },
    minSlot,
  )
  if (
    !check.matches ||
    check.deployedSlot !== network.devnet.deployedSlot ||
    check.authority !== network.devnet.authority
  )
    throw Error('Guard binary, deployment slot or authority changed.')
  return check
}
async function accountState(
  trader: string,
  rpc = devnetConnection(),
  minContextSlot = 0,
  checkTokens = false,
) {
  const w = pk(trader),
    pda = pilotAddress(program, trader),
    control = circuitAddress(program)
  const {
    context,
    value: [ledger, controlAccount, clock, payer, input, output],
  } = await rpc.getMultipleAccountsInfoAndContext(
    [pda, control, SYSVAR_CLOCK_PUBKEY, w, routeAddress(trader, WSOL), routeAddress(trader, USDC)],
    { commitment: 'confirmed', minContextSlot },
  )
  if (
    !clock ||
    clock.data.length !== 40 ||
    clock.data.readBigUInt64LE(0) !== BigInt(context.slot) ||
    !controlAccount?.owner.equals(pk(program))
  )
    throw Error('Cannot verify the pilot clock and circuit.')
  if (
    ledger &&
    !ledger.owner.equals(pk(program)) &&
    (!ledger.owner.equals(SystemProgram.programId) || ledger.data.length)
  )
    throw Error('Unknown policy account.')
  const now = clock.data.readBigInt64LE(32)
  const stored = ledger?.owner.equals(pk(program)) ? decodePolicy(ledger.data, now) : null
  return {
    address: String(pda),
    slot: context.slot,
    now: String(now),
    policy: stored,
    circuit: decodeCircuit(controlAccount.data),
    lamports: payer?.lamports ?? 0,
    state: {
      beforeIn: checkTokens ? balance(input, trader, WSOL) : 0n,
      beforeOut: checkTokens ? balance(output, trader, USDC) : 0n,
      createIn: !input,
      createOut: !output,
      spent: BigInt(stored?.spent ?? '0'),
    },
  }
}
export async function pilotState(trader: string, rpc = devnetConnection(), minContextSlot = 0) {
  const { state, ...account } = await accountState(trader, rpc, minContextSlot)
  return account
}
export type Intent =
  | { kind: 'swap'; order: Order }
  | { kind: 'policy'; cluster: Cluster; action: Action; revision: string; policy?: Policy }
export type PilotReceipt = {
  format: 'mki.pilot/1'
  cluster: 'devnet'
  kind: Intent['kind']
  signature: string
  lastValidBlockHeight: number
  snapshot?: Snapshot
}
export function publicIntent(input: Intent) {
  if (!input || !['swap', 'policy'].includes(input.kind)) throw Error('Unknown request.')
  const permitted =
    input.kind === 'swap' ? ['kind', 'order'] : ['kind', 'cluster', 'action', 'policy', 'revision']
  if (Object.keys(input).some((k) => !permitted.includes(k))) throw Error('Unsupported intent fields.')
  const intent = structuredClone(input)
  executionOnly(intent.kind === 'swap' ? intent.order.cluster : intent.cluster)
  if (intent.kind === 'swap') pilotOrder(intent.order)
  return intent
}
async function prepare(input: Intent, trader: string, rpc: Connection) {
  const intent = publicIntent(input)
  const installed = await verifyPilot(rpc)
  const quote = intent.kind === 'swap' ? await pilotQuote(intent.order, trader, rpc) : null
  const before = await accountState(
    trader,
    rpc,
    Math.max(installed.observedSlot, quote?.route.slot ?? 0),
    !!quote,
  )
  const { policy: stored, state, slot, circuit } = before
  const revision = stored?.revision ?? '0'
  if (intent.kind === 'policy' && intent.revision !== revision)
    throw Error('Policy changed. Read it again.')
  if (quote && (!stored || stored.paused || !circuit.open))
    throw Error('Activate an unpaused policy and check the pilot circuit first.')
  const expiresAtSlot = (quote?.route.slot ?? slot) + 150
  if (slot > expiresAtSlot) throw Error('Quote expired.')
  const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash({
    commitment: 'confirmed',
    minContextSlot: slot,
  })
  const simulate = async (tx: Transaction) => {
    tx.recentBlockhash = blockhash
    const message = tx.compileMessage()
    const unsigned = tx.serialize({ requireAllSignatures: false, verifySignatures: false })
    if (unsigned.length > 1232) throw Error('Route exceeds the Solana packet limit.')
    const { value: sim } = await rpc.simulateTransaction(new VersionedTransaction(message), {
      commitment: 'confirmed',
      sigVerify: false,
      minContextSlot: slot,
    })
    if (sim.err) throw Error('Simulation rejected. ' + JSON.stringify(sim.err))
    return { unsigned, sim, message }
  }
  let units = 0,
    microLamports = 0,
    topup = 0n,
    paid = 0n,
    received = 0n
  let tx: Transaction
  if (intent.kind === 'swap' && quote && stored) {
    const route = quote.route
    const fees = await rpc
      .getRecentPrioritizationFees({ lockedWritableAccounts: [pk(route.request.pool)] })
      .catch(() => [])
    microLamports = priorityPrice(fees)
    const make = (limit: number) =>
      composePilot(
        program,
        trader,
        route,
        stored.policy,
        state,
        revision,
        circuit.revision,
        limit,
        microLamports,
      )
    const probe = make(400000)
    units = computeLimit((await simulate(probe.tx)).sim.unitsConsumed)
    topup = probe.topup
    tx = make(units).tx
  } else if (intent.kind === 'policy') {
    tx = policyTx(program, trader, revision, intent.action, intent.policy)
  } else throw Error('No wallet policy.')
  const { sim, message, unsigned } = await simulate(tx)
  if (quote) {
    const report = sim.returnData
    if (report?.programId !== program || report.data[1] !== 'base64') throw Error('No guard return data.')
    const result = Buffer.from(report.data[0], 'base64')
    if (result.length !== 32) throw Error('Invalid settlement report.')
    paid = result.readBigUInt64LE(0)
    received = result.readBigUInt64LE(8)
    if (
      !paid ||
      paid > BigInt(quote.route.maximum) ||
      received < BigInt(quote.route.minimum) ||
      result.readBigUInt64LE(16) !== BigInt(before.now) / 86400n ||
      result.readBigUInt64LE(24) !== state.spent + paid ||
      (quote.route.request.mode === 'in'
        ? paid !== BigInt(quote.route.input)
        : received !== BigInt(quote.route.out))
    )
      throw Error('Simulated settlement differs from the signed limits.')
  }
  const fee = (await rpc.getFeeForMessage(message, 'confirmed')).value
  if (fee === null || fee < 0 || fee > 50000) throw Error('Network fee unavailable or above cap.')
  const creates = Number(state.createIn) + Number(state.createOut)
  const rent = quote
    ? creates
      ? creates * (await rpc.getMinimumBalanceForRentExemption(165))
      : 0
    : stored
      ? 0
      : await rpc.getMinimumBalanceForRentExemption(152)
  const needed = topup + BigInt(rent + fee) + BigInt(quote ? stored!.policy.reserve : 0)
  if (BigInt(before.lamports) < needed)
    throw Error('Insufficient devnet SOL including fees, reserve and rent.')
  const bytes = Buffer.from(message.serialize())
  const summary = {
    trader,
    program,
    intent,
    slot,
    quote: quote?.route,
    stored,
    circuit,
    paid: String(paid),
    received: String(received),
    rent,
    fee,
    topup: String(topup),
    needed: String(needed),
    compute: sim.unitsConsumed,
    units,
    microLamports,
    model: build.models,
    guard: installed.buildHash,
    authority: installed.authority,
    hash: await digest(bytes),
    expiresAtSlot,
    lastValidBlockHeight,
  }
  return {
    summary,
    bytes,
    unsigned,
    revision,
    slot,
    expiresAtSlot,
    lastValidBlockHeight,
    circuitRevision: circuit.revision,
    snapshot: quote?.snapshot,
  }
}
// Read-only agent entry point. No wallet, signature, raw message or submission handle.
export async function previewPilot(order: Order, trader: string, rpc = devnetConnection()) {
  return (await prepare({ kind: 'swap', order }, String(pk(trader)), rpc)).summary
}
export async function reviewPilot(
  input: Intent,
  wallet: Wallet,
  requireWalletApproval: true,
  rpc = devnetConnection(),
) {
  const intent = publicIntent(input)
  if (requireWalletApproval !== true || !wallet.publicKey || !wallet.signTransaction)
    throw Error('Wallet approval is mandatory.')
  const trader = String(wallet.publicKey)
  const plan = await prepare(intent, trader, rpc)
  const check = async () => {
    const installed = await verifyPilot(rpc, plan.slot)
    const next = await accountState(trader, rpc, installed.observedSlot, !!plan.snapshot)
    if (
      (next.policy?.revision ?? '0') !== plan.revision ||
      next.circuit.revision !== plan.circuitRevision ||
      next.policy?.spent !== plan.summary.stored?.spent
    )
      throw Error('Policy, spend or circuit changed. Review again.')
    if (
      next.slot > plan.expiresAtSlot ||
      (await rpc.getBlockHeight('confirmed')) >= plan.lastValidBlockHeight
    )
      throw Error('Review expired.')
    if (String(wallet.publicKey) !== trader) throw Error('Wallet changed.')
  }
  let used = false
  return {
    summary: structuredClone(plan.summary),
    signAndSend: async (save: (receipt: PilotReceipt) => void | Promise<void>) => {
      if (used) throw Error('Review already used. Check the saved signature.')
      used = true
      await check()
      const signed = await wallet.signTransaction!(Transaction.from(plan.unsigned))
      if (!signed.signature || !signed.verifySignatures() || !signed.serializeMessage().equals(plan.bytes))
        throw Error('Wallet changed or did not sign the reviewed message.')
      const raw = signed.serialize(),
        signature = getBase58Decoder().decode(signed.signature)
      if (!Transaction.from(raw).serializeMessage().equals(plan.bytes)) throw Error('Signed bytes changed.')
      await check()
      const receipt: PilotReceipt = {
        format: 'mki.pilot/1',
        cluster: 'devnet',
        kind: intent.kind,
        signature,
        lastValidBlockHeight: plan.lastValidBlockHeight,
        snapshot: plan.snapshot,
      }
      await save(structuredClone(receipt))
      if (String(wallet.publicKey) !== trader) throw Error('Wallet changed.')
      const sent = await rpc.sendRawTransaction(raw, {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        minContextSlot: plan.slot,
        maxRetries: 2,
      })
      if (sent !== signature) throw Error('Unexpected signature. Reconcile the saved record.')
      return receipt
    },
  }
}
