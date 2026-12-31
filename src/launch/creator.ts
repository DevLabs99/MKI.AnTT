import { Buffer } from 'buffer'
import { address, createNoopSigner } from '@solana/kit'
import { ComputeBudgetProgram, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import * as d from '@meteora-ag/dynamic-bonding-curve-sdk'
import { pk, DBC, TOKEN, WSOL, shape, instructions, toWeb3, type Terms } from './venue.ts'
import { tokenAccount } from './trades.ts'
import { type LaunchSpec, serialise, sha } from './policy.ts'

export type FirstOrder = {
  input: bigint
  output: bigint
  net: bigint
  rent: number
}
const ata = pk('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const key = (id: string, isWritable = false, isSigner = false) => ({ pubkey: pk(id), isSigner, isWritable })
export function firstQuote(spec: LaunchSpec, input: bigint, rent: number): FirstOrder {
  const config = shape(spec, true)
  if (
    input < 1n ||
    input > config.migrationQuoteThreshold ||
    !Number.isSafeInteger(rent) ||
    rent < 1 ||
    rent > 2500000
  )
    throw Error('Invalid opening order or token account deposit.')
  const q = d.getQuoteFromInputAmount({
    config,
    swapBaseForQuote: false,
    amountIn: input,
    slippageBps: 0,
    hasReferral: false,
  })
  if (
    q.amountLeft !== 0n ||
    q.includedFeeInputAmount !== input ||
    q.excludedFeeInputAmount < 1n ||
    q.outputAmount < 1n ||
    q.minimumAmountOut !== q.outputAmount
  )
    throw Error('Choose a larger creator buy or review the opening quote.')
  return { input, output: q.outputAmount, net: q.excludedFeeInputAmount, rent }
}
export async function configId(t: Terms) {
  return (
    'mki.launch.config.' +
    (await sha(
      serialise([
        t.cluster,
        t.creator,
        t.partner,
        t.units,
        t.threshold,
        t.creatorPct,
        t.curveFeeBps,
        t.poolFeeBps,
        t.start,
        t.end,
        t.liquidity,
      ]),
    ))
  )
}
export async function openingOrder(
  spec: LaunchSpec,
  actor: string,
  config: string,
  mint: string,
  input: bigint,
  rent: number,
) {
  const { terms, ixs } = await instructions(spec, actor, config, mint, 'mainnet', true)
  const first = firstQuote(spec, input, rent)
  const [limit, create, init, baseGuard] = ixs
  const owner = pk(actor)
  const dest = tokenAccount(actor, mint)
  const makeAta = new TransactionInstruction({
    programId: ata,
    keys: [
      key(actor, true, true),
      key(dest, true),
      key(actor),
      key(mint),
      key(String(SystemProgram.programId)),
      key(TOKEN),
    ],
    data: Buffer.of(1),
  })
  // The temporary account is unique to the new mint. Existing WSOL balances are never touched.
  const seed = mint.slice(0, 16)
  const wrap = await PublicKey.createWithSeed(owner, seed, pk(TOKEN))
  const fund = SystemProgram.createAccountWithSeed({
    fromPubkey: owner,
    newAccountPubkey: wrap,
    basePubkey: owner,
    seed,
    lamports: Number(input) + rent,
    space: 165,
    programId: pk(TOKEN),
  })
  const initialize = new TransactionInstruction({
    programId: pk(TOKEN),
    keys: [key(String(wrap), true), key(WSOL)],
    data: Buffer.concat([Buffer.of(18), owner.toBuffer()]),
  })
  const pool = address(terms.pool)
  const swap = toWeb3(
    d.getSwap2Instruction({
      poolAuthority: await d.deriveDbcPoolAuthority(),
      config: address(config),
      pool,
      inputTokenAccount: address(String(wrap)),
      outputTokenAccount: address(dest),
      baseVault: await d.deriveDbcTokenVaultAddress(pool, address(mint)),
      quoteVault: await d.deriveDbcTokenVaultAddress(pool, WSOL),
      baseMint: address(mint),
      quoteMint: WSOL,
      payer: createNoopSigner(address(actor)),
      tokenBaseProgram: TOKEN,
      tokenQuoteProgram: TOKEN,
      eventAuthority: await d.deriveDbcEventAuthority(),
      program: DBC,
      params: { amount0: input, amount1: first.output, swapMode: d.SwapMode.ExactIn },
    }),
  )
  const close = new TransactionInstruction({
    programId: pk(TOKEN),
    keys: [key(String(wrap), true), key(actor, true), key(actor, false, true)],
    data: Buffer.of(9),
  })
  const args = Buffer.concat([baseGuard.data, Buffer.of(1)])
  const keys = baseGuard.keys.map((k, i) => (i === 1 ? { ...k, isSigner: false } : k))
  const guard = new TransactionInstruction({
    programId: baseGuard.programId,
    keys: [...keys, key(dest)],
    data: args,
  })
  const price = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 })
  const launch = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 550000 }),
    init,
    makeAta,
    fund,
    initialize,
    swap,
    close,
    guard,
  ]
  const hash = await sha(serialise({ terms, first }))
  return { terms, first, hash, setup: [limit, price, create], launch, wrap: String(wrap), dest }
}
