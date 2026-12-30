import { Buffer } from 'buffer'
import { getBase58Decoder } from '@solana/kit'
import { PublicKey, SystemProgram, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
import { assertLocation } from './networks.ts'
import { devnet, validateWallet, type Client, type Wallet } from './client.ts'
import { pk, walletAddress, message } from './venue.ts'
import { header, link, recordProgram, pack, unpack, as64, bytes } from './record.ts'
import { type Profile } from './profile.ts'
import { sha } from './policy.ts'

const owner = pk(recordProgram)
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
type Step = { kind: 'create' | 'write' | 'seal'; ixs: TransactionInstruction[] }
export type Upload = {
  uri: string
  record: string
  actor: string
  deposit: number
  fee: number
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
    fee: steps.length * 5000,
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
    const piece = payload.slice(pos, pos + (pos === 0 ? 640 : 900))
    const prior = existing?.subarray(header + pos, header + pos + piece.length)
    const last = pos + piece.length === payload.length
    if (!prior || !same(prior, piece) || last) {
      const data = Buffer.alloc(13)
      data[0] = 1
      data.writeBigUInt64LE(BigInt(pos), 1)
      data.writeUInt32LE(piece.length, 9)
      const write = ix([...data, ...piece])
      const ixs = [...(pos === 0 ? init : []), write, ...(last ? [seal] : [])]
      const test = message(actor, ixs, '11111111111111111111111111111111')
      if (test.signatures.length !== 1 || test.serialize().length > 1232)
        throw Error('Record transaction too large.')
      steps.push({ kind: last ? 'seal' : pos === 0 && init.length ? 'create' : 'write', ixs })
    }
    pos += piece.length
  }
  const { value: sol } = await rpc('getBalance', [actor, { commitment: 'confirmed' }])
  if (!Number.isSafeInteger(sol) || sol < deposit + 5000 * steps.length + 22000000)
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
  const check = () => {
    assertLocation(chain.name, chain.route)
    if (String(w.publicKey) !== plan.actor) throw Error('Reconnect the wallet that reviewed the upload.')
  }
  check()
  const next = await uploadPlan(plan.actor, profile, client)
  if (
    next.digest !== plan.digest ||
    next.uri !== plan.uri ||
    next.fee > plan.fee ||
    next.deposit > plan.deposit
  )
    throw Error('The upload changed. Review again.')
  const { steps, actor, record, payload } = next
  if (!steps.length) return next.uri
  const {
    value: { blockhash, lastValidBlockHeight },
  } = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }])
  const txs = steps.map((s) => message(actor, s.ixs, blockhash))
  const wires = txs.map(encoded)
  const { value: fee } = await rpc('getFeeForMessage', [
    as64(txs[0].message.serialize()),
    { commitment: 'confirmed' },
  ])
  if (fee !== 5000) throw Error('The base fee changed. Nothing sent.')
  const fresh = async () => {
    check()
    const n = await rpc('getBlockHeight', [{ commitment: 'confirmed' }])
    if (!Number.isSafeInteger(n) || n + 6 >= lastValidBlockHeight)
      throw Error('Upload approval expired. Retry with the same artwork to resume.')
  }
  progress(
    'Review ' + steps.length + ' ' + chain.name + ' record transaction' + (steps.length > 1 ? 's' : ''),
  )
  const approved: VersionedTransaction[] = []
  if (!main && txs.length > 1 && w.signAllTransactions) approved.push(...(await w.signAllTransactions(txs)))
  else
    for (const [n, tx] of txs.entries()) {
      check()
      progress('Review record ' + (n + 1) + ' of ' + steps.length)
      approved.push(await w.signTransaction(tx))
    }
  if (approved.length !== txs.length) throw Error('Incomplete wallet response. Nothing sent.')
  for (const [i, tx] of approved.entries()) await validateWallet(w, { actor, wire: wires[i] }, tx)
  if (main) await readiness()
  else await cluster()
  const send = async (n: number) => {
    check()
    const tx = approved[n],
      sig = getBase58Decoder().decode(tx.signatures[0])
    const id = await rpc('sendTransaction', [
      encoded(tx),
      { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 },
    ])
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
    const recordBytes = await read(client, record, 'confirmed')
    const split = payload.length <= 640 ? 0 : 640 + Math.floor((payload.length - 641) / 900) * 900
    if (
      !recordBytes ||
      !same(recordBytes.subarray(1, header), pk(actor).toBytes()) ||
      !same(recordBytes.subarray(header, header + split), payload.subarray(0, split))
    )
      throw Error('Record incomplete. Retry with the same artwork.')
  }
  await fresh()
  progress('Sealing and verifying public metadata')
  await confirmed(client, [await send(last)], true)
  const final = await read(client, record)
  if (!final || !same(final.subarray(header), payload))
    throw Error('The uploaded bytes could not be confirmed. Recheck the upload.')
  unpack(final)
  return next.uri
}
