import {
  checkPoolFees,
  claimInstructions,
  checkClaimResult,
  checkClaimDebit,
  type ClaimAction,
  type Claim,
} from './rewards.ts'
import { getPoolDecoder, POOL_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
import { Buffer } from 'buffer'
import { ed25519 } from '@noble/curves/ed25519'
import { Keypair, PublicKey, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js'
import * as k from '@solana/kit'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
  decodeLaunch,
  checkConfig,
  DBC,
  WSOL,
  TOKEN,
  DAMM,
  DAMM_CONFIG,
  pk,
  instructions,
  message,
  toWeb3,
  walletAddress,
  type Terms,
} from './venue.ts'
import { decodeProfile, sha, type LaunchSpec, type Scenario, rehearse, modes } from './policy.ts'
import { networks, assertLocation, type Network } from './networks.ts'
import { mainnetState, originalSlot, graduationSlot } from './mainnet.ts'
import build from './build.json' with { type: 'json' }

import { tokenAccount, tokens, maxBuy, swapInstructions, type Order, type Trade } from './trades.ts'
import { openingOrder, configId, type FirstOrder } from './creator.ts'
import { suffix } from './mint.ts'
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
// This class is only used for public data reads. It never authorizes a wallet or transaction retry.
export class LaunchReadUnavailable extends Error {
  constructor() {
    super('The mainnet connection is temporarily unavailable. Select Refresh to check again.')
  }
}
export type Wallet = {
  publicKey: { toString: () => string } | null
  connect: () => Promise<unknown>
  disconnect?: () => Promise<void>
  signAllTransactions?: (txs: VersionedTransaction[]) => Promise<VersionedTransaction[]>
  signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>
}
type StoredAccount = { data: [string, 'base64']; owner: string; executable: boolean; lamports: number }
export const acct = (a: StoredAccount | null) =>
  a && { ...a, data: Buffer.from(a.data[0], 'base64'), owner: pk(a.owner) }
type Signer = Keypair | k.KeyPairSigner
export type Plan = {
  action: 'Configure' | 'Launch' | 'Buy' | 'Sell' | 'Graduate' | ClaimAction
  terms: Terms
  hash: string
  actor: string
  wire: string
  expiry: number
  signers: Signer[]
  fee: number
  debit: number
  compute: number
  balance: number
  route?: string
  usingBackup: boolean
  trade?: Trade
  claim?: Claim
  deposit?: number
  received?: bigint
  first?: FirstOrder & { wrap: string }
}
const wireTx = (wire: string) => VersionedTransaction.deserialize(Buffer.from(wire, 'base64'))
export function poolLock(account: ReturnType<typeof acct>, mint: string, terms?: Terms) {
  if (!account || account.owner.toString() !== DAMM) throw Error('Missing or invalid graduated pool.')
  const pool = getPoolDecoder().decode(account.data)
  if (
    !Buffer.from(pool.discriminator).equals(Buffer.from(POOL_DISCRIMINATOR)) ||
    pool.tokenAMint !== mint ||
    pool.tokenBMint !== WSOL ||
    pool.liquidity <= 0n ||
    pool.permanentLockLiquidity <= 0n ||
    pool.permanentLockLiquidity > pool.liquidity
  )
    throw Error('Unexpected DAMM pair or no permanent liquidity lock.')
  if (terms) checkPoolFees(pool, terms)
  return {
    permanent: pool.permanentLockLiquidity,
    total: pool.liquidity,
    fullyLocked: pool.permanentLockLiquidity === pool.liquidity,
  }
}
const sigOf = (tx: VersionedTransaction) => k.getBase58Decoder().decode(tx.signatures[0])
export async function validateWallet(
  w: Wallet,
  plan: Pick<Plan, 'wire' | 'actor'>,
  tx: VersionedTransaction,
) {
  if (
    String(w.publicKey) !== plan.actor ||
    !Buffer.from(wireTx(plan.wire).message.serialize()).equals(Buffer.from(tx.message.serialize()))
  )
    throw Error(
      'Wallet, fee or instructions changed. Nothing submitted. Check that your wallet is on the selected network and review the original fee.',
    )
  const actor = new Uint8Array(pk(plan.actor).toBytes())
  const signature = new Uint8Array(tx.signatures[0])
  const bytes = new Uint8Array(tx.message.serialize())
  let valid: boolean
  try {
    const key = await crypto.subtle.importKey('raw', actor, 'Ed25519', false, ['verify'])
    valid = await crypto.subtle.verify('Ed25519', key, signature, bytes)
  } catch (error) {
    // Some wallet browsers support Web Crypto but lack Ed25519. Use the
    // verifier shipped with web3.js only when the algorithm is unavailable.
    if (!(error instanceof DOMException) || error.name !== 'NotSupportedError') throw error
    valid = ed25519.verify(signature, bytes, actor, { zip215: false })
  }
  if (!valid) throw Error('Wallet signature missing or invalid.')
}
export function checkSwapResult(trade: Trade, after: bigint, debit: number, fee: number) {
  const delta = after - trade.before
  if (!Number.isSafeInteger(fee) || !Number.isSafeInteger(debit) || fee <= 0 || fee > 30000)
    throw Error('Invalid simulated amounts.')
  if (trade.side === 'Sell') {
    if (delta !== -trade.input || BigInt(fee - debit) < trade.minimum)
      throw Error('The sale did not meet the token input and minimum SOL output.')
    return BigInt(fee - debit)
  }
  if (delta < trade.minimum || debit < fee || debit > Number(trade.input) + fee + 2500000)
    throw Error('Check the token output and SOL cost.')
  return delta
}
export type Receipt = Awaited<ReturnType<typeof devnet.receipt>>
export function launchClient(network: Network) {
  const chain = networks[network],
    main = network === 'mainnet'
  const { program: PROGRAM, url, genesis, backup, label } = chain
  const explorer = (s: string, tx = false) =>
    'https://explorer.solana.com/' + (tx ? 'tx/' : 'address/') + s + (main ? '' : '?cluster=devnet')
  const encode = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString('base64')
  const loader = pk('BPFLoaderUpgradeab1e11111111111111111111111')
  const programData = String(PublicKey.findProgramAddressSync([pk(PROGRAM).toBuffer()], loader)[0])
  // Use the secondary endpoint only for reads of public chain data.
  // Neither simulations nor wallet transactions can take this route.
  const publicReads = new Set([
    'getGenesisHash',
    'getTransaction',
    'getMultipleAccounts',
    'getSignaturesForAddress',
    'getAccountInfo',
    'getBalance',
    'getSignatureStatuses',
    'getBlockHeight',
    'getMinimumBalanceForRentExemption',
  ])
  let verifiedUntil = 0
  async function readPublic(method: string, params: unknown[]) {
    if (!publicReads.has(method)) throw Error('Unsupported read.')
    const read = async (m: string, a: unknown[]) => {
      const response = await fetch(backup, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: m, params: a }),
        signal: AbortSignal.timeout(8500),
        redirect: 'error',
      })
      if (!response.ok) throw Error('Backup RPC unavailable.')
      const r = await response.json()
      if (r.id !== 1 || r.jsonrpc !== '2.0' || r.error || r.result === undefined)
        throw Error('Invalid backup response.')
      return r.result
    }
    if (Date.now() >= verifiedUntil || method === 'getGenesisHash') {
      if ((await read('getGenesisHash', [])) !== genesis) throw Error('Wrong network.')
      verifiedUntil = Date.now() + 30000
    }
    return method === 'getGenesisHash' ? genesis : read(method, params)
  }
  const gateway = 'https://mki-antt.network/api/launch-rpc'
  let endpoint: string = url
  // A tab can promote a verified backup on an availability failure only. A caller
  // cannot supply the endpoint. Do not switch on a chain mismatch or program error.
  const canPromote = () =>
    main &&
    endpoint === url &&
    typeof window !== 'undefined' &&
    window.location?.origin === 'https://mki-antt.network' &&
    /^#launch\/mainnet(?:\/|$)/.test(window.location.hash) &&
    window.self === window.top
  const post = (target: string, method: string, params: unknown[], recordSeed?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (
      target === gateway &&
      ['getFeeForMessage', 'simulateTransaction', 'sendTransaction'].includes(method)
    ) {
      const sig = /^#launch\/mainnet\/([1-9A-HJ-NP-Za-km-z]{80,90})$/.exec(window.location.hash)?.[1]
      if (sig) headers['x-mki-launch'] = sig
      if (recordSeed) headers['x-mki-record'] = recordSeed
    }
    return fetch(target, {
      method: 'POST',
      headers,
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15500),
      redirect: 'error',
    })
  }
  async function rpc(method: string, params: unknown[] = [], recordSeed?: string): Promise<any> {
    const pageRead = main && ['getGenesisHash', 'getMultipleAccounts', 'getTransaction'].includes(method)
    const safe =
      publicReads.has(method) ||
      method === 'getLatestBlockhash' ||
      method === 'getFeeForMessage' ||
      (method === 'simulateTransaction' &&
        (params[1] as { sigVerify?: boolean } | undefined)?.sigVerify === false)
    for (let n = 0; n < 4; n++) {
      const target = endpoint
      const res = await post(target, method, params, recordSeed).catch(() => null)
      if (!res || res.status === 403 || res.status === 429 || res.status >= 500) {
        if (!safe)
          throw Error(
            label + ' RPC ' + (res?.status ?? 'unavailable') + '. Check your receipt before retrying.',
          )
        if (n === 0 && target === url && canPromote()) {
          const proof = await post(gateway, 'getGenesisHash', []).catch(() => null)
          if (proof?.ok) {
            const p = await proof.json()
            if (p.id !== 1 || p.jsonrpc !== '2.0' || p.error || p.result !== genesis)
              throw Error('Backup network could not be verified. No transaction sent.')
            endpoint = gateway
            if (method === 'getGenesisHash') return genesis
            continue
          }
        }
        if (n < 2 && publicReads.has(method) && !(main && method === 'getGenesisHash')) {
          try {
            return await readPublic(method, params)
          } catch {
            /* Keep the original commitment and slot on retry. */
          }
        }
        if (n === 3 && pageRead) throw new LaunchReadUnavailable()
        if (n === 3) throw Error(label + ' RPC unavailable. Check your receipt before retrying.')
        await pause(500 * (n + 1))
        continue
      }
      if (!res.ok) throw Error(label + ' RPC ' + res.status + '. Please try again later.')
      const r = await res.json()
      // Two consecutive finalized reads can land on different nodes. Keep the
      // original slot and commitment, and never replay a simulation or send.
      if (
        main &&
        (method === 'getMultipleAccounts' || method === 'getSignaturesForAddress') &&
        (r.error?.code === -32016 || r.error?.message === 'Minimum context slot has not been reached')
      ) {
        if (n === 3) {
          try {
            return await readPublic(method, params)
          } catch {
            throw Error('Solana nodes are still catching up to the required slot.')
          }
        }
        await pause(500 * 2 ** n)
        continue
      }
      if (r.error)
        throw Error(label + ' rejected ' + method + ' · ' + String(r.error.message).slice(0, 180))
      if (r.id !== 1 || r.jsonrpc !== '2.0' || r.result === undefined)
        throw Error('Incomplete ' + network + ' response.')
      return r.result
    }
    throw Error(label + ' is unavailable.')
  }
  async function cluster() {
    if ((await rpc('getGenesisHash')) !== genesis)
      throw Error('Wrong network. Select Solana ' + network + '.')
  }
  const multiple = async (keys: string[], minContextSlot = 0, headerOnly = false) => {
    const r = await rpc('getMultipleAccounts', [
      keys,
      {
        commitment: 'finalized',
        encoding: 'base64',
        minContextSlot,
        ...(headerOnly ? { dataSlice: { offset: 0, length: 45 } } : {}),
      },
    ])
    if (
      !Array.isArray(r.value) ||
      r.value.length !== keys.length ||
      !Number.isSafeInteger(r.context.slot) ||
      r.context.slot < minContextSlot
    )
      throw Error('Invalid finalized account response.')
    return { accounts: (r.value as (StoredAccount | null)[]).map(acct), slot: r.context.slot as number }
  }
  async function readiness() {
    await cluster()
    if (main) {
      const { deployedSlot, slot, generation, binary } = await mainnetState(multiple)
      if (!deployedSlot)
        throw Error('Mainnet activation pending. The launch guard has not been deployed yet.')
      return { slot, binary, deployedSlot, generation }
    }
    const {
      accounts: [guard, pd, venue, amm, fee],
      slot,
    } = await multiple([PROGRAM, programData, DBC, DAMM, DAMM_CONFIG])
    if (
      !guard?.executable ||
      !pd ||
      !guard.owner.equals(loader) ||
      !pd.owner.equals(loader) ||
      guard.data.length !== 36 ||
      guard.data.readUInt32LE() !== 2 ||
      String(pkBytes(guard.data.subarray(4))) !== programData ||
      pd.data.length !== 45 + build.bytes ||
      pd.data.readUInt32LE() !== 3 ||
      (await sha(pd.data.subarray(45))) !== build.binary
    )
      throw Error('Guard missing or deployed bytes changed. Signing disabled.')
    if (!venue?.executable || !amm?.executable || fee?.owner.toString() !== DAMM)
      throw Error('Required Meteora programs or fee configuration unavailable.')
    return { slot, generation: 1, binary: build.binary, deployedSlot: Number(pd.data.readBigUInt64LE(4)) }
  }
  const pkBytes = (b: Uint8Array) => new PublicKey(b)
  const balance = async (s: string) => {
    const r = await rpc('getBalance', [s, { commitment: 'confirmed' }])
    if (!Number.isSafeInteger(r?.value)) throw Error('Cannot read balance.')
    return r.value as number
  }
  async function review(
    action: Plan['action'],
    terms: Terms,
    hash: string,
    actor: string,
    ixs: Parameters<typeof message>[1],
    signers: Signer[],
    trade?: Trade,
    claim?: Claim,
    first?: Plan['first'],
  ): Promise<Plan> {
    const available = await balance(actor)
    if (available <= 0)
      throw Error(
        main
          ? 'This wallet needs SOL for mainnet fees.'
          : 'This wallet needs free devnet SOL. Never use mainnet funds.',
      )
    // A finalized hash avoids using the leading edge of an RPC pool for the review.
    // Keep the actual simulation, fee quote and preflight on confirmed state.
    const { blockhash, lastValidBlockHeight: expiry } = (
      await rpc('getLatestBlockhash', [{ commitment: main ? 'finalized' : 'confirmed' }])
    ).value
    const tx = message(actor, ixs, blockhash),
      wire = encode(tx)
    const report = await simulate(wire, actor, terms, action, false, trade, claim, first)
    const feeRequest = [Buffer.from(tx.message.serialize()).toString('base64'), { commitment: 'confirmed' }]
    let { value: fee } = await rpc('getFeeForMessage', feeRequest)
    if (main && fee === null) {
      await pause(1200)
      fee = (await rpc('getFeeForMessage', feeRequest)).value
    }
    const debit = available - report.after
    const received = trade ? checkSwapResult(trade, report.tokensAfter, debit, fee) : undefined
    if (
      !Number.isSafeInteger(fee) ||
      fee <= 0 ||
      fee > 30000 ||
      !Number.isSafeInteger(debit) ||
      (!claim && action !== 'Sell' && debit < fee) ||
      debit > Number(trade?.input ?? (action === 'Launch' ? first?.input : 0n) ?? 0n) + 35000000 ||
      (first && action === 'Launch' && debit < Number(first.input) + fee) ||
      (action === 'Configure' && (debit > 5000000 || !first)) ||
      debit >= available ||
      !Number.isSafeInteger(expiry)
    )
      throw Error('Debit or fee outside the review limit. Refresh and review again.')
    if (action === 'Configure' && first && available < Number(first.input) + debit + 22_000_000)
      throw Error('Add SOL for the creator buy and launch deposits before setting up the curve.')
    if (claim) checkClaimDebit(claim, report.deposit, fee, debit)
    return {
      action,
      first,
      claim,
      deposit: report.deposit,
      terms,
      hash,
      actor,
      signers,
      wire,
      fee,
      debit,
      expiry,
      compute: report.compute,
      usingBackup: endpoint === gateway,
      route: typeof window === 'undefined' ? undefined : window.location.hash,
      balance: available,
      trade,
      received,
    }
  }
  async function simulate(
    wire: string,
    actor: string,
    t: Terms,
    action: Plan['action'],
    sigVerify: boolean,
    trade?: Trade,
    claim?: Claim,
    first?: Plan['first'],
  ) {
    const amm = await d.deriveDammV2PoolAddress(t.graduationConfig, k.address(t.mint), WSOL)
    const params = [
      wire,
      {
        sigVerify,
        encoding: 'base64',
        commitment: 'confirmed',
        accounts: {
          encoding: 'base64',
          addresses: [
            actor,
            t.config,
            t.pool,
            t.mint,
            amm,
            ...(trade || claim || first
              ? [tokenAccount(actor, t.mint), first?.wrap ?? tokenAccount(actor, WSOL)]
              : []),
            ...(claim?.position ? [claim.position] : []),
          ],
        },
      },
    ]
    let { value: v } = await rpc('simulateTransaction', params)
    // A different node behind the same endpoint may not yet see this hash.
    // Recheck only the byte-identical unsigned review. Never replace a wallet's blockhash.
    if (main && !sigVerify && v.err === 'BlockhashNotFound') {
      await pause(1200)
      v = (await rpc('simulateTransaction', params)).value
    }
    if (v.err === 'BlockhashNotFound')
      throw Error('The transaction blockhash is unavailable. Nothing sent. Start a fresh review.')
    if (v.err)
      throw Error(
        'Simulation rejected · ' +
          JSON.stringify(v.err).slice(0, 130) +
          '. Check the balance and curve state.',
      )
    // Some RPCs return a vacant system account for an address with no state.
    const [payer, cfg, pool, mint, graduated, holding, wrapped, position] = (
      v.accounts as (StoredAccount | null)[]
    )
      .map(acct)
      .map((a) =>
        a && !a.executable && a.lamports === 0 && a.data.length === 0 && a.owner.equals(PublicKey.default)
          ? null
          : a,
      )
    if (!payer || !Number.isSafeInteger(payer.lamports) || !v.unitsConsumed)
      throw Error('Simulation did not return all account data.')
    if (action === 'Configure') {
      checkConfig(cfg, t)
      if (!first || pool || mint || holding || wrapped || graduated)
        throw Error('The selected mint or first-buy accounts already exist.')
      return { after: payer.lamports, deposit: 0, compute: v.unitsConsumed as number, tokensAfter: 0n }
    }
    const state = decodeLaunch(cfg, pool, mint, t, action === 'Launch' && !first)
    if (first) {
      if (
        action !== 'Launch' ||
        actor !== t.creator ||
        state.migrated ||
        graduated ||
        state.quote !== first.net ||
        state.supply !== BigInt(t.units) * 1_000_000n ||
        state.base + first.output !== state.supply ||
        tokens(holding, actor, t.mint) !== first.output ||
        (wrapped && (wrapped.lamports !== 0 || wrapped.data.length !== 0))
      )
        throw Error('Launch simulation did not deliver the exact first buy to the creator. Nothing sent.')
    }
    const deposit = claim ? checkClaimResult(claim, t, state.creatorFees, graduated, position, holding) : 0
    if (trade) {
      if (
        (wrapped &&
          (wrapped.lamports !== 0 ||
            wrapped.data.length !== 0 ||
            String(wrapped.owner) !== '11111111111111111111111111111111')) ||
        !holding ||
        state.migrated !== (trade.venue === 'DAMM v2')
      )
        throw Error('Unexpected post-trade state. Refresh the report.')
      if (state.migrated) poolLock(graduated, t.mint, t)
    }
    if (trade?.fill && (state.quote < t.threshold || state.progress !== 2))
      throw Error('Simulated purchase did not fill the reserve.')
    if (action === 'Graduate' && (!state.migrated || !poolLock(graduated, t.mint, t).fullyLocked))
      throw Error('Migration did not create the expected pool.')
    return {
      after: payer.lamports,
      deposit,
      compute: v.unitsConsumed as number,
      tokensAfter: trade ? tokens(holding, actor, t.mint) : 0n,
    }
  }
  // Cache only the public config reference. A retry must verify its contents again.
  type PendingConfig = { address: string; sig: string; expiry: number }
  const configured = new Map<string, PendingConfig>()
  async function saveConfig(plan: Plan, sig: string) {
    const id = await configId(plan.terms)
    const entry = { address: plan.terms.config, sig, expiry: plan.expiry }
    configured.set(id, entry)
    try {
      localStorage.setItem(id, JSON.stringify(entry))
    } catch {
      /* tab cache still available */
    }
  }
  async function prepare(
    spec: LaunchSpec,
    actor: string,
    mode: Scenario = modes[0],
    mint?: Keypair,
    input = 0n,
  ) {
    if (!rehearse(spec, mode).passed || mode !== modes[0])
      throw Error('Reset the failed scenario before preparing a launch.')
    walletAddress(actor)
    const proof = await readiness()
    if (main && proof.generation !== 3)
      throw Error('New launches are waiting for guard v3. No transaction created.')
    if (!mint || !String(mint.publicKey).endsWith(suffix))
      throw Error('Wait for your MKi contract address.')
    if (!main && input !== 0n) throw Error('The atomic creator buy requires the upgraded mainnet guard.')
    const config = Keypair.generate(),
      ca = String(mint.publicKey)
    const { terms, ixs, hash } = await instructions(
      spec,
      actor,
      String(config.publicKey),
      ca,
      network,
      main,
    )
    if (proof.generation !== terms.version)
      throw Error('This target requires a different guard version. Refresh the launchpad.')
    if (!input) return review('Launch', terms, hash, actor, ixs, [config, mint])
    const id = await configId(terms)
    let entry = configured.get(id)
    if (!entry)
      try {
        entry = JSON.parse(localStorage.getItem(id) || 'null')
      } catch {
        /* storage disabled */
      }
    if (entry) {
      const {
        accounts: [cfg],
      } = await multiple([entry.address])
      if (cfg) checkConfig(cfg, terms)
      else {
        const [status] = (
          await rpc('getSignatureStatuses', [[entry.sig], { searchTransactionHistory: true }])
        ).value
        if (
          !status?.err &&
          (status ||
            !Number.isSafeInteger(entry.expiry) ||
            (await rpc('getBlockHeight', [{ commitment: 'finalized' }])) <= entry.expiry)
        )
          throw Error('Curve setup is still finalizing. Wait and retry with this wallet.')
        entry = undefined
      }
    }
    const rent = await rpc('getMinimumBalanceForRentExemption', [165, { commitment: 'confirmed' }])
    const order = await openingOrder(spec, actor, entry?.address ?? terms.config, ca, input, rent)
    message(actor, order.launch, PublicKey.default.toString())
    const first = { ...order.first, wrap: order.wrap }
    return entry
      ? review('Launch', order.terms, order.hash, actor, order.launch, [mint], undefined, undefined, first)
      : review(
          'Configure',
          order.terms,
          order.hash,
          actor,
          order.setup,
          [config],
          undefined,
          undefined,
          first,
        )
  }
  async function signSend(plan: Plan, w: Wallet, save: (sig: string) => void) {
    if (!w?.signTransaction || String(w.publicKey) !== plan.actor)
      throw Error('Reconnect the reviewed wallet.')
    const checkVersion = async () => {
      const proof = await readiness()
      if (
        (plan.action === 'Launch' || plan.action === 'Configure') &&
        plan.terms.version !== proof.generation
      )
        throw Error('Guard changed. Prepare a new launch.')
    }
    await checkVersion()
    const reviewedEndpoint = plan.usingBackup ? gateway : url
    const route = plan.route
    const verifyPlan = () => {
      assertLocation(network, route)
      if (endpoint !== reviewedEndpoint) throw Error('Connection changed. Start a new review.')
      if (
        plan.terms.cluster !== genesis ||
        plan.terms.guard !== PROGRAM ||
        String(w.publicKey) !== plan.actor
      )
        throw Error('Plan belongs to another wallet or network.')
    }
    verifyPlan()
    const fresh = async () => {
      const height = await rpc('getBlockHeight', [{ commitment: 'confirmed' }])
      if (!Number.isSafeInteger(height) || height + 8 >= plan.expiry)
        throw Error('Review expired. Prepare again for a fresh blockhash.')
    }
    await fresh()
    if (plan.trade) await recheckHoldings(plan)
    // Add the ephemeral mint/config or position signatures before wallet review.
    // Some wallets otherwise try to replace the fee or append instructions.
    const tx = wireTx(plan.wire)
    for (const s of plan.signers) {
      if ('secretKey' in s) tx.sign([s])
      else {
        const sig = await crypto.subtle.sign(
          'Ed25519',
          s.keyPair.privateKey,
          new Uint8Array(tx.message.serialize()),
        )
        tx.addSignature(pk(s.address), new Uint8Array(sig))
      }
    }
    verifyPlan()
    const approved = await w.signTransaction(VersionedTransaction.deserialize(tx.serialize()))
    verifyPlan()
    await validateWallet(w, plan, approved)
    // Use only the verified payer signature from the wallet, never its instruction list.
    tx.addSignature(pk(plan.actor), new Uint8Array(approved.signatures[0]))
    await fresh()
    const wire = encode(tx),
      sig = sigOf(tx)
    const now = await balance(plan.actor)
    verifyPlan()
    const result = await simulate(
      wire,
      plan.actor,
      plan.terms,
      plan.action,
      true,
      plan.trade,
      plan.claim,
      plan.first,
    )
    if (plan.claim) checkClaimDebit(plan.claim, result.deposit, plan.fee, now - result.after)
    if (plan.trade) {
      await recheckHoldings(plan)
      const received = checkSwapResult(plan.trade, result.tokensAfter, now - result.after, plan.fee)
      if (received !== plan.received) throw Error('The expected amount changed. Review a fresh quote.')
    }
    if (now !== plan.balance || now - result.after !== plan.debit || String(w.publicKey) !== plan.actor)
      throw Error('Wallet balance or simulated debit changed. Please review again.')
    if (main) await checkVersion()
    else await cluster()
    await fresh()
    verifyPlan()
    if (plan.action === 'Configure') await saveConfig(plan, sig)
    verifyPlan()
    save(sig)
    verifyPlan()
    const answer = await rpc('sendTransaction', [
      wire,
      {
        encoding: 'base64',
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: endpoint === gateway ? 0 : 3,
      },
    ])
    if (answer !== sig) throw Error('Unexpected transaction identifier. Check the saved signature.')
    return sig
  }
  async function waitFinal(sig: string) {
    for (let i = 0; i < 38; i++) {
      const v = (await rpc('getSignatureStatuses', [[sig], { searchTransactionHistory: true }])).value[0]
      if (v?.err) throw Error(label + ' transaction failed · ' + JSON.stringify(v.err))
      if (v?.confirmationStatus === 'finalized') return v.slot as number
      await pause(1500)
    }
    throw Error('Finalization pending. Use the saved signature to check again before retrying.')
  }
  async function receipt(sig: string) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig))
      throw Error('Enter a ' + network + ' launch transaction signature.')
    const proof = await readiness()
    const r = await rpc('getTransaction', [
      sig,
      { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ])
    if (
      !r?.meta ||
      r.meta.err ||
      !Number.isSafeInteger(r.slot) ||
      r.slot < (main && proof.generation >= 2 ? originalSlot : proof.deployedSlot)
    )
      throw Error('No successful finalized launch for this build yet. Recheck the signature.')
    const tx = wireTx(r.transaction[0]),
      m = tx.message,
      ixs = m.compiledInstructions,
      guard = ixs.at(-1)
    if (
      sigOf(tx) !== sig ||
      m.version !== 0 ||
      !guard ||
      m.addressTableLookups.length ||
      String(m.staticAccountKeys[guard.programIdIndex]) !== PROGRAM ||
      (guard.data.length !== 3 && guard.data.length !== 7 && guard.data.length !== 8)
    )
      throw Error('This is not a guarded MKI launch.')
    const [creator, config, pool, mint, partner] = guard.accountKeyIndexes.map((n) =>
      String(m.staticAccountKeys[n]),
    )
    const args = Buffer.from(guard.data)
    const [tag, index, creatorPct] = args
    const opening = tag >= 0x30 && tag <= 0x33
    const bought = opening && args.length === 8
    const v2cut = proof.generation === 3 ? graduationSlot : proof.deployedSlot
    if (
      tag === 1
        ? proof.generation >= 2 && r.slot > v2cut
        : opening
          ? proof.generation !== 3 || r.slot <= proof.deployedSlot || !mint.endsWith(suffix)
          : proof.generation < 2 ||
            r.slot <= v2cut ||
            (proof.generation === 3 && r.slot > proof.deployedSlot)
    )
      throw Error('Launch version does not match the deployment slot.')
    if (ixs.length !== (bought ? 8 : tag === 1 ? 5 : 4)) throw Error('Unexpected launch instruction count.')
    const { name, symbol, uri } = d
      .getInitializeVirtualPoolWithSplTokenInstructionDataDecoder()
      .decode(ixs[bought ? 1 : ixs.length - 2].data).params
    const spec = {
      name,
      symbol,
      uri,
      ...decodeProfile(opening ? tag - 0x10 : tag, index),
      ...(tag === 1 ? {} : { curveFeeBps: args.readUInt16LE(3), poolFeeBps: args.readUInt16LE(5) }),
      creatorPct,
      partner,
    }
    const base = await instructions(spec, creator, config, mint, network, opening)
    let { terms, ixs: expected, hash } = base
    let first: FirstOrder | undefined
    if (bought) {
      const input = Buffer.from(ixs[5].data).readBigUInt64LE(8)
      const rent = Number(Buffer.from(ixs[3].data).readBigUInt64LE(60) - input)
      const order = await openingOrder(spec, creator, config, mint, input, rent)
      const destIndex = m.staticAccountKeys.findIndex((k) => String(k) === order.dest)
      const received = r.meta.postTokenBalances?.find(
        (b: { accountIndex: number }) => b.accountIndex === destIndex,
      )
      if (
        !received ||
        received.owner !== creator ||
        received.mint !== mint ||
        received.uiTokenAmount.amount !== String(order.first.output)
      )
        throw Error('The creator purchase could not be verified from the launch receipt.')
      first = order.first
      expected = order.launch
      hash = order.hash
    }
    if (
      pool !== terms.pool ||
      !Buffer.from(message(creator, expected, m.recentBlockhash).message.serialize()).equals(
        Buffer.from(m.serialize()),
      )
    )
      throw Error('Transaction differs from the specified launch.')
    const amm = await d.deriveDammV2PoolAddress(terms.graduationConfig, k.address(mint), WSOL)
    const {
      accounts: [c, p, t, graduated],
      slot,
    } = await multiple([config, pool, mint, amm], r.slot)
    const current = decodeLaunch(c, p, t, terms)
    const liquidity = current.migrated ? poolLock(graduated, mint, terms) : null
    return {
      terms,
      hash,
      sig,
      liquidity,
      first,
      launchSlot: r.slot as number,
      observedSlot: slot,
      program: proof,
      current,
      amm: current.migrated ? amm : null,
    }
  }

  async function follow(sig: string, actor: string, action: 'Buy' | 'Graduate') {
    const report = await receipt(sig)
    const { terms, hash, current } = report
    const payer = k.createNoopSigner(walletAddress(actor)),
      pool = k.address(terms.pool)
    if (current.migrated) throw Error('This launch has already graduated.')
    const client = new d.DynamicBondingCurveClient(k.createSolanaRpc(endpoint))
    const budget = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 750000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 }),
    ]
    if (action === 'Graduate') {
      if (current.quote < terms.threshold) throw Error('The curve has not reached the required reserve.')
      const r = await client.migration.migrateToDammV2({ payer, pool })
      return review(
        action,
        terms,
        hash,
        actor,
        [...budget, ...r.instructions.map(toWeb3)],
        [r.firstPositionNftKeypair, r.secondPositionNftKeypair],
      )
    }
    if (current.quote >= terms.threshold) throw Error('Reserve reached. Refresh before graduation.')
    return planTrade(report, actor, {
      side: 'Buy',
      input: maxBuy(terms.threshold - current.quote, terms.curveFeeBps),
      fill: true,
    })
  }
  async function holdings(actor: string, mint: string) {
    walletAddress(actor)
    const {
      accounts: [payer, token, wrapped],
      slot,
    } = await multiple([actor, tokenAccount(actor, mint), tokenAccount(actor, WSOL)])
    const sol = payer?.lamports ?? 0
    if (!Number.isSafeInteger(sol)) throw Error('Unable to read wallet balance.')
    return { tokens: tokens(token, actor, mint), sol, wrapped: !!wrapped, slot }
  }
  async function recheckHoldings(plan: Plan) {
    const h = await holdings(plan.actor, plan.terms.mint)
    if (h.wrapped || h.tokens !== plan.trade?.before)
      throw Error('Wallet holdings changed. Request a fresh quote.')
  }
  async function planTrade(report: Awaited<ReturnType<typeof receipt>>, actor: string, order: Order) {
    const { terms, hash } = report
    const holdingsNow = await holdings(actor, terms.mint)
    if (holdingsNow.wrapped) throw Error('Use a separate wallet without an existing wrapped SOL account.')
    if (order.side === 'Buy' && order.input >= BigInt(holdingsNow.sol))
      throw Error('Insufficient SOL. Leave funds for fees and account deposits.')
    const { trade, ixs } = await swapInstructions(report, actor, holdingsNow.tokens, order, endpoint)
    return review(order.side, terms, hash, actor, ixs, [], trade)
  }
  async function prepareClaim(sig: string, actor: string, action: ClaimAction) {
    const report = await receipt(sig)
    const { terms, hash } = report
    const {
      accounts: [token],
    } = await multiple([tokenAccount(actor, terms.mint)], report.observedSlot)
    const { claim, ixs, signers } = await claimInstructions(report, actor, action, token, endpoint)
    return review(action, terms, hash, actor, ixs, signers, undefined, claim)
  }
  async function prepareTrade(sig: string, actor: string, order: Order) {
    return planTrade(await receipt(sig), actor, order)
  }

  return {
    chain,
    main,
    get usingBackup() {
      return endpoint === gateway
    },
    rpc,
    cluster,
    multiple,
    readiness,
    prepare,
    signSend,
    waitFinal,
    receipt,
    follow,
    holdings,
    prepareTrade,
    prepareClaim,
    explorer,
  }
}
export const devnet = launchClient('devnet')
export const mainnet = launchClient('mainnet')
export type Client = typeof devnet
export const {
  rpc,
  cluster,
  readiness,
  prepare,
  signSend,
  waitFinal,
  receipt,
  follow,
  holdings,
  prepareTrade,
  explorer,
} = devnet
