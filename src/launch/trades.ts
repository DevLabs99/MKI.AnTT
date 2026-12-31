import { Buffer } from 'buffer'
import { ComputeBudgetProgram, PublicKey } from '@solana/web3.js'
import * as k from '@solana/kit'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import { CpAmm, CP_AMM_PROGRAM_ADDRESS } from '@meteora-ag/cp-amm-sdk'
import { WSOL, TOKEN, DAMM, DBC, pk, toWeb3, walletAddress, type Account } from './venue.ts'
import type { Receipt } from './client.ts'

import { networks } from './networks.ts'
export const tradeRpc = networks.devnet.url
export const slippageBps = 50
export type Order = { side: 'Buy' | 'Sell'; input: bigint; creatorBuy?: boolean; fill?: boolean }
export type Trade = Order & {
  venue: 'DBC' | 'DAMM v2'
  pool: string
  before: bigint
  minimum: bigint
  estimate: bigint
}
export function raw(value: string, decimals: 6 | 9) {
  const [whole, fraction = ''] = value.split('.')
  if (!/^\d+(\.\d+)?$/.test(value) || value.length > 24 || fraction.length > decimals)
    throw Error('Enter a positive amount with up to ' + decimals + ' decimal places.')
  const amount = BigInt(whole + fraction.padEnd(decimals, '0'))
  if (amount < 1n || amount > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('Amount outside the supported range.')
  return amount
}
export function display(n: bigint, places: 6 | 9) {
  const s = n.toString().padStart(places + 1, '0'),
    f = s.slice(-places).replace(/0+$/, '')
  return s.slice(0, -places) + (f ? '.' + f : '')
}
export const maxBuy = (remaining: bigint, feeBps = 100) => {
  if (!Number.isInteger(feeBps) || feeBps < 25 || feeBps > 375) throw Error('Unsupported curve fee.')
  const net = 10000n - BigInt(feeBps)
  return remaining > 0n ? (remaining * 10000n + net - 1n) / net : 0n
}
export function creatorInput(text: string, threshold: bigint) {
  if (!text.trim()) return 0n
  const n = raw(text.trim(), 9)
  if (n > threshold) throw Error('Keep the optional creator buy at or below the graduation target.')
  return n
}
export const tokenAccount = (actor: string, mint: string) =>
  String(
    PublicKey.findProgramAddressSync(
      [pk(actor).toBuffer(), pk(TOKEN).toBuffer(), pk(mint).toBuffer()],
      pk('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
    )[0],
  )
export function tokens(account: Account | null, actor: string, mint: string) {
  if (!account) return 0n
  const bytes = Buffer.from(account.data)
  if (
    String(account.owner) !== TOKEN ||
    account.executable ||
    bytes.length !== 165 ||
    bytes[108] !== 1 ||
    !bytes.subarray(0, 32).equals(pk(mint).toBuffer()) ||
    !bytes.subarray(32, 64).equals(pk(actor).toBuffer())
  )
    throw Error('Unexpected or frozen token account.')
  return bytes.readBigUInt64LE(64)
}
export function checkOrder(r: Receipt, actor: string, before: bigint, order: Order) {
  const { terms: t, current: c } = r
  const { input, side } = order
  if (
    !['Buy', 'Sell'].includes(side) ||
    typeof input !== 'bigint' ||
    input <= 0n ||
    input > BigInt(Number.MAX_SAFE_INTEGER)
  )
    throw Error('Invalid order amount.')
  if (side === 'Sell' && input > before) throw Error('Insufficient token balance.')
  if (
    order.creatorBuy &&
    (actor !== t.creator ||
      side !== 'Buy' ||
      order.fill ||
      c.migrated ||
      c.quote !== 0n ||
      input > t.threshold)
  )
    throw Error('The creator buy is no longer available. Review a regular trade instead.')
  if (
    order.fill &&
    (side !== 'Buy' || c.migrated || input !== maxBuy(t.threshold - c.quote, t.curveFeeBps))
  )
    throw Error('The reserve changed. Review the new amount.')
  if (!c.migrated) {
    if (c.quote >= t.threshold) throw Error('The curve is complete. Graduate to DAMM v2 first.')
    if (side === 'Buy' && !order.fill && input >= maxBuy(t.threshold - c.quote, t.curveFeeBps))
      throw Error('Choose a smaller amount or fill the remaining reserve.')
  }
}
export async function swapInstructions(
  r: Receipt,
  actor: string,
  before: bigint,
  order: Order,
  endpoint?: string,
) {
  checkOrder(r, actor, before, order)
  const { terms: t, current: c } = r
  const chain = t.cluster === networks.mainnet.genesis ? networks.mainnet : networks.devnet
  if (t.cluster !== chain.genesis || t.guard !== chain.program) throw Error('Trade network mismatch.')
  const amountIn = order.input,
    buy = order.side === 'Buy'
  const payer = k.createNoopSigner(walletAddress(actor)),
    connection = k.createSolanaRpc(endpoint ?? chain.url)
  const mint = k.address(t.mint)
  const budget = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 450000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 }),
  ]
  const finish = (
    venue: Trade['venue'],
    pool: string,
    estimate: bigint,
    minimum: bigint,
    ixs: readonly k.Instruction[],
  ) => {
    if (
      estimate < 1n ||
      minimum < 1n ||
      minimum > estimate ||
      minimum !== (estimate * (10000n - BigInt(slippageBps))) / 10000n
    )
      throw Error('No valid quote at 0.5% slippage. Try a larger trade or refresh.')
    if (!ixs.some((ix) => ix.programAddress === (venue === 'DBC' ? DBC : DAMM)))
      throw Error('Unexpected trading venue.')
    const trade: Trade = { ...order, venue, pool, before, estimate, minimum }
    return { trade, ixs: [...budget, ...ixs.map(toWeb3)] }
  }
  if (c.migrated) {
    if (!r.amm || CP_AMM_PROGRAM_ADDRESS !== DAMM) throw Error('Missing verified DAMM v2 pool.')
    const cp = new CpAmm(connection)
    const pool = k.address(r.amm)
    const state = await cp.fetchPoolState(pool)
    if (state.tokenAMint !== mint || state.tokenBMint !== WSOL) throw Error('Pool mint mismatch.')
    const inputTokenMint = buy ? WSOL : mint,
      outputTokenMint = buy ? mint : WSOL
    const q = cp.getQuote({
      inAmount: amountIn,
      inputTokenMint,
      poolState: state,
      slippage: slippageBps,
      currentTime: BigInt(Math.floor(Date.now() / 1000)),
      currentSlot: BigInt(r.observedSlot),
      tokenADecimal: 6,
      tokenBDecimal: 9,
      hasReferral: false,
    })
    const swap = await cp.swap({
      payer,
      pool,
      inputTokenMint,
      outputTokenMint,
      amountIn,
      minimumAmountOut: q.minSwapOutAmount,
      tokenAMint: mint,
      tokenBMint: WSOL,
      tokenAVault: state.tokenAVault,
      tokenBVault: state.tokenBVault,
      tokenAProgram: TOKEN,
      tokenBProgram: TOKEN,
      referralTokenAccount: null,
    })
    return finish('DAMM v2', pool, q.swapOutAmount, q.minSwapOutAmount, swap.instructions)
  }
  const curve = new d.DynamicBondingCurveClient(connection),
    pool = k.address(t.pool)
  const [virtualPool, config] = await Promise.all([
    curve.state.getPool(pool),
    curve.state.getPoolConfig(k.address(t.config)),
  ])
  if (
    !virtualPool ||
    !config ||
    virtualPool.poolState.quoteReserve !== c.quote ||
    virtualPool.poolState.baseReserve !== c.base ||
    virtualPool.poolState.baseMint !== mint ||
    virtualPool.poolState.config !== t.config ||
    virtualPool.poolState.isMigrated !== 0
  )
    throw Error('Reserve moved. Refresh the report.')
  const swapMode = order.fill ? d.SwapMode.PartialFill : d.SwapMode.ExactIn
  const q = curve.pool.swapQuote2({
    virtualPool,
    config,
    swapBaseForQuote: !buy,
    amountIn,
    slippageBps,
    currentPoint: BigInt(Math.floor(Date.now() / 1000)),
    swapMode,
  })
  if (!q.minimumAmountOut || (!order.fill && q.amountLeft > 0n))
    throw Error('Trade exceeds remaining liquidity or is too small.')
  const tx = await curve.pool.swap2({
    owner: payer,
    pool,
    swapBaseForQuote: !buy,
    swapMode,
    amountIn,
    minimumAmountOut: q.minimumAmountOut,
    referralTokenAccount: null,
  })
  return finish('DBC', pool, q.outputAmount, q.minimumAmountOut, tx.instructions)
}
