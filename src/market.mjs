// Shared browser / CLI adapter for the v2 Kit SDKs. Discovery never supplies
// prices. All inputs to the executable quote come from one confirmed bank.
import DLMM, {
  getFeeMode,
  deriveBinArray,
  deriveBinArrayBitmapExtension,
  getLbPairDecoder,
  getBinArrayBitmapExtensionDecoder,
  getBinArrayLowerUpperBinId,
  findNextBinArrayIndexWithLiquidity,
} from '@meteora-ag/dlmm'
import { CpAmm, SwapMode, getPoolDecoder } from '@meteora-ag/cp-amm-sdk'
import { createNoopSigner } from '@solana/kit'
import { PublicKey, Connection, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { decodePool, programs } from './chain.ts'
import { programData } from './guard-client.ts'
import { digest } from './engine.ts'
import { SPL } from './settlement-client.ts'
import { certificate } from './guards.ts'
import { genesis } from './deployment.ts'
import { actor, parseRequest } from './execution.ts'

const clockId = String(SYSVAR_CLOCK_PUBKEY),
  token = String(SPL)
const loader = 'BPFLoaderUpgradeab1e11111111111111111111111'
const bytes = (a) => Buffer.from(a.data, 'base64')
const account = (a) => a && { ...a, owner: new PublicKey(a.owner), data: bytes(a) }
function requireOwner(a, owner) {
  if (!a || a.owner !== owner || a.executable) throw Error('Unexpected account owner or missing account.')
  return bytes(a)
}
async function arrays(pool, data, bitmap, sellA) {
  const pair = getLbPairDecoder().decode(data)
  const ext = bitmap ? getBinArrayBitmapExtensionDecoder().decode(requireOwner(bitmap, programs[0])) : null
  const keys = []
  let active = pair.activeId
  for (let n = 0; n < 5; n++) {
    const i = findNextBinArrayIndexWithLiquidity(sellA, active, pair, ext)
    if (i == null) break
    keys.push((await deriveBinArray(pool, i, programs[0]))[0])
    const [lo, hi] = getBinArrayLowerUpperBinId(i)
    active = sellA ? Number(lo) - 1 : Number(hi) + 1
  }
  if (!keys.length) throw Error('No active liquidity in this direction.')
  return { keys, oracle: pair.oracle, rewards: pair.rewardInfos.flatMap((r) => [r.mint, r.vault]) }
}
async function read(rpc, keys, minContextSlot) {
  const addresses = [...new Set(keys)]
  const { context, value } = await rpc.getMultipleAccountsInfoAndContext(
    addresses.map((k) => new PublicKey(k)),
    { commitment: 'confirmed', minContextSlot },
  )
  const records = Object.fromEntries(
    addresses.map((k, i) => {
      const a = value[i]
      return [
        k,
        a && {
          lamports: a.lamports,
          executable: a.executable,
          owner: String(a.owner),
          data: Buffer.from(a.data).toString('base64'),
        },
      ]
    }),
  )
  return { slot: context.slot, records }
}
export async function capture(
  request,
  withBinary = false,
  rpc = new Connection('https://api.mainnet-beta.solana.com', {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
    fetch: (u, o) => fetch(u, { ...o, signal: AbortSignal.timeout(45000) }),
  }),
  compact = false,
) {
  return readMarket(request, withBinary, rpc, '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', compact)
}
export function captureDevnet(request, rpc, withBinary = false) {
  return readMarket(request, withBinary, rpc, genesis)
}
async function readMarket(request, withBinary, rpc, expected, compact = false) {
  const { pool, side } = parseRequest(request)
  if ((await rpc.getGenesisHash()) !== expected)
    throw Error(expected === genesis ? 'Expected devnet account data.' : 'Expected mainnet account data.')
  const bitmap = (await deriveBinArrayBitmapExtension(pool, programs[0]))[0]
  const first = await read(rpc, [pool, bitmap], 0)
  const p = decodePool(account(first.records[pool])),
    pid = first.records[pool].owner
  const keys = [pool, clockId, ...p.mints.map(String), ...p.vaults.map(String)]
  if (pid === programs[0]) {
    const bins = await arrays(pool, bytes(first.records[pool]), first.records[bitmap], side === 'AtoB')
    // The public fallback permits ten accounts. Keep a single confirmed bank
    // and reject orders requiring additional arrays instead of combining slots.
    keys.push(
      bitmap,
      bins.oracle,
      ...(compact && !withBinary ? bins.keys.slice(0, 1) : bins.keys),
      ...bins.rewards,
    )
  }
  const pd = String(programData(new PublicKey(pid)))
  if (withBinary) keys.push(pid, pd)
  const { slot, records } = await read(rpc, keys, first.slot)
  const cur = decodePool(account(records[pool]))
  if (
    p.type !== cur.type ||
    String(p.mints) !== String(cur.mints) ||
    String(p.vaults) !== String(cur.vaults)
  )
    throw Error('Pool changed. Refresh the snapshot.')
  let deployment = null,
    elf
  if (withBinary) {
    const code = records[pid],
      data = requireOwner(records[pd], loader)
    if (
      !code?.executable ||
      code.owner !== loader ||
      bytes(code).length !== 36 ||
      bytes(code).readUInt32LE() !== 2 ||
      String(new PublicKey(bytes(code).subarray(4))) !== pd ||
      data.readUInt32LE() !== 3 ||
      data[12] > 1 ||
      data.readBigUInt64LE(4) > BigInt(slot) ||
      !data.subarray(45, 49).equals(Buffer.from([127, 69, 76, 70]))
    )
      throw Error('Invalid loader deployment.')
    elf = data.subarray(45)
    deployment = { program: pid, slot: String(data.readBigUInt64LE(4)), hash: await digest(elf) }
    delete records[pid]
    delete records[pd]
  }
  const snapshot = { slot, records, deployment, ...(compact && !withBinary ? { binLimit: 1 } : {}) }
  return { snapshot, elf }
}
function frozen(records) {
  const result = (value) => ({ send: async () => ({ value }) })
  const get = (k) => {
    const a = records[k]
    return a
      ? { ...a, data: [a.data, 'base64'], space: BigInt(bytes(a).length), lamports: BigInt(a.lamports) }
      : null
  }
  return { getMultipleAccounts: (keys) => result(keys.map(get)), getAccountInfo: (key) => result(get(key)) }
}
export async function quote(request, snapshot, user = actor, exactOut = false) {
  const { pool, side, amount, tolerance } = parseRequest(request)
  const { slot, records } = snapshot
  const p = decodePool(account(records[pool])),
    sellA = side === 'AtoB',
    pid = records[pool].owner
  const clock = bytes(records[clockId])
  if (clock.length !== 40 || clock.readBigUInt64LE(0) !== BigInt(slot))
    throw Error('Snapshot clock mismatch.')
  const [a, b] = p.mints.map(String),
    [x, y] = p.vaults.map(String)
  const decimals = [a, b].map((k, i) => {
    const mint = requireOwner(records[k], token),
      vault = requireOwner(records[[x, y][i]], token)
    if (
      mint.length !== 82 ||
      mint[45] !== 1 ||
      vault.length !== 165 ||
      vault[108] !== 1 ||
      !vault.subarray(0, 32).equals(p.mints[i].toBuffer())
    )
      throw Error('Expected classic SPL vaults and mints.')
    return mint[44]
  })
  const from = sellA ? a : b,
    to = sellA ? b : a,
    signer = createNoopSigner(user),
    rpc = frozen(records)
  const quantity = BigInt(amount),
    bps = Number(tolerance)
  let input = quantity,
    out,
    fee,
    feeMint,
    bins = [],
    build
  if (p.type === 'DLMM') {
    const venue = await DLMM.create(rpc, pool, { skipSolWrappingOperation: true })
    const bs = await venue.getBinArrayForSwap(sellA, snapshot.binLimit === 1 ? 1 : 5)
    for (const bin of bs) {
      requireOwner(records[bin.publicKey], pid)
      if (bin.account.lbPair !== pool) throw Error('Bin array mismatch.')
    }
    const q = exactOut
      ? venue.swapQuoteExactOut(quantity, sellA, bps, bs)
      : venue.swapQuote(quantity, sellA, bps, bs, false)
    if (exactOut) input = q.inAmount
    if (!exactOut && q.consumedInAmount !== quantity) throw Error('Partial fill is unsupported.')
    out = q.outAmount
    fee = q.fee + q.protocolFee
    feeMint = (exactOut ? getFeeMode(venue.lbPair, sellA).feeOnInput : q.feeOnInput) ? from : to
    bins = q.binArraysPubkey
    build = exactOut
      ? (maxInAmount) =>
          venue.swapExactOut({
            inToken: from,
            outToken: to,
            outAmount: quantity,
            maxInAmount,
            lbPair: pool,
            user: signer,
            binArraysPubkey: bins,
          })
      : (minOutAmount) =>
          venue.swap({
            inToken: from,
            outToken: to,
            inAmount: quantity,
            minOutAmount,
            lbPair: pool,
            user: signer,
            binArraysPubkey: bins,
          })
  } else {
    const venue = new CpAmm(rpc)
    const state = getPoolDecoder().decode(bytes(records[pool]))
    const q = venue.getQuote2({
      poolState: state,
      currentPoint: state.activationType === 0 ? BigInt(slot) : clock.readBigInt64LE(32),
      inputTokenMint: from,
      slippage: bps,
      hasReferral: false,
      tokenADecimal: decimals[0],
      tokenBDecimal: decimals[1],
      ...(exactOut
        ? { swapMode: SwapMode.ExactOut, amountOut: quantity }
        : { swapMode: SwapMode.ExactIn, amountIn: quantity }),
    })
    if (q.amountLeft !== 0n) throw Error('Partial fill is unsupported.')
    if (exactOut) input = q.includedFeeInputAmount
    out = q.outputAmount
    feeMint = q.includedFeeInputAmount > q.excludedFeeInputAmount ? from : to
    fee = q.claimingFee + q.protocolFee + q.compoundingFee + q.referralFee
    build = (minimumAmountOut) =>
      venue.swap2({
        payer: signer,
        pool,
        inputTokenMint: from,
        outputTokenMint: to,
        tokenAVault: x,
        tokenBVault: y,
        tokenAMint: a,
        tokenBMint: b,
        tokenAProgram: token,
        tokenBProgram: token,
        ...(exactOut
          ? { swapMode: SwapMode.ExactOut, amountOut: quantity, maximumAmountIn: minimumAmountOut }
          : { swapMode: SwapMode.ExactIn, amountIn: quantity, minimumAmountOut }),
      })
  }
  if (!out) throw Error('Output rounds to zero. Increase the input.')
  if (exactOut && (out !== quantity || !input)) throw Error('Could not fill the requested output.')
  const minimum = exactOut ? quantity : certificate(out, BigInt(bps))[2]
  const maximum = exactOut ? input + certificate(input, BigInt(bps))[1] : input
  if (maximum > 0xffffffffffffffffn) throw Error('Input exceeds u64.')
  // Only keep the SDK swap. The harness pre-funds both ATAs, including WSOL.
  // No account creation, wrapping, closure or payment instructions are forwarded.
  const { instructions } = await build(exactOut ? maximum : minimum)
  const matches = instructions.filter((ix) => ix.programAddress === pid)
  if (matches.length !== 1) throw Error('Expected exactly one swap.')
  const ix = matches[0]
  const instruction = {
    program: pid,
    accounts: ix.accounts.map(({ address, role }) => ({ address, role })),
    data: Buffer.from(ix.data).toString('base64'),
  }
  const stateId = await digest(JSON.stringify(snapshot))
  return {
    ...(exactOut ? { input: String(input), maximum: String(maximum) } : {}),
    venue: p.type,
    slot,
    from,
    to,
    decimals: sellA ? decimals : decimals.reverse(),
    out: String(out),
    minimum: String(minimum),
    fee: String(fee),
    feeMint,
    bins,
    instruction,
    stateId,
  }
}
