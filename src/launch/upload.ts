import { Buffer } from 'buffer'
import { getBase58Decoder } from '@solana/kit'
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js'
import { assertLocation } from './networks.ts'
import { devnet, validateWallet, type Client, type Wallet } from './client.ts'
import { pk, walletAddress, message } from './venue.ts'
import { header, link, recordProgram, pack, unpack, as64, bytes } from './record.ts'
import { type Profile } from './profile.ts'
import { sha } from './policy.ts'
import { checkProtection, maxPriority, payerProtection, reconstruct } from './operator.ts'

const owner = pk(recordProgram)
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const baseFee = 5000
const launchReserve = 22_000_000
const noBatch =
  'This wallet cannot approve the whole upload at once. Use a batch-capable Solflare or Phantom wallet. Nothing sent.'
export function canSignUpload(w: Wallet | undefined, count: number) {
  return !!w && (count <= 1 || typeof w.signAllTransactions === 'function')
}
// Reserve space for two compute instructions and Solflare's optional
// payer assertion. Keep the same record address and format for retries.
const firstBytes = 720,
  writeBytes = 896,
  sealBytes = 856
type Step = { offset: number; kind: 'create' | 'write' | 'seal'; ixs: TransactionInstruction[] }
export type Upload = {
  uri: string
  record: string
  actor: string
  deposit: number
  fee: number
  maxFee: number
  steps: Step[]
  payload: Uint8Array
  digest: string
}
async function read({ rpc }: Client, address: string, commitment: 'confirmed' | 'finalized' = 'finalized') {
  const { value: v } = await rpc('getAccountInfo', [
    address,
    { commitment, encoding: 'base64', dataSlice: { offset: 0, length: 10241 } },
  ])
  if (!v) return null
  if (v.owner !== recordProgram || v.executable || v.data[1] !== 'base64')
    throw Error('Unexpected record owner.')
  return bytes(v.data[0])
}
// A confirmation and the next account read can hit different nodes.
// Wait for matching bytes without broadcasting any transaction twice.
async function waitForRecord(
  client: Client,
  record: string,
  commitment: 'confirmed' | 'finalized',
  matches: (data: Uint8Array) => boolean,
  check: () => void,
) {
  for (let i = 0; i < 4; i++) {
    if (i) await pause(400 * 2 ** (i - 1))
    check()
    const data = await read(client, record, commitment)
    check()
    if (data && matches(data)) return data
  }
  return null
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
export async function uploadPlan(actor: string, p: Profile, client: Client = devnet): Promise<Upload> {
  const { chain, main, rpc, cluster, readiness } = client
  const payer = pk(walletAddress(actor)),
    payload = pack(p),
    digest = await sha(payload),
    seed = digest.slice(0, 32)
  const key = await PublicKey.createWithSeed(payer, seed, owner),
    record = String(key),
    uri = link(key.toBytes(), chain.name)
  if (main) await readiness()
  else await cluster()
  const existing = await read(client, record)
  if (main) {
    // An immediate retry can see the previous writes at confirmed commitment
    // before they appear at finalized. Don't request another deposit or writes.
    const latest = await read(client, record, 'confirmed')
    if (existing ? !latest || !same(existing, latest) : latest)
      throw Error(
        'Record updates are still finalizing. Wait a few seconds and review the same profile again.',
      )
  }
  const steps: Step[] = []
  const space = header + payload.length
  const deposit = existing
    ? 0
    : await rpc('getMinimumBalanceForRentExemption', [space, { commitment: 'confirmed' }])
  if (!Number.isSafeInteger(deposit) || (!existing && deposit <= 0) || deposit > 80000000)
    throw Error('Unexpected record deposit.')
  const ix = (data: number[], seal = false) =>
    new TransactionInstruction({
      programId: owner,
      keys: [
        { pubkey: key, isSigner: false, isWritable: true },
        { pubkey: payer, isSigner: data[0] !== 0, isWritable: false },
        ...(seal ? [{ pubkey: SystemProgram.programId, isSigner: false, isWritable: false }] : []),
      ],
      data: Buffer.from(data),
    })
  const result = (): Upload => ({
    actor,
    record,
    uri,
    steps,
    deposit,
    fee: steps.length * baseFee,
    maxFee: steps.length * (baseFee + (main ? maxPriority : 0)),
    payload,
    digest,
  })
  if (existing) {
    if (existing[0] !== 1 || existing.length !== space) throw Error('Unexpected token record length.')
    if (!existing.subarray(1, header).some(Boolean)) {
      if (!same(existing.subarray(header), payload))
        throw Error('Stored token details differ from the preview.')
      unpack(existing)
      return result()
    }
    if (!same(existing.subarray(1, header), payer.toBytes())) throw Error('Unexpected record authority.')
  }
  const init = existing
    ? []
    : [
        SystemProgram.createAccountWithSeed({
          fromPubkey: payer,
          basePubkey: payer,
          seed,
          newAccountPubkey: key,
          lamports: deposit,
          space,
          programId: owner,
        }),
        ix([0]),
      ]
  const seal = ix([2], true)
  for (let pos = 0; pos < payload.length; ) {
    const left = payload.length - pos
    const size = pos === 0 ? firstBytes : left <= sealBytes ? left : Math.min(writeBytes, left - sealBytes)
    const piece = payload.slice(pos, pos + size)
    const prior = existing?.subarray(header + pos, header + pos + piece.length)
    const last = pos + piece.length === payload.length
    if (!prior || !same(prior, piece) || last) {
      const data = Buffer.alloc(13)
      data[0] = 1
      data.writeBigUInt64LE(BigInt(pos), 1)
      data.writeUInt32LE(piece.length, 9)
      const write = ix([...data, ...piece])
      const ixs = [
        ...(main
          ? [
              ComputeBudgetProgram.setComputeUnitLimit({ units: 80_000 }),
              ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 }),
            ]
          : []),
        ...(pos === 0 ? init : []),
        write,
        ...(last ? [seal] : []),
      ]
      const test = message(
        actor,
        main ? [...ixs, payerProtection(1, actor)] : ixs,
        '11111111111111111111111111111111',
      )
      if (test.signatures.length !== 1 || test.serialize().length > 1232)
        throw Error('Record transaction too large.')
      steps.push({ offset: pos, kind: last ? 'seal' : pos === 0 && init.length ? 'create' : 'write', ixs })
    }
    pos += piece.length
  }
  const { value: sol } = await rpc('getBalance', [actor, { commitment: 'confirmed' }])
  if (!Number.isSafeInteger(sol) || sol < deposit + baseFee * steps.length + launchReserve)
    throw Error('Add ' + chain.name + ' SOL to cover the image deposit, fees and token creation.')
  return result()
}
function encoded(tx: VersionedTransaction) {
  return as64(tx.serialize())
}
async function confirmed({ rpc }: Client, sigs: string[], final = false) {
  if (!sigs.length) return
  for (let n = 0; n < 36; n++) {
    const { value } = await rpc('getSignatureStatuses', [sigs, { searchTransactionHistory: true }])
    if (!Array.isArray(value) || value.length !== sigs.length)
      throw Error('Incomplete record confirmation. Retry with the same profile.')
    if (value.some((s: any) => s?.err)) throw Error('A record write failed. Retry to resume.')
    if (
      value.every(
        (s: any) =>
          s?.confirmationStatus === 'finalized' || (!final && s?.confirmationStatus === 'confirmed'),
      )
    )
      return
    await pause(final ? 1100 : 600)
  }
  throw Error('Record confirmation is pending. Recheck the same details to resume.')
}
export async function upload(
  plan: Upload,
  profile: Profile,
  w: Wallet,
  progress: (s: string) => void,
  client: Client = devnet,
) {
  const { rpc, cluster, chain, main, readiness } = client
  const usingBackup = client.usingBackup
  const check = () => {
    if (usingBackup !== client.usingBackup) throw Error('Connection changed. Review the upload again.')
    assertLocation(chain.name, chain.route)
    if (String(w.publicKey) !== plan.actor) throw Error('Reconnect the wallet that reviewed the upload.')
  }
  check()
  const next = await uploadPlan(plan.actor, profile, client)
  check()
  if (
    next.digest !== plan.digest ||
    next.uri !== plan.uri ||
    next.record !== plan.record ||
    next.maxFee > plan.maxFee ||
    next.fee > plan.fee ||
    next.deposit > plan.deposit
  )
    throw Error('The upload changed. Review again.')
  const { steps, actor, record, payload } = next
  if (!steps.length) return next.uri
  if (!canSignUpload(w, steps.length)) throw Error(noBatch)
  const {
    value: { blockhash, lastValidBlockHeight },
  } = await rpc('getLatestBlockhash', [{ commitment: main ? 'finalized' : 'confirmed' }])
  const fresh = async () => {
    check()
    const n = await rpc('getBlockHeight', [{ commitment: 'confirmed' }])
    if (
      !Number.isSafeInteger(n) ||
      !Number.isSafeInteger(lastValidBlockHeight) ||
      n + 6 >= lastValidBlockHeight
    )
      throw Error('Upload approval expired. Retry with the same artwork to resume.')
    check()
  }
  const unsigned = steps.map((s) => message(actor, s.ixs, blockhash))
  // Some providers modify their inputs in place. Keep the reviewed originals private.
  const copy = (tx: VersionedTransaction) => VersionedTransaction.deserialize(tx.serialize())
  const requests = unsigned.map(copy)
  await fresh()
  progress('Approve the ' + chain.name + ' upload in your wallet')
  // Never retry a rejected or unsupported batch as separate wallet prompts.
  const returned =
    steps.length === 1 ? [await w.signTransaction(requests[0])] : await w.signAllTransactions!(requests)
  check()
  if (
    !Array.isArray(returned) ||
    returned.length !== steps.length ||
    !Array.from(returned).every((tx) => tx && typeof tx.serialize === 'function')
  )
    throw Error('Incomplete wallet response. Nothing sent.')
  const approved = returned.map(copy)
  progress('Verifying all upload signatures')
  let fees = 0,
    floor = 0
  const quotes: number[] = []
  for (const [i, tx] of approved.entries()) {
    let expected = unsigned[i],
      cost = baseFee
    if (main) {
      const result = reconstruct(steps[i].ixs, blockhash, tx, actor)
      expected = result.tx
      cost = result.cost
      floor = Math.max(floor, result.floor)
    }
    await validateWallet(w, { actor, wire: encoded(expected) }, tx)
    fees += cost
    quotes.push(cost)
  }
  if (fees > next.maxFee || fees > plan.maxFee)
    throw Error('The wallet exceeded the reviewed fee limit. Nothing sent.')
  // All checks, including the very last signature and fee, precede the first send.
  if (floor) await checkProtection()
  for (let i = 0; i < approved.length; i += 3) {
    await Promise.all(
      approved.slice(i, i + 3).map(async (tx, j) => {
        const { value: fee } = await rpc(
          'getFeeForMessage',
          [as64(tx.message.serialize()), { commitment: 'confirmed' }],
          next.digest.slice(0, 32),
        )
        if (fee !== quotes[i + j])
          throw Error('An upload fee changed. Nothing sent. Review the profile again.')
      }),
    )
  }
  if (main) await readiness()
  else await cluster()
  const { value: balance } = await rpc('getBalance', [actor, { commitment: 'confirmed' }])
  if (!Number.isSafeInteger(balance) || balance - next.deposit - fees < Math.max(floor, launchReserve))
    throw Error('The upload would fall below your wallet balance limit. Nothing sent.')
  const send = async (n: number) => {
    check()
    const tx = approved[n],
      sig = getBase58Decoder().decode(tx.signatures[0])
    const id = await rpc(
      'sendTransaction',
      [
        encoded(tx),
        {
          encoding: 'base64',
          skipPreflight: false,
          preflightCommitment: 'confirmed',
          maxRetries: usingBackup ? 0 : 3,
        },
      ],
      next.digest.slice(0, 32),
    )
    if (id !== sig) throw Error('Record receipt mismatch.')
    return sig
  }
  const last = steps.length - 1
  let i = 0
  if (steps[0].kind === 'create') {
    progress('Creating artwork record')
    await fresh()
    await confirmed(client, [await send(i++)])
  }
  while (i < last) {
    await fresh()
    progress('Uploading token data · ' + (i + 1) + ' of ' + steps.length)
    const jobs = []
    for (let n = 0; n < 3 && i < last; n++) jobs.push(send(i++))
    const results = await Promise.allSettled(jobs)
    const submitted = results.map((r) => {
      if (r.status === 'rejected') throw r.reason
      return r.value
    })
    await confirmed(client, submitted)
  }
  if (!next.deposit || last > 0) {
    const split = steps[last].offset
    const prefix = payload.subarray(0, split)
    const authority = pk(actor).toBytes()
    const ready = await waitForRecord(
      client,
      record,
      'confirmed',
      (data) =>
        data.length === header + payload.length &&
        data[0] === 1 &&
        same(data.subarray(1, header), authority) &&
        same(data.subarray(header, header + split), prefix),
      check,
    )
    if (!ready) throw Error('Record incomplete. Retry with the same artwork.')
  }
  await fresh()
  progress('Sealing and verifying public metadata')
  await confirmed(client, [await send(last)], true)
  const final = await waitForRecord(
    client,
    record,
    'finalized',
    (data) =>
      data[0] === 1 && !data.subarray(1, header).some(Boolean) && same(data.subarray(header), payload),
    check,
  )
  if (!final) throw Error('The uploaded bytes could not be confirmed. Recheck the upload.')
  unpack(final)
  return next.uri
}
