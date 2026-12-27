import { Connection, PublicKey, VersionedTransaction, type AccountInfo } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { genesis, devnetConnection } from './deployment.ts'
import { programData, recordAddress, decodeRecord } from './guard-client.ts'
import { digest } from './engine.ts'
import { SPL } from './settlement-client.ts'
export type Cluster = 'mainnet' | 'devnet'
const mainHash = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const at = (b: Buffer, o: number) => new PublicKey(b.subarray(o, o + 32))
const all = (x: Buffer) => Buffer.from(x).toString('base64')
export const examples = [
  '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
  '12cTeBM55qhZgifE3RL6DY2ybHbJgygGtAJNdH98DWxN',
]
export const programs = [
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
  'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',
]
export function connection(c: Cluster) {
  if (c === 'devnet') return devnetConnection()
  if (c !== 'mainnet') throw Error('Unsupported cluster.')
  return new Connection('https://solana-rpc.publicnode.com', {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: (u, opt) => fetch(u, { ...opt, signal: AbortSignal.timeout(25000) }),
  })
}
async function ensure(rpc: Connection, c: Cluster) {
  if ((await rpc.getGenesisHash()) !== (c === 'mainnet' ? mainHash : genesis))
    throw Error('Unexpected cluster.')
}
type Acc = AccountInfo<Buffer>
const raw = (a: Acc) => ({
  owner: a.owner.toBase58(),
  lamports: a.lamports,
  executable: a.executable,
  base64: all(a.data),
})
// Layouts from @meteora-ag/dlmm and @meteora-ag/cp-amm-sdk, both 2.0.1.
// Decode only the account versions and offsets exercised by the integration tests.
export function decodePool(pool: Acc | null) {
  if (!pool || pool.executable) throw Error('No pool at this address.')
  const d = pool.data,
    i = programs.indexOf(pool.owner.toBase58()),
    dl = i === 0
  if (
    i < 0 ||
    d.length !== (dl ? 904 : 1112) ||
    !d
      .subarray(0, 8)
      .equals(Buffer.from(dl ? [33, 11, 49, 98, 181, 101, 177, 13] : [241, 154, 109, 4, 17, 177, 109, 188]))
  )
    throw Error('Unsupported pool owner, version or discriminator.')
  const off = dl ? 88 : 168,
    word = (n: number) => d.readBigUInt64LE(n),
    wide = (n: number) => String(word(n) + (word(n + 8) << 64n))
  const mints = [at(d, off), at(d, off + 32)],
    vaults = [at(d, off + 64), at(d, off + 96)]
  if (mints[0].equals(mints[1]) || vaults[0].equals(vaults[1])) throw Error('Pool legs overlap.')
  return {
    type: dl ? 'DLMM' : 'DAMM v2',
    mints,
    vaults,
    metrics: dl
      ? { 'Active bin': String(d.readInt32LE(76)), 'Bin step': String(d.readUInt16LE(80)) }
      : { Liquidity: wide(360), 'Sqrt price': wide(456) },
    fees: [word(dl ? 216 : 392), word(dl ? 224 : 400)],
  }
}
const tokens = [SPL.toBase58(), 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']
export async function poolSnapshot(address: string, rpc = connection('mainnet')) {
  await ensure(rpc, 'mainnet')
  const id = new PublicKey(address)
  const first = await rpc.getAccountInfoAndContext(id, 'confirmed')
  const p = decodePool(first.value)
  const { context, value } = await rpc.getMultipleAccountsInfoAndContext([id, ...p.vaults, ...p.mints], {
    minContextSlot: first.context.slot,
    commitment: 'confirmed',
  })
  const cur = decodePool(value[0])
  if (
    cur.type !== p.type ||
    cur.vaults.some((v, i) => !v.equals(p.vaults[i]) || !cur.mints[i].equals(p.mints[i]))
  )
    throw Error('Pool changed during snapshot. Retry.')
  const legs = cur.vaults.map((v, i) => {
    const a = value[i + 1],
      m = value[i + 3]
    if (
      !a ||
      !m ||
      !tokens.includes(a.owner.toBase58()) ||
      !a.owner.equals(m.owner) ||
      a.data.length < 165 ||
      m.data.length < 82 ||
      a.data[108] !== 1 ||
      m.data[45] !== 1 ||
      !at(a.data, 0).equals(p.mints[i])
    )
      throw Error('Inconsistent reserve account or mint.')
    const balance = a.data.readBigUInt64LE(64)
    return {
      vault: v.toBase58(),
      mint: p.mints[i].toBase58(),
      decimals: m.data[44],
      balance: String(balance),
      protocolFee: String(cur.fees[i]),
      covered: balance >= cur.fees[i],
      program: a.owner.toBase58(),
    }
  })
  const body = {
    cluster: 'mainnet',
    address,
    slot: context.slot,
    type: cur.type,
    metrics: cur.metrics,
    legs,
    accounts: value.map((v) => raw(v!)),
  }
  return { ...body, id: await digest(JSON.stringify(body)) }
}
export async function inspectProgram(address: string, network: Cluster, rpc = connection(network)) {
  await ensure(rpc, network)
  const id = new PublicKey(address),
    data = programData(id)
  const first = await rpc.getAccountInfoAndContext(data, 'confirmed')
  if (!first.value?.owner.equals(loader) || first.value.data.length < 45)
    throw Error('A loader-v3 program is required.')
  const slot = first.value.data.readBigUInt64LE(4),
    key = recordAddress(id, id, slot)
  const {
    context,
    value: [program, pd, entry],
  } = await rpc.getMultipleAccountsInfoAndContext([id, data, key], {
    commitment: 'confirmed',
    minContextSlot: first.context.slot,
  })
  if (
    !program?.owner.equals(loader) ||
    !program.executable ||
    program.data.length !== 36 ||
    program.data.readUInt32LE(0) !== 2 ||
    !at(program.data, 4).equals(data) ||
    !pd?.owner.equals(loader) ||
    pd.executable ||
    pd.data.length < 45 ||
    pd.data.readUInt32LE(0) !== 3 ||
    pd.data.readBigUInt64LE(4) !== slot ||
    pd.data[12] > 1
  )
    throw Error('Invalid or changing loader accounts.')
  const authority = pd.data[12] ? at(pd.data, 13).toBase58() : null
  const bytes = pd.data.subarray(45)
  const hash = await digest(bytes)
  let receipt = null
  if (entry) {
    if (!entry.owner.equals(id) || entry.executable) throw Error('Unexpected record owner.')
    const r = decodeRecord(entry.data)
    if (
      !r.length ||
      r.length > BigInt(bytes.length) ||
      r.deployment !== slot ||
      r.target !== address ||
      ![1n, 2n].includes(r.policy) ||
      r.recorded < slot ||
      r.recorded > BigInt(context.slot)
    )
      throw Error('Invalid release metadata.')
    const len = Number(r.length)
    receipt = {
      version: Number(r.policy),
      hashes: r.hashes,
      publisher: r.publisher,
      slot: String(r.recorded),
      authorityMatches: r.publisher === authority,
      bytesMatch:
        (await digest(bytes.subarray(0, len))) === r.hashes.binary && bytes.subarray(len).every((n) => !n),
      address: key.toBase58(),
    }
  }
  return {
    network,
    address,
    observed: context.slot,
    slot: String(slot),
    authority,
    hash,
    capacity: bytes.length,
    receipt,
  }
}
export type Observation = Awaited<ReturnType<typeof inspectProgram>>
export function changes(base: Observation, live: Observation) {
  if (base.address !== live.address || base.network !== live.network)
    throw Error('Different monitoring target.')
  return (['slot', 'authority', 'hash', 'receipt'] as const).filter(
    (k) => JSON.stringify(base[k]) !== JSON.stringify(live[k]),
  )
}
export async function transactionSnapshot(sig: string, network: Cluster, rpc = connection(network)) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig)) throw Error('Enter a Solana transaction signature.')
  await ensure(rpc, network)
  const row = await rpc.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
  if (!row?.meta) throw Error('No confirmed transaction at this RPC.')
  const { transaction: t, meta } = row
  const keys = t.message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses })
  const wire = new VersionedTransaction(t.message).serialize()
  const names = Array.from({ length: keys.length }, (_, i) => keys.get(i)!.toBase58())
  const steps = t.message.compiledInstructions.map((ix, i) => ({
    program: names[ix.programIdIndex],
    accounts: ix.accountKeyIndexes.map((k) => names[k]),
    inner:
      meta.innerInstructions
        ?.find((g) => g.index === i)
        ?.instructions.map((v) => names[v.programIdIndex]) ?? [],
  }))
  const balances = names
    .map((account, i) => ({ account, before: meta.preBalances[i], after: meta.postBalances[i] }))
    .filter((x) => x.before !== x.after)
  const tokens = [...(meta.preTokenBalances ?? []), ...(meta.postTokenBalances ?? [])]
  const movements = [...new Set(tokens.map((v) => v.accountIndex + ':' + v.mint))]
    .map((k) => {
      const [i, mint] = k.split(':')
      const amount = (list: typeof meta.preTokenBalances) =>
        BigInt(
          list?.find((a) => a.accountIndex === Number(i) && a.mint === mint)?.uiTokenAmount.amount ?? '0',
        )
      return {
        address: names[Number(i)],
        mint,
        delta: String(amount(meta.postTokenBalances) - amount(meta.preTokenBalances)),
      }
    })
    .filter((x) => x.delta !== '0')
  return {
    signature: sig,
    slot: row.slot,
    network,
    steps,
    balances,
    movements,
    cu: meta.computeUnitsConsumed,
    fee: meta.fee,
    error: meta.err,
    logs: meta.logMessages ?? [],
    unsigned: Buffer.from(wire).toString('base64'),
  }
}
export async function replaySnapshot(
  s: Awaited<ReturnType<typeof transactionSnapshot>>,
  rpc = connection(s.network),
) {
  await ensure(rpc, s.network)
  const t = VersionedTransaction.deserialize(Buffer.from(s.unsigned, 'base64'))
  if (t.signatures.some((a) => a.some(Boolean))) throw Error('Only unsigned simulations are supported.')
  const { context, value } = await rpc.simulateTransaction(t, {
    replaceRecentBlockhash: true,
    sigVerify: false,
    innerInstructions: true,
    commitment: 'confirmed',
  })
  return { slot: context.slot, logs: value.logs ?? [], cu: value.unitsConsumed, error: value.err }
}
