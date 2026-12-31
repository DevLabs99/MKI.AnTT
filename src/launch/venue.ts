import { Buffer } from 'buffer'
import { address, createNoopSigner, type Instruction } from '@solana/kit'
import {
  PublicKey,
  ComputeBudgetProgram,
  TransactionInstruction,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SystemProgram,
  VersionedTransaction,
  TransactionMessage,
} from '@solana/web3.js'
import * as dbc from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
  feeRates,
  wholeTarget,
  rangeBase,
  reserveLamports,
  validate,
  sha,
  serialise,
  type LaunchSpec,
} from './policy.ts'

import { networks, type Network } from './networks.ts'
export const PROGRAM = networks.devnet.program
export const DEVNET = networks.devnet.genesis
export const WSOL = address('So11111111111111111111111111111111111111112')
export const TOKEN = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const DBC = dbc.DYNAMIC_BONDING_CURVE_PROGRAM_ID
export const DAMM = dbc.DAMM_V2_PROGRAM_ID
export const DAMM_CONFIG = dbc.DAMM_V2_MIGRATION_FEE_ADDRESS[2]
export const CUSTOM_CONFIG = dbc.DAMM_V2_MIGRATION_FEE_ADDRESS[dbc.MigrationFeeOption.Customizable]
export const pk = (s: string) => new PublicKey(s)
export function walletAddress(s: string) {
  const a = address(s)
  if (!PublicKey.isOnCurve(pk(s).toBytes()) || s === SystemProgram.programId.toString())
    throw Error('Use an on-curve public wallet address.')
  return a
}
export const openingSOL = 30
export function shape(spec: LaunchSpec, opening = false) {
  validate(spec)
  const { curveFeeBps, poolFeeBps } = feeRates(spec)
  const custom = wholeTarget(spec.reserve)
  if (opening && !custom) throw Error('Opening price requires a whole-SOL mainnet target.')
  const build = (percentageSupplyOnMigration: number) =>
    dbc.buildCurve({
      token: {
        tokenType: dbc.TokenType.SPLToken,
        tokenBaseDecimal: 6,
        tokenQuoteDecimal: 9,
        tokenAuthorityOption: dbc.TokenAuthorityOption.Immutable,
        totalTokenSupply: spec.supply,
        leftover: 0,
      },
      fee: {
        baseFeeParams: {
          baseFeeMode: dbc.BaseFeeMode.FeeSchedulerLinear,
          feeSchedulerParam: {
            startingFeeBps: curveFeeBps,
            endingFeeBps: curveFeeBps,
            numberOfPeriod: 0,
            totalDuration: 0,
          },
        },
        dynamicFeeEnabled: false,
        collectFeeMode: dbc.CollectFeeMode.QuoteToken,
        creatorTradingFeePercentage: spec.creatorPct,
        poolCreationFee: 0,
        enableFirstSwapWithMinFee: false,
      },
      migration: {
        migrationOption: dbc.MigrationOption.MET_DAMM_V2,
        migrationFeeOption: custom
          ? dbc.MigrationFeeOption.Customizable
          : dbc.MigrationFeeOption.FixedBps100,
        ...(custom
          ? {
              migratedPoolFee: {
                collectFeeMode: dbc.MigratedCollectFeeMode.QuoteToken,
                dynamicFee: dbc.DammV2DynamicFeeMode.Disabled,
                poolFeeBps,
              },
            }
          : {}),
        migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      },
      liquidityDistribution: {
        partnerLiquidityPercentage: 0,
        partnerPermanentLockedLiquidityPercentage: 0,
        creatorLiquidityPercentage: 0,
        creatorPermanentLockedLiquidityPercentage: 100,
      },
      lockedVesting: {
        totalLockedVestingAmount: 0,
        numberOfVestingPeriod: 0,
        cliffUnlockAmount: 0,
        totalVestingDuration: 0,
        cliffDurationFromMigrationTime: 0,
      },
      activationType: dbc.ActivationType.Timestamp,
      percentageSupplyOnMigration,
      migrationQuoteThreshold: Number(spec.reserve),
    })
  if (!opening) return build(25)
  // Solve M = Q*f/(1-f)^2 for f, the fraction of supply migrating.
  // Correct the SDK's integer DAMM rounding, keeping Q exactly as entered.
  const q = Number(spec.reserve)
  let fraction = (2 * openingSOL) / (2 * openingSOL + q + Math.sqrt(q * (q + 4 * openingSOL)))
  const supply = BigInt(spec.supply) * 1_000_000n
  for (let i = 0; i < 5; i++) {
    const curve = build(fraction * 100)
    const value = curve.sqrtStartPrice ** 2n * supply
    const error = value - ((BigInt(openingSOL) * 1_000_000_000n) << 128n)
    if (
      error > -(1n << 127n) &&
      error < 1n << 127n &&
      curve.curve.length === 1 &&
      curve.migrationQuoteThreshold === reserveLamports(spec.reserve)
    )
      return curve
    fraction -=
      ((Number(error) / 2 ** 128 / 1e9) * fraction * (1 - fraction)) / ((1 + fraction) * openingSOL)
  }
  throw Error('Cannot reproduce the 30 SOL opening value.')
}
export function toWeb3(i: Instruction) {
  return new TransactionInstruction({
    programId: pk(i.programAddress),
    data: Buffer.from(i.data || []),
    keys: (i.accounts || []).map((a) => ({
      pubkey: pk(a.address),
      isSigner: a.role >= 2,
      isWritable: !!(a.role & 1),
    })),
  })
}
export function message(wallet: string, ixs: TransactionInstruction[], blockhash: string) {
  const m = new TransactionMessage({
    payerKey: pk(wallet),
    recentBlockhash: blockhash,
    instructions: ixs,
  }).compileToV0Message()
  const tx = new VersionedTransaction(m)
  if (tx.serialize().length > 1232)
    throw Error('This launch exceeds the transaction size limit. Shorten the metadata link or name.')
  return tx
}
// Build deterministic, single-segment SPL/WSOL instructions locally. No RPC-supplied transactions.
export async function instructions(
  spec: LaunchSpec,
  creator: string,
  configKey: string,
  mint: string,
  network: Network = 'devnet',
  opening = false,
) {
  const chain = networks[network]
  if (
    /^https:\/\/mki-antt\.network\/[mt]\//i.test(spec.uri) &&
    !spec.uri.startsWith('https://mki-antt.network' + chain.metadata)
  )
    throw Error('Token profile belongs to a different network.')
  const index = validate(spec),
    partner = walletAddress(spec.partner || creator)
  if (index >= rangeBase && network !== 'mainnet')
    throw Error('Whole SOL targets from 100 to 500 require mainnet.')
  const payer = createNoopSigner(walletAddress(creator)),
    config = createNoopSigner(walletAddress(configKey)),
    baseMint = createNoopSigner(walletAddress(mint))
  if (new Set([creator, configKey, mint]).size !== 3 || partner === configKey || partner === mint)
    throw Error('Mint, config and wallet must be distinct.')
  const curve = shape(spec, opening)
  const pool = await dbc.deriveDbcPoolAddress(WSOL, baseMint.address, config.address)
  const ac = {
    payer,
    config,
    quoteMint: WSOL,
    program: DBC,
    eventAuthority: await dbc.deriveDbcEventAuthority(),
    systemProgram: address('11111111111111111111111111111111'),
  }
  const meta = dbc.METAPLEX_PROGRAM_ID
  const mintMetadata = address(
    String(
      PublicKey.findProgramAddressSync(
        [Buffer.from('metadata'), pk(meta).toBuffer(), pk(mint).toBuffer()],
        pk(meta),
      )[0],
    ),
  )
  const create = dbc.getCreateConfig2Instruction({
    ...ac,
    feeClaimer: partner,
    leftoverReceiver: payer.address,
    configParameters: curve,
    transferFeeParameters: null,
  })
  const init = dbc.getInitializeVirtualPoolWithSplTokenInstruction({
    ...ac,
    config: config.address,
    pool,
    creator: payer,
    baseMint,
    baseVault: await dbc.deriveDbcTokenVaultAddress(pool, baseMint.address),
    quoteVault: await dbc.deriveDbcTokenVaultAddress(pool, WSOL),
    poolAuthority: await dbc.deriveDbcPoolAuthority(),
    tokenProgram: TOKEN,
    tokenQuoteProgram: TOKEN,
    metadataProgram: meta,
    mintMetadata,
    params: { name: spec.name, symbol: spec.symbol, uri: spec.uri },
  })
  const custom = index >= rangeBase
  const { curveFeeBps, poolFeeBps } = feeRates(spec)
  const args = Buffer.alloc(custom ? 7 : 3)
  args[0] = custom ? (index >> 8) + (opening ? 0x10 : 0) : 1
  args[1] = index & 255
  args[2] = spec.creatorPct
  if (custom) {
    args.writeUInt16LE(curveFeeBps, 3)
    args.writeUInt16LE(poolFeeBps, 5)
  }
  const guard = new TransactionInstruction({
    programId: pk(chain.program),
    keys: [creator, configKey, pool, mint, partner, SYSVAR_INSTRUCTIONS_PUBKEY.toString()].map((v, i) => ({
      pubkey: pk(v),
      isSigner: i === 0 || i === 1 || i === 3,
      isWritable: false,
    })),
    data: args,
  })
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 }),
    // The default price is zero. Omit its redundant instruction on v2 so
    // both rate commitments fit even with a full-length name and URI.
    ...(custom ? [] : [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 })]),
    toWeb3(create),
    toWeb3(init),
    guard,
  ]
  const terms = {
    version: opening ? 3 : index >= rangeBase ? 2 : 1,
    cluster: chain.genesis,
    guard: chain.program,
    dbc: DBC,
    creator,
    partner,
    mint,
    config: configKey,
    pool,
    metadata: mintMetadata,
    name: spec.name,
    symbol: spec.symbol,
    uri: spec.uri,
    units: spec.supply,
    decimals: 6,
    creatorPct: spec.creatorPct,
    threshold: reserveLamports(spec.reserve),
    permanentlyLockedPct: 100,
    curveFeeBps,
    ...(custom ? { poolFeeBps } : {}),
    graduationProgram: DAMM,
    graduationConfig: custom ? CUSTOM_CONFIG : DAMM_CONFIG,
    start: curve.sqrtStartPrice,
    end: curve.curve[0].sqrtPrice,
    liquidity: curve.curve[0].liquidity,
  }
  return { ixs, terms, hash: await sha(serialise(terms)) }
}
export type Terms = Awaited<ReturnType<typeof instructions>>['terms']
export type Account = { owner: PublicKey; data: Uint8Array; executable?: boolean }
export function checkConfig(cfg: Account | null, terms: Terms) {
  if (!cfg || cfg.executable || String(cfg.owner) !== DBC || cfg.data.length !== 1048)
    throw Error('Missing or invalid curve configuration.')
  const a = dbc.getPoolConfigDecoder().decode(cfg.data)
  const supply = BigInt(terms.units) * 1_000_000n
  if (
    !Buffer.from(a.discriminator).equals(Buffer.from(dbc.POOL_CONFIG_DISCRIMINATOR)) ||
    a.feeClaimer !== terms.partner ||
    a.leftoverReceiver !== terms.creator ||
    a.quoteMint !== WSOL
  )
    throw Error('Unexpected curve configuration or creator.')
  const custom = terms.version >= 2
  const raw = Buffer.from(cfg.data)
  if (
    terms.graduationConfig !== (custom ? CUSTOM_CONFIG : DAMM_CONFIG) ||
    a.creatorTradingFeePercentage !== terms.creatorPct ||
    a.migrationQuoteThreshold !== terms.threshold ||
    a.tokenDecimal !== 6 ||
    a.tokenType !== 0 ||
    a.tokenUpdateAuthority !== 1 ||
    a.poolFees.baseFee.cliffFeeNumerator !== BigInt(terms.curveFeeBps) * 100000n ||
    raw.subarray(112, 233).some(Boolean) ||
    a.poolFees.dynamicFee.initialized !== 0 ||
    a.collectFeeMode !== 0 ||
    a.migrationOption !== 1 ||
    a.migrationFeeOption !==
      (custom ? dbc.MigrationFeeOption.Customizable : dbc.MigrationFeeOption.FixedBps100) ||
    a.migratedPoolFeeBps !== (custom ? terms.poolFeeBps : 0) ||
    a.migratedCollectFeeMode !== 0 ||
    a.migratedDynamicFee !== 0 ||
    a.migratedPoolBaseFeeMode !== 0 ||
    raw.subarray(364, 392).some(Boolean) ||
    a.creatorPermanentLockedLiquidityPercentage !== 100 ||
    a.creatorLiquidityPercentage ||
    a.partnerLiquidityPercentage ||
    a.partnerPermanentLockedLiquidityPercentage ||
    a.poolCreationFee ||
    a.migrationFeePercentage ||
    a.fixedTokenSupplyFlag !== 1 ||
    a.preMigrationTokenSupply !== supply ||
    a.postMigrationTokenSupply !== supply ||
    a.sqrtStartPrice !== terms.start ||
    a.curve[0].sqrtPrice !== terms.end ||
    a.curve[0].liquidity !== terms.liquidity ||
    a.curve.slice(1).some((pt) => pt.liquidity !== 0n || pt.sqrtPrice !== 0n)
  )
    throw Error('On-chain curve or distribution differs from the signed specification.')
}
export function decodeLaunch(
  cfg: Account | null,
  p: Account | null,
  m: Account | null,
  terms: Terms,
  initial = false,
) {
  if (
    !cfg ||
    !p ||
    !m ||
    String(cfg.owner) !== DBC ||
    String(p.owner) !== DBC ||
    String(m.owner) !== TOKEN ||
    cfg.data.length !== 1048 ||
    p.data.length !== 424 ||
    m.data.length !== 82
  )
    throw Error('Missing launch data or unexpected program owner.')
  checkConfig(cfg, terms)
  const state = dbc.getVirtualPoolDecoder().decode(p.data),
    b = state.poolState
  const same = (a: ArrayLike<number>, b: ArrayLike<number>) => Buffer.from(a).equals(Buffer.from(b))
  const v = Buffer.from(m.data),
    supply = BigInt(terms.units) * 1000000n
  if (
    !same(state.discriminator, dbc.VIRTUAL_POOL_DISCRIMINATOR) ||
    b.config !== terms.config ||
    b.baseMint !== terms.mint ||
    b.creator !== terms.creator
  )
    throw Error('Launch accounts do not match the signed specification.')
  if (
    v.readUInt32LE(0) !== 0 ||
    v.readUInt32LE(46) !== 0 ||
    v[44] !== 6 ||
    v[45] !== 1 ||
    v.readBigUInt64LE(36) > supply
  )
    throw Error('Mint supply or authority differs from policy.')
  if (
    initial &&
    (b.baseReserve !== supply ||
      b.quoteReserve !== 0n ||
      b.isMigrated !== 0 ||
      v.readBigUInt64LE(36) !== supply)
  )
    throw Error('Unexpected initial reserves.')
  return {
    quote: b.quoteReserve,
    base: b.baseReserve,
    creatorFees: b.creatorQuoteFee,
    partnerFees: b.partnerQuoteFee,
    migrated: b.isMigrated === 1,
    progress: b.migrationProgress,
    supply: v.readBigUInt64LE(36),
  }
}
