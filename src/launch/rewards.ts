import { Buffer } from 'buffer'
import { ComputeBudgetProgram } from '@solana/web3.js'
import * as k from '@solana/kit'
import { DynamicBondingCurveClient } from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
  CpAmm,
  derivePositionAddress,
  getAllPositionNftAccountByOwner,
  getPoolDecoder,
  getPositionDecoder,
  getUnClaimLpFee,
  POSITION_DISCRIMINATOR,
} from '@meteora-ag/cp-amm-sdk'
import { WSOL, TOKEN, DAMM, toWeb3, walletAddress, type Terms, type Account } from './venue.ts'
import { tokenAccount, tokens } from './trades.ts'
import { protocolPct } from './policy.ts'
import { networks } from './networks.ts'
import type { Receipt } from './client.ts'

type Pool = ReturnType<ReturnType<typeof getPoolDecoder>['decode']>
export type ClaimAction = 'Claim pre-bond' | 'Claim post-bond'
export type Claim = {
  amount: bigint
  before: bigint
  createsAccount: boolean
  position?: string
  locked?: bigint
  pool?: string
}

export function checkPoolFees(pool: Pool, t: Terms) {
  if (t.version < 2) return
  const f = pool.poolFees
  const expected = Buffer.alloc(32)
  expected.writeBigUInt64LE(BigInt(t.poolFeeBps!) * 100_000n)
  if (
    pool.tokenAMint !== t.mint ||
    pool.tokenBMint !== WSOL ||
    pool.collectFeeMode !== 1 ||
    f.protocolFeePercent !== protocolPct ||
    f.dynamicFee.initialized !== 0 ||
    f.compoundingFeeBps !== 0 ||
    !Buffer.from(f.baseFee.baseFeeInfo.data).equals(expected)
  )
    throw Error('The DAMM v2 fee or payout mode differs from the signed terms.')
}

// The general SDK lookup can request up to 100 accounts at once. This
// provider allows ten, including when the creator owns unrelated NFTs.
async function creatorPositions(
  rpc: ReturnType<typeof k.createSolanaRpc>,
  owner: k.Address,
  pool: k.Address,
) {
  const nfts = await getAllPositionNftAccountByOwner(rpc, owner)
  const found = []
  for (let offset = 0; offset < nfts.length; offset += 10) {
    const group = nfts.slice(offset, offset + 10)
    const addresses = await Promise.all(group.map((nft) => derivePositionAddress(nft.positionNft)))
    const accounts = await k.fetchEncodedAccounts(rpc, addresses, { commitment: 'finalized' })
    for (const [i, a] of accounts.entries()) {
      if (
        !a.exists ||
        a.programAddress !== DAMM ||
        !Buffer.from(a.data.subarray(0, 8)).equals(Buffer.from(POSITION_DISCRIMINATOR))
      )
        continue
      const positionState = getPositionDecoder().decode(a.data)
      if (positionState.pool === pool && positionState.nftMint === group[i].positionNft)
        found.push({
          position: addresses[i],
          positionNftAccount: group[i].positionNftAccount,
          positionState,
        })
    }
  }
  return found
}

export async function claimInstructions(
  r: Pick<Receipt, 'terms' | 'current' | 'amm'>,
  actor: string,
  action: ClaimAction,
  holding: Account | null,
  endpoint: string = networks.mainnet.url,
) {
  const t = r.terms
  if (t.version < 2 || t.cluster !== networks.mainnet.genesis || actor !== t.creator)
    throw Error('Connect the original creator wallet to claim rewards.')
  const payer = k.createNoopSigner(walletAddress(actor))
  const rpc = k.createSolanaRpc(endpoint)
  const before = tokens(holding, actor, t.mint)
  const signers: k.KeyPairSigner[] = []
  const claim: Claim = { amount: 0n, before, createsAccount: !holding }
  const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: 450000 })
  const positive = (n: bigint) => {
    if (n <= 0n || n > BigInt(Number.MAX_SAFE_INTEGER))
      throw Error('No claimable SOL for this stage. Refresh to check again.')
    return n
  }
  let instructions: readonly k.Instruction[]
  if (action === 'Claim pre-bond') {
    claim.amount = positive(r.current.creatorFees)
    const dbc = new DynamicBondingCurveClient(rpc)
    const tx = await dbc.creator.claimCreatorTradingFee({
      payer,
      creator: payer,
      pool: k.address(t.pool),
      maxBaseAmount: 0n,
      maxQuoteAmount: claim.amount,
    })
    instructions = tx.instructions
  } else {
    if (action !== 'Claim post-bond' || !r.current.migrated || !r.amm)
      throw Error('The pool has not graduated.')
    const cp = new CpAmm(rpc)
    const [state, positions] = await Promise.all([
      cp.fetchPoolState(r.amm),
      creatorPositions(rpc, payer.address, r.amm),
    ])
    checkPoolFees(state, t)
    const locked = positions.filter(
      ({ positionState: p }) =>
        p.pool === r.amm && p.permanentLockedLiquidity > 0n && p.unlockedLiquidity === 0n,
    )
    if (locked.length !== 1) throw Error('Expected one permanently locked position in the creator wallet.')
    const { position, positionState, positionNftAccount } = locked[0]
    const q = getUnClaimLpFee(state, positionState)
    if (q.feeTokenA !== 0n) throw Error('Unexpected non-SOL reward.')
    claim.amount = positive(q.feeTokenB)
    claim.position = position
    claim.pool = r.amm
    claim.locked = positionState.permanentLockedLiquidity
    // Use a fresh owner for the temporary WSOL account, even if the creator has their own.
    const tempWSolAccount = await k.generateKeyPairSigner()
    signers.push(tempWSolAccount)
    const tx = await cp.claimPositionFee({
      owner: payer,
      pool: r.amm,
      position,
      positionNftAccount,
      tempWSolAccount,
      tokenAMint: k.address(t.mint),
      tokenBMint: WSOL,
      tokenAVault: state.tokenAVault,
      tokenBVault: state.tokenBVault,
      tokenAProgram: TOKEN,
      tokenBProgram: TOKEN,
    })
    instructions = tx.instructions
  }
  const ixs = [budget, ...instructions.map(toWeb3)]
  const wrapped = tokenAccount(actor, WSOL)
  if (ixs.some((ix) => ix.keys.some((a) => String(a.pubkey) === wrapped)))
    throw Error('The claim would touch your existing wrapped SOL account.')
  return { claim, ixs, signers }
}

export function checkClaimResult(
  claim: Claim,
  t: Terms,
  creatorFees: bigint,
  pool: Account | null,
  position: Account | null,
  holding: (Account & { lamports: number }) | null,
) {
  if (!holding || tokens(holding, t.creator, t.mint) !== claim.before)
    throw Error('Unexpected token balance after claiming.')
  if (!claim.position) {
    if (creatorFees !== 0n) throw Error('Pre-bond rewards changed. Refresh the quote.')
  } else {
    if (!pool || !position || String(position.owner) !== DAMM || String(pool.owner) !== DAMM)
      throw Error('Missing DAMM position.')
    const p = getPositionDecoder().decode(position.data)
    const state = getPoolDecoder().decode(pool.data)
    checkPoolFees(state, t)
    const q = getUnClaimLpFee(state, p)
    if (
      !Buffer.from(p.discriminator).equals(Buffer.from(POSITION_DISCRIMINATOR)) ||
      p.pool !== claim.pool ||
      p.permanentLockedLiquidity !== claim.locked ||
      p.unlockedLiquidity !== 0n ||
      q.feeTokenA ||
      q.feeTokenB
    )
      throw Error('Post-bond position or payout changed. Refresh the quote.')
  }
  const deposit = claim.createsAccount ? holding.lamports : 0
  if (!Number.isSafeInteger(deposit) || deposit < 0 || deposit > 2_500_000)
    throw Error('Unexpected token account deposit.')
  return deposit
}
export function checkClaimDebit(claim: Claim, deposit: number, fee: number, debit: number) {
  if (!Number.isSafeInteger(debit) || BigInt(deposit + fee - debit) !== claim.amount)
    throw Error('Creator payout changed. Review a fresh claim.')
}
