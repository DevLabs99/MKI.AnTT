// Shared between receipt pages and Explore. An address mention alone is never a launch.
import { Buffer } from 'buffer'
import { VersionedTransaction } from '@solana/web3.js'
import * as k from '@solana/kit'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getPoolDecoder, POOL_DISCRIMINATOR } from '@meteora-ag/cp-amm-sdk'
import { checkPoolFees } from './rewards.ts'
import { DAMM, WSOL, pk, instructions, message, type Terms } from './venue.ts'
import { networks, type Network } from './networks.ts'
import { originalSlot, graduationSlot } from './mainnet.ts'
import { openingOrder, type FirstOrder } from './creator.ts'
import { decodeProfile } from './policy.ts'
import { suffix } from './mint.ts'

export type StoredAccount = {
  data: [string, 'base64']
  owner: string
  executable: boolean
  lamports: number
}
export const acct = (a: StoredAccount | null) =>
  a && { ...a, data: Buffer.from(a.data[0], 'base64'), owner: pk(a.owner) }

export const wireTx = (wire: string) => VersionedTransaction.deserialize(Buffer.from(wire, 'base64'))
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
export const sigOf = (tx: VersionedTransaction) => k.getBase58Decoder().decode(tx.signatures[0])

export type FinalizedTransaction = {
  meta: {
    err: unknown
    postTokenBalances?: {
      accountIndex: number
      owner: string
      mint: string
      uiTokenAmount: { amount: string }
    }[]
  }
  transaction: [string, 'base64']
  slot: number
  blockTime?: number | null
}
export async function verifyReceipt(
  network: Network,
  sig: string,
  r: FinalizedTransaction,
  proof: { generation: number; deployedSlot: number },
) {
  const main = network === 'mainnet',
    PROGRAM = networks[network].program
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
        : proof.generation < 2 || r.slot <= v2cut || (proof.generation === 3 && r.slot > proof.deployedSlot)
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
  return { terms, hash, first, amm }
}
