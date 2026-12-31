import { Buffer } from 'buffer'
import { getBase58Decoder } from '@solana/kit'
import {
  ComputeBudgetProgram,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_CLOCK_PUBKEY,
  TransactionInstruction,
  VersionedTransaction,
  type PublicKey,
} from '@solana/web3.js'
import { verifyOperator, maxPriority } from './operator.ts'
import { acct, mainnet, type Wallet } from './client.ts'
import { assertLocation, deploymentRoute } from './networks.ts'
import {
  mainnetState,
  bufferBytes,
  checkBinary,
  verifiedGuard,
  loader,
  payer,
  type StateAccount,
} from './mainnet.ts'
import { message, pk } from './venue.ts'
import pins from './mainnet.json' with { type: 'json' }
import build from './build.json' with { type: 'json' }

export const cap = 30_000_000
export const fee = 6_000 // one signature and exactly 1,000 lamports of priority
// Leave room for a wallet's optional payer protection in every packet.
const first = 512,
  piece = 880
export const uploadCount = (bytes: number) => Math.ceil((bytes - first) / piece) + 1
export const totalSteps = uploadCount(build.bytes) + 1
const lengths = [36, 37 + build.bytes, 45 + build.bytes]
const addresses = [payer, pins.buffer, pins.program, pins.data]
const [owner, buffer, program, data] = addresses.map(pk)
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const u64 = (n: number) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n))
  return b
}
const ix = (tag: number, keys: ReturnType<typeof meta>[], ...args: Buffer[]) =>
  new TransactionInstruction({
    programId: loader,
    keys,
    data: Buffer.concat([u32(tag), ...args]),
  })
const create = (address: PublicKey, seed: string, space: number, lamports: number) =>
  SystemProgram.createAccountWithSeed({
    fromPubkey: owner,
    basePubkey: owner,
    newAccountPubkey: address,
    programId: loader,
    space,
    lamports,
    seed,
  })
export type Rent = { program: number; buffer: number; data: number }
export function estimate(rent: Rent, count = totalSteps) {
  const { program, buffer, data } = rent
  if (
    ![program, buffer, data, count].every((n) => Number.isSafeInteger(n) && n > 0) ||
    data < buffer ||
    program >= buffer ||
    count < totalSteps ||
    program + data + fee * count > cap
  )
    throw Error('Deployment would exceed 0.030 SOL or the rent quote is invalid.')
  return program + data + fee * count
}
// Return the next gap in the finalized buffer. All bytes in each range must be
// either untouched (zeroes) or an exact match for this release.
export function uploadStep(
  bytes: Buffer,
  existing: StateAccount,
  deposit: number,
  buffer: PublicKey,
  seed: string,
) {
  const authority = meta(owner, false, true)
  const budget = (units: number) => [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1_000_000_000 / units }),
  ]
  if (!existing) {
    const after = Buffer.alloc(bytes.length)
    const initial = bytes.subarray(0, first)
    initial.copy(after)
    return {
      index: 0,
      title: 'Create buffer and write the first 512 bytes',
      debit: deposit + fee,
      ixs: [
        ...budget(100000),
        create(buffer, seed, 37 + bytes.length, deposit),
        ix(0, [meta(buffer, true), meta(owner)]),
        ix(1, [meta(buffer, true), authority], u32(0), u64(first), initial),
      ],
      after,
    }
  }
  const current = bufferBytes(existing, bytes.length)
  if (existing.lamports !== deposit) throw Error('Upload buffer deposit differs from the rent quote.')
  if (!current.subarray(0, first).equals(bytes.subarray(0, first)))
    throw Error('Unexpected first bytes in upload buffer.')
  let gap = -1
  for (let offset = first; offset < bytes.length; offset += piece) {
    const before = current.subarray(offset, offset + piece)
    if (before.equals(bytes.subarray(offset, offset + piece))) continue
    if (before.some(Boolean)) throw Error('Different program bytes found in the buffer. Stopped.')
    if (gap === -1) gap = offset
  }
  if (gap >= 0) {
    const block = bytes.subarray(gap, gap + piece)
    const after = Buffer.from(current)
    block.copy(after, gap)
    return {
      index: 1 + (gap - first) / piece,
      title: 'Write bytes ' + gap + '–' + (gap + block.length - 1),
      debit: fee,
      after,
      ixs: [...budget(50000), ix(1, [meta(buffer, true), authority], u32(gap), u64(block.length), block)],
    }
  }
  return null
}
export function nextStep(bytes: Buffer, existing: StateAccount, rent: Rent) {
  estimate(rent)
  if (bytes.length !== build.bytes) throw Error('Wrong binary length.')
  const upload = uploadStep(bytes, existing, rent.buffer, buffer, pins.bufferSeed)
  if (upload) return upload
  if (!existing) throw Error('No upload buffer.')
  const authority = meta(owner, false, true)
  // Create, deploy and hand off in one transaction. No intermediate single-key deployment.
  return {
    index: totalSteps - 1,
    title: 'Deploy and assign the Squads vault',
    debit: rent.program + rent.data - rent.buffer + fee,
    after: null,
    // Save the loader state and payer authority already verified by bufferBytes.
    bufferHeader: Buffer.from(existing.data.subarray(0, 37)),
    ixs: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 500000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
      create(program, pins.programSeed, lengths[0], rent.program),
      ix(
        2,
        [
          meta(owner, true, true),
          meta(data, true),
          meta(program, true),
          meta(buffer, true),
          meta(SYSVAR_RENT_PUBKEY),
          meta(SYSVAR_CLOCK_PUBKEY),
          meta(SystemProgram.programId),
          authority,
        ],
        u64(build.bytes),
      ),
      ix(4, [meta(data, true), authority, meta(pk(pins.vault))]),
    ],
  }
}

export async function checkEffect(
  step: ReturnType<typeof nextStep>,
  before: number,
  accounts: StateAccount[],
  slot: number,
) {
  const [wallet, buf, app, pd] = accounts
  if (
    !wallet ||
    !wallet.owner.equals(SystemProgram.programId) ||
    !Number.isSafeInteger(wallet.lamports) ||
    before - wallet.lamports !== step.debit ||
    accounts.length !== 4
  )
    throw Error('Simulation changed the payer debit.')
  if (step.after) {
    if (app || pd || !bufferBytes(buf).equals(step.after))
      throw Error('Simulation produced unexpected program bytes.')
  } else {
    // Simulation can expose the drained account before the bank removes it.
    // Only the original loader header may remain, never any program bytes.
    if (buf) {
      const empty =
        buf.data.length === 0 && (buf.owner.equals(SystemProgram.programId) || buf.owner.equals(loader))
      const headerOnly = buf.owner.equals(loader) && buf.data.equals(step.bufferHeader)
      if (buf.lamports !== 0 || buf.executable || !(empty || headerOnly))
        throw Error('Simulation did not reclaim the buffer.')
    }
    await verifiedGuard(app, pd, slot)
  }
}
const { rpc, cluster, multiple } = mainnet
const journal = 'mki.launch.deployment.' + pins.program
export function pending(key = journal) {
  if (typeof window === 'undefined') return null
  const raw = localStorage.getItem(key)
  if (!raw) return null
  const { sig, expiry } = JSON.parse(raw)
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig) || !Number.isSafeInteger(expiry))
    throw Error('Invalid local deployment receipt.')
  return { sig: String(sig), expiry: Number(expiry) }
}
export async function reconcile(last: ReturnType<typeof pending>) {
  if (!last) return 0
  const status = (await rpc('getSignatureStatuses', [[last.sig], { searchTransactionHistory: true }]))
    .value[0]
  if (status?.confirmationStatus !== 'finalized') {
    const height = await rpc('getBlockHeight', [{ commitment: 'finalized' }])
    if (status || !Number.isSafeInteger(height) || height <= last.expiry)
      throw Error('The last signature is pending. Check it before continuing.')
    return 0
  }
  if (!Number.isSafeInteger(status.slot) || status.slot <= 0)
    throw Error('Unable to verify the finalized slot of the last submission.')
  return status.slot as number
}
export async function releaseBytes(manifest = build, path = '/builds/launch-guard.so') {
  const r = await fetch(path, {
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!r.ok) throw Error('Launch binary unavailable.')
  const bytes = Buffer.from(await r.arrayBuffer())
  await checkBinary(bytes, manifest)
  return bytes
}
// Finalized history survives reloads and includes failed attempts. Cache only
// public finalized fees in this browser session, never signed transactions.
const confirmedFees = new Map<string, number>()
export async function feesPaid(
  history: { signature: string }[],
  completed: number,
  address = pins.buffer,
  payers = [payer],
) {
  if (history.length < completed || history.length >= 200)
    throw Error('Incomplete buffer history. Refresh after finalization.')
  let total = 0
  for (const { signature } of history) {
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature)) throw Error('Invalid deployment history.')
    const key = address + signature
    if (!confirmedFees.has(key)) {
      const tx = await rpc('getTransaction', [
        signature,
        { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
      ])
      if (
        !tx?.meta ||
        !Number.isSafeInteger(tx.meta.fee) ||
        tx.meta.fee < 5000 ||
        tx.transaction?.signatures?.[0] !== signature ||
        !tx.transaction.message.accountKeys.includes(address)
      )
        throw Error('Unable to reconcile a previous attempt. Check the last receipt.')
      confirmedFees.set(key, payers.includes(tx.transaction.message.accountKeys[0]) ? tx.meta.fee : 0)
    }
    total += confirmedFees.get(key)!
  }
  return total
}
let lastVerifiedSlot = 0
export async function deploymentReview(bytes: Buffer, minSlot = 0) {
  await checkBinary(bytes)
  await cluster()
  const last = pending()
  const finalized = await reconcile(last)
  lastVerifiedSlot = Math.max(lastVerifiedSlot, minSlot, finalized)
  const review = await readDeployment(bytes, lastVerifiedSlot)
  // Retain the receipt through lagging account reads and fee reconciliation.
  // A newer submission in another tab invalidates this review.
  if (pending()?.sig !== last?.sig || review.slot < lastVerifiedSlot)
    throw Error('Deployment state changed. Refresh and review again.')
  lastVerifiedSlot = review.slot
  if (last) localStorage.removeItem(journal)
  return review
}
async function readDeployment(bytes: Buffer, floor: number) {
  const { deployedSlot, slot, buffer, wallet, generation } = await mainnetState(multiple, floor)
  if (deployedSlot) return { complete: true as const, deployedSlot, slot, generation }
  if (
    !wallet ||
    wallet.executable ||
    !wallet.owner.equals(SystemProgram.programId) ||
    wallet.data.length ||
    !Number.isSafeInteger(wallet.lamports)
  )
    throw Error('Unable to verify the MKI payer.')
  const [programRent, bufferRent, dataRent] = await Promise.all(
    lengths.map((n) => rpc('getMinimumBalanceForRentExemption', [n, { commitment: 'finalized' }])),
  )
  const rent = { program: programRent, buffer: bufferRent, data: dataRent }
  const step = nextStep(bytes, buffer, rent)
  const history = await rpc('getSignaturesForAddress', [
    pins.buffer,
    { commitment: 'finalized', limit: 200, minContextSlot: slot },
  ])
  if (!Array.isArray(history)) throw Error('Missing buffer transaction history.')
  const paid = await feesPaid(history, step.index)
  const total = estimate(rent) - step.index * fee + paid
  if (!Number.isSafeInteger(total) || total > cap)
    throw Error('Deployment budget exhausted. No further transactions allowed.')
  const remaining = estimate(rent) - (buffer?.lamports ?? 0) - step.index * fee
  if (wallet.lamports <= remaining) throw Error('The MKI payer needs more SOL to finish the deployment.')
  return { complete: false as const, step, balance: wallet.lamports, rent, total, remaining, slot }
}
export type DeploymentReview = Awaited<ReturnType<typeof deploymentReview>>
type Review = Extract<DeploymentReview, { complete: false }>
const wire = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString('base64')
async function simulate(tx: VersionedTransaction, r: Review, signed: boolean, blockhashSlot = r.slot) {
  const params = [
    wire(tx),
    {
      encoding: 'base64',
      commitment: 'confirmed',
      minContextSlot: r.slot,
      sigVerify: signed,
      accounts: { encoding: 'base64', addresses },
    },
  ]
  let result = await rpc('simulateTransaction', params)
  // A different RPC node may be a few slots behind the blockhash provider.
  // Retry the identical unsigned preview once, strictly before wallet approval.
  if (!signed && result.value?.err === 'BlockhashNotFound') {
    const seen = result.context?.slot
    const lag = Number.isSafeInteger(seen) ? Math.max(0, blockhashSlot - seen) : 0
    // Allow half a second per missing slot, with a ten-second maximum.
    const delay = Math.min(10_000, 1200 + 500 * lag)
    await new Promise((resolve) => setTimeout(resolve, delay))
    result = await rpc('simulateTransaction', params)
  }
  const { value, context } = result
  if (
    value.err ||
    !value.unitsConsumed ||
    !Array.isArray(value.accounts) ||
    !Number.isSafeInteger(context.slot) ||
    context.slot < r.slot
  )
    throw Error('Deployment simulation failed. ' + JSON.stringify(value.err).slice(0, 140))
  await checkEffect(r.step, r.balance, value.accounts.map(acct), context.slot)
  return Number(value.unitsConsumed)
}
export async function simulateStep(r: Review) {
  const {
    context,
    value: { blockhash, lastValidBlockHeight: expiry },
  } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed', minContextSlot: r.slot }])
  if (!Number.isSafeInteger(context?.slot) || context.slot < r.slot)
    throw Error('Could not verify a fresh deployment blockhash. Nothing sent.')
  const tx = message(payer, r.step.ixs, blockhash)
  const quote = await rpc('getFeeForMessage', [
    Buffer.from(tx.message.serialize()).toString('base64'),
    { commitment: 'confirmed' },
  ])
  if (tx.signatures.length !== 1 || !Number.isSafeInteger(expiry) || quote.value !== fee)
    throw Error('Unexpected mainnet transaction fee. Stop and review.')
  const compute = await simulate(tx, r, false, context.slot)
  return { tx, expiry, compute }
}
export type FeeChange = { cost: number; debit: number; total: number; floor: number }
export function walletCost(total: number, debit: number, cost: number) {
  if (
    ![total, debit, cost].every((n) => Number.isSafeInteger(n) && n > 0) ||
    cost < 5000 ||
    cost > 5000 + maxPriority ||
    total + cost - fee > cap
  )
    throw Error('Wallet fee would exceed the deployment budget. Nothing sent.')
  return { total: total + cost - fee, debit: debit + cost - fee, cost }
}
export async function submitStep(
  review: Review,
  wallet: Wallet,
  save: (sig: string) => void,
  approve: (change: FeeChange) => boolean,
) {
  const assertPayer = () => {
    assertLocation('mainnet', deploymentRoute)
    if (String(wallet.publicKey) !== payer || !wallet.signTransaction)
      throw Error('Connect the existing MKI payer.')
  }
  assertPayer()
  const r = await deploymentReview(await releaseBytes(), review.slot)
  if (
    r.complete ||
    r.total !== review.total ||
    r.step.index !== review.step.index ||
    r.step.debit !== review.step.debit ||
    r.balance !== review.balance
  )
    throw Error('Deployment state changed. Refresh and review again.')
  const { tx: original, expiry } = await simulateStep(r)
  const fresh = async () => {
    assertPayer()
    const h = await rpc('getBlockHeight', [{ commitment: 'confirmed' }])
    if (!Number.isSafeInteger(h) || h + 8 >= expiry)
      throw Error('The blockhash expired. Review this step again.')
    assertPayer()
  }
  await fresh()
  const { tx, cost, floor } = await verifyOperator(wallet, r.step.ixs, original)
  const adjusted = walletCost(r.total, r.step.debit, cost)
  if (r.balance <= r.remaining + cost - fee || floor > r.balance - adjusted.debit)
    throw Error('Wallet balance check conflicts with this step. Nothing sent.')
  if (cost > fee && !approve({ ...adjusted, floor })) throw Error('Fee increase declined. Nothing sent.')
  await fresh()
  await cluster()
  const quote = await rpc('getFeeForMessage', [
    Buffer.from(tx.message.serialize()).toString('base64'),
    { commitment: 'confirmed' },
  ])
  if (quote.value !== cost) throw Error('Signed fee mismatch. Nothing sent.')
  await simulate(tx, { ...r, step: { ...r.step, debit: adjusted.debit } }, true)
  await fresh()
  const sig = getBase58Decoder().decode(tx.signatures[0])
  localStorage.setItem(journal, JSON.stringify({ sig, expiry }))
  save(sig)
  const returned = await rpc('sendTransaction', [
    wire(tx),
    {
      encoding: 'base64',
      skipPreflight: false,
      preflightCommitment: 'confirmed',
      minContextSlot: r.slot,
      maxRetries: 3,
    },
  ])
  if (returned !== sig) throw Error('Unexpected transaction ID. Verify the saved signature.')
  return await mainnet.waitFinal(sig)
}
