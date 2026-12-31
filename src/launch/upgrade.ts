import { Buffer } from 'buffer'
import { getBase58Decoder } from '@solana/kit'
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  type VersionedTransaction,
} from '@solana/web3.js'
import { mainnet, acct, type Wallet } from './client.ts'
import {
  loader,
  payer,
  verifiedGuard,
  mainnetState,
  bufferBytes,
  checkBinary,
  graduationSlot,
  programMatches,
  type StateAccount,
} from './mainnet.ts'
import { fee, feesPaid, uploadStep, uploadCount, pending, reconcile, releaseBytes } from './deploy.ts'
import { maxPriority, verifyOperator } from './operator.ts'
import { assertLocation, upgradeRoute } from './networks.ts'
import { message, pk } from './venue.ts'
import { sha } from './policy.ts'
import pins from './mainnet.json' with { type: 'json' }
import build from './opening.json' with { type: 'json' }
import plan from './opening-plan.json' with { type: 'json' }

export const upfrontCap = 55_000_000
export const netCap = 12_000_000
export const uploads = uploadCount(build.bytes)
export const steps = uploads + 2
const { rpc, multiple, cluster } = mainnet
const journal = 'mki.launch.upgrade.' + plan.buffer
export const lastUpgrade = () => pending(journal)
export const upgradeBytes = () => releaseBytes(build, '/builds/launch-guard-v3.so')
const feature = 'EhisBfVtGvEA8bVCVN5VMaYEaX6iTfoUrmcDi8LY7Kxy'
const squadsData = 'Fy3YMJCvwbAXUgUM5b91ucUVA3jYzwWLHL3MwBqKsh8n'
const squadsDigest = 'e1c596fdcf397686dfa67cc568c8c2e4696a1ef6949de4c2d251527913af7f1e'
const same = (a: StateAccount, b: StateAccount) =>
  !!a &&
  !!b &&
  a.lamports === b.lamports &&
  a.executable === b.executable &&
  a.owner.equals(b.owner) &&
  a.data.equals(b.data)
type Rent = { buffer: number; data: number; tx: number; proposal: number; existing: number }
export function costs(rent: Rent, paid: number, index: number, cost = fee) {
  const { buffer, data, tx, proposal, existing } = rent
  const refund = buffer + existing - data
  const upfront = buffer + tx + proposal + paid + cost + (steps - index - 1) * fee
  const net = upfront - refund
  if (
    ![buffer, data, tx, proposal, existing, refund, upfront, net].every(
      (x) => Number.isSafeInteger(x) && x > 0,
    ) ||
    ![paid, index, cost].every(Number.isSafeInteger) ||
    index < 0 ||
    index >= steps ||
    paid < index * 5000 ||
    cost < 5000 ||
    cost > 5000 + maxPriority ||
    data <= existing ||
    data < buffer ||
    upfront > upfrontCap ||
    net > netCap
  )
    throw Error('Upgrade rent or fees exceed the approved limits. No transaction submitted.')
  const debit = cost + (index === 0 ? buffer : index === uploads ? tx + proposal : 0)
  return { upfront, net, refund, debit, cost }
}
function balance(account: StateAccount) {
  if (!account) return 0
  if (
    account.executable ||
    !account.owner.equals(SystemProgram.programId) ||
    account.data.length ||
    !Number.isSafeInteger(account.lamports) ||
    account.lamports < 0
  )
    throw Error('Invalid operator wallet.')
  return account.lamports
}
// The SDK round-trip test reconstructs the single CPI, refund recipient,
// account privileges, proposal and each alternate voter from public inputs.
export function voteInstructions(actor: string, execute: boolean) {
  const member = pins.operators.indexOf(actor)
  if (execute ? member < 1 : actor !== payer) throw Error('Wrong Squads member for this step.')
  const wires = execute ? plan.votes[member - 1] : plan.submit
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 500000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 2000 }),
    ...wires.map(
      (ix) =>
        new TransactionInstruction({
          programId: pk(ix.program),
          keys: ix.keys.map(([address, writable, signer]) => ({
            pubkey: pk(String(address)),
            isWritable: !!writable,
            isSigner: !!signer,
          })),
          data: Buffer.from(ix.data, 'base64'),
        }),
    ),
  ]
}
export async function verifyProposal(
  buf: StateAccount,
  tx: StateAccount,
  proposal: StateAccount,
  multi: StateAccount,
  rent: Rent,
) {
  if (!buf || buf.lamports !== rent.buffer) throw Error('Upgrade deposit changed.')
  await checkBinary(bufferBytes(buf, build.bytes, pins.vault), build)
  if (
    !multi ||
    !tx ||
    !proposal ||
    [multi, tx, proposal].some((a) => a.executable || String(a.owner) !== pins.squads) ||
    (await sha(multi.data)) !== plan.multiHash ||
    tx.lamports !== rent.tx ||
    proposal.lamports !== rent.proposal ||
    (await sha(tx.data)) !== plan.txHash ||
    proposal.data.length !== plan.sizes[1]
  )
    throw Error('The vault transaction does not match the reviewed upgrade.')
  // Only the active status timestamp can vary. Verify the exact first voter.
  const status = Buffer.from(proposal.data)
  status.fill(0, 49, 57)
  if ((await sha(status)) !== plan.proposalHash) throw Error('Unexpected Squads vote state.')
}
async function readReview(bytes: Buffer, minSlot: number) {
  const state = await mainnetState(multiple, minSlot)
  if (state.generation === 3 && state.deployedSlot)
    return { complete: true as const, slot: state.slot, deployedSlot: state.deployedSlot }
  if (
    state.generation !== 2 ||
    state.deployedSlot !== graduationSlot ||
    !state.data ||
    build.bytes + 45 - state.data.data.length > 10240 ||
    plan.seed !== 'MKI-G3-' + build.binary.slice(0, 24) ||
    String(await PublicKey.createWithSeed(pk(payer), plan.seed, loader)) !== plan.buffer
  )
    throw Error('Unexpected guard release or upload address.')
  const {
    slot,
    accounts: [buf, tx, proposal, multi, pd, resize, squads, owner, second, third],
  } = await multiple(
    [
      plan.buffer,
      plan.tx,
      plan.proposal,
      pins.multisig,
      pins.data,
      feature,
      pins.squads,
      ...pins.operators,
    ],
    state.slot,
  )
  if (
    !same(pd, state.data) ||
    !multi ||
    (await sha(multi.data)) !== state.multiHash ||
    !resize ||
    resize.executable ||
    String(resize.owner) !== 'Feature111111111111111111111111111111111111' ||
    resize.data.toString('hex') !== '010014a21c00000000' ||
    slot < 480384000 ||
    !programMatches(squads, squadsData)
  )
    throw Error('Guard, vault or loader feature changed. Refresh the review.')
  const executing = state.multiHash === plan.multiHash
  // Verify Squads before committing any deposit, and again before each vote.
  if (!buf || executing || bufferBytes(buf, build.bytes).equals(bytes)) {
    const {
      accounts: [code],
    } = await multiple([squadsData], slot)
    if (!code || code.executable || !code.owner.equals(loader) || (await sha(code.data)) !== squadsDigest)
      throw Error('Squads program changed since rehearsal.')
  }
  const [buffer, data, txRent, proposalRent] = await Promise.all(
    [37 + build.bytes, 45 + build.bytes, ...plan.sizes].map((n) =>
      rpc('getMinimumBalanceForRentExemption', [n, { commitment: 'finalized' }]),
    ),
  )
  const rent: Rent = { buffer, data, tx: txRent, proposal: proposalRent, existing: state.data.lamports }
  if (executing) await verifyProposal(buf, tx, proposal, multi, rent)
  else if (tx || proposal) throw Error('Squads transaction 2 is already in use.')
  const upload = executing ? null : uploadStep(bytes, buf, buffer, pk(plan.buffer), plan.seed)
  const index = upload?.index ?? (executing ? uploads + 1 : uploads)
  const history = await rpc('getSignaturesForAddress', [
    plan.buffer,
    { commitment: 'finalized', limit: 200, minContextSlot: slot },
  ])
  if (!Array.isArray(history)) throw Error('Missing upgrade transaction history.')
  const paid = await feesPaid(history, index, plan.buffer, pins.operators)
  const quote = costs(rent, paid, index)
  const balances = [owner, second, third].map(balance)
  if (!executing && balances[0] <= quote.upfront - paid - (buf?.lamports ?? 0) - fee)
    throw Error('Insufficient MKI payer balance for the remaining steps.')
  return {
    complete: false as const,
    slot,
    index,
    upload,
    executing,
    rent,
    paid,
    quote,
    balances,
    buf,
    multi,
    tx,
    title:
      upload?.title ?? (executing ? 'Approve and execute the upgrade' : 'Submit proposal and cast vote 1'),
  }
}
let lastSlot = 0
export async function upgradeReview(bytes: Buffer, minSlot = 0) {
  await checkBinary(bytes, build)
  await cluster()
  const last = lastUpgrade()
  lastSlot = Math.max(lastSlot, minSlot, await reconcile(last))
  const r = await readReview(bytes, lastSlot)
  if (lastUpgrade()?.sig !== last?.sig || r.slot < lastSlot) throw Error('Upgrade state changed. Refresh.')
  lastSlot = r.slot
  if (last) localStorage.removeItem(journal)
  return r
}
export type UpgradeReview = Awaited<ReturnType<typeof upgradeReview>>
type Review = Extract<UpgradeReview, { complete: false }>
const wire = (tx: VersionedTransaction) => Buffer.from(tx.serialize()).toString('base64')
export function checkMember(r: Review, actor: string) {
  const member = pins.operators.indexOf(actor)
  if (r.executing ? member < 1 : actor !== payer)
    throw Error(
      r.executing
        ? 'Select a different MKI member for the second vote.'
        : 'Wrong wallet. Select the existing MKI payer.',
    )
  if (r.balances[member] <= r.quote.debit) throw Error('This wallet needs SOL for the transaction fee.')
  return member
}
function effectKeys(r: Review, actor: string) {
  if (r.upload) return [payer, plan.buffer]
  const keys = [payer, plan.buffer, plan.tx, plan.proposal, pins.multisig]
  return r.executing ? [...keys, actor, pins.program, pins.data] : keys
}
export async function checkUpgradeEffect(r: Review, actor: string, accounts: StateAccount[], slot: number) {
  const [owner, buf, tx, proposal, multi, member, program, pd] = accounts
  if (
    accounts.length !== effectKeys(r, actor).length ||
    !owner ||
    balance(owner) !== r.balances[0] + (r.executing ? r.quote.refund : -r.quote.debit)
  )
    throw Error('Simulation changed the payer debit or refund.')
  if (r.upload) {
    if (buf?.lamports !== r.rent.buffer || !bufferBytes(buf, build.bytes).equals(r.upload.after))
      throw Error('Simulation changed the upload or deposit.')
  } else if (!r.executing) {
    await verifyProposal(buf, tx, proposal, multi, r.rent)
  } else {
    if (
      !member ||
      r.balances[checkMember(r, actor)] - balance(member) !== r.quote.cost ||
      !same(tx, r.tx) ||
      !same(multi, r.multi) ||
      !proposal ||
      proposal.executable ||
      String(proposal.owner) !== pins.squads ||
      proposal.lamports !== r.rent.proposal ||
      proposal.data[48] !== 5 ||
      pd?.lamports !== r.rent.data
    )
      throw Error('Unexpected execution fee, vote state or program deposit.')
    if (buf) {
      const empty =
        !buf.data.length && (buf.owner.equals(loader) || buf.owner.equals(SystemProgram.programId))
      const header = buf.owner.equals(loader) && buf.data.equals(r.buf!.data.subarray(0, 37))
      if (buf.executable || buf.lamports !== 0 || !(empty || header))
        throw Error('Upgrade deposit was not reclaimed.')
    }
    if ((await verifiedGuard(program, pd, slot, build)) !== slot)
      throw Error('The simulation did not install the reviewed guard at the expected slot.')
  }
}
async function simulate(
  tx: VersionedTransaction,
  r: Review,
  actor: string,
  signed: boolean,
  blockSlot: number,
) {
  const quote = await rpc('getFeeForMessage', [
    Buffer.from(tx.message.serialize()).toString('base64'),
    { commitment: 'confirmed' },
  ])
  if (tx.signatures.length !== 1 || quote.value !== r.quote.cost)
    throw Error('Unexpected upgrade fee. Nothing sent.')
  const params = [
    wire(tx),
    {
      encoding: 'base64',
      commitment: 'confirmed',
      minContextSlot: r.slot,
      sigVerify: signed,
      accounts: { encoding: 'base64', addresses: effectKeys(r, actor) },
    },
  ]
  let result = await rpc('simulateTransaction', params)
  if (!signed && result.value?.err === 'BlockhashNotFound') {
    const behind = Math.max(0, blockSlot - (result.context?.slot ?? 0))
    await new Promise((resolve) => setTimeout(resolve, Math.min(10000, 1200 + 500 * behind)))
    result = await rpc('simulateTransaction', params)
  }
  const { value, context } = result
  if (
    value?.err ||
    !value?.unitsConsumed ||
    !Array.isArray(value.accounts) ||
    !Number.isSafeInteger(context?.slot) ||
    context.slot < r.slot
  )
    throw Error(
      'Upgrade simulation failed. ' + JSON.stringify(value?.err ?? 'Invalid result').slice(0, 140),
    )
  await checkUpgradeEffect(r, actor, value.accounts.map(acct), context.slot)
  return Number(value.unitsConsumed)
}
export async function simulateUpgrade(r: Review, actor: string) {
  checkMember(r, actor)
  const {
    context,
    value: { blockhash, lastValidBlockHeight: expiry },
  } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed', minContextSlot: r.slot }])
  if (!Number.isSafeInteger(context?.slot) || context.slot < r.slot || !Number.isSafeInteger(expiry))
    throw Error('Could not verify the blockhash.')
  const ixs = r.upload?.ixs ?? voteInstructions(actor, r.executing)
  const tx = message(actor, ixs, blockhash)
  const compute = await simulate(tx, r, actor, false, context.slot)
  return { tx, ixs, compute, expiry }
}
export async function submitUpgrade(
  review: Review,
  wallet: Wallet,
  save: (sig: string) => void,
  approve: (change: ReturnType<typeof costs>) => boolean,
) {
  const actor = String(wallet.publicKey)
  const member = checkMember(review, actor)
  const check = () => {
    assertLocation('mainnet', upgradeRoute)
    if (actor !== String(wallet.publicKey) || !wallet.signTransaction || lastUpgrade())
      throw Error('Wallet changed or another submission is pending. Refresh.')
  }
  check()
  const r = await upgradeReview(await upgradeBytes(), review.slot)
  if (
    r.complete ||
    r.index !== review.index ||
    r.quote.upfront !== review.quote.upfront ||
    r.quote.refund !== review.quote.refund ||
    r.quote.debit !== review.quote.debit ||
    r.balances[member] !== review.balances[member] ||
    r.balances[0] !== review.balances[0]
  )
    throw Error('Review changed. Refresh before signing.')
  const { tx: original, ixs, expiry } = await simulateUpgrade(r, actor)
  const fresh = async () => {
    check()
    const h = await rpc('getBlockHeight', [{ commitment: 'confirmed' }])
    if (!Number.isSafeInteger(h) || h + 8 >= expiry)
      throw Error('Review expired. Refresh for a new blockhash.')
    check()
  }
  await fresh()
  const { tx, cost, floor } = await verifyOperator(wallet, ixs, original, actor)
  const quote = costs(r.rent, r.paid, r.index, cost)
  if (r.balances[member] <= quote.debit || floor > r.balances[member] - quote.debit)
    throw Error('The wallet balance is too low for this step. Nothing sent.')
  if (cost > fee && !approve(quote)) throw Error('Fee increase declined. Nothing sent.')
  await fresh()
  await cluster()
  await simulate(tx, { ...r, quote }, actor, true, r.slot)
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
  if (sig !== returned) throw Error('Unexpected transaction ID. Check the saved signature.')
  return mainnet.waitFinal(sig)
}
