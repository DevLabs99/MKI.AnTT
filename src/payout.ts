import { PublicKey } from '@solana/web3.js'

export type Policy = { total: string; bps: string; creator: string; treasury: string }
export type Observation = {
  creatorPaid: string
  treasuryPaid: string
  creatorTo: string
  treasuryTo: string
}
export const sample: Policy = {
  total: '101',
  bps: '5000',
  creator: 'swqrv48gsrwpBFbftEwnP2vB4jckpvfGJfXkwaniLCC',
  treasury: '29d2S7vB453rNYFdR5Ycwt7y9haRT5fwVwL9zTmBhfV2',
}
export const unit = 10000n
export const maxU64 = (1n << 64n) - 1n

function integer(value: string, name: string, max = maxU64) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value) || BigInt(value) > max)
    throw Error(name + ' must be a whole number from 0 to ' + max + ' without leading zeros.')
  return BigInt(value)
}
function account(value: string, name: string) {
  try {
    if (
      typeof value === 'string' &&
      value.length >= 32 &&
      value.length <= 44 &&
      new PublicKey(value).toBase58() === value &&
      value !== PublicKey.default.toBase58()
    )
      return value
  } catch {
    /* A malformed base58 key is invalid input. */
  }
  throw Error('Enter a valid ' + name + ' address. The system program is excluded.')
}
export function expectedSplit({ total, bps, creator, treasury }: Policy) {
  const n = integer(total, 'Total fee')
  const scaled = n * integer(bps, 'Creator bps', unit)
  if (account(creator, 'creator') === account(treasury, 'treasury'))
    throw Error('Choose two distinct recipients.')
  const share = scaled / unit
  return {
    creatorPaid: String(share),
    treasuryPaid: String(n - share),
    creatorTo: creator,
    treasuryTo: treasury,
    remainder: String(scaled % unit),
  }
}
export function example(policy: Policy, kind: 'match' | 'up' | 'swap' | 'short' = 'match'): Observation {
  const { remainder, ...observed } = expectedSplit(policy)
  if (kind === 'up' && remainder !== '0') {
    observed.creatorPaid = String(BigInt(observed.creatorPaid) + 1n)
    observed.treasuryPaid = String(BigInt(observed.treasuryPaid) - 1n)
  }
  if (kind === 'swap') return { ...observed, creatorTo: policy.treasury, treasuryTo: policy.creator }
  if (kind === 'short' && policy.total !== '0') {
    const field = observed.treasuryPaid === '0' ? 'creatorPaid' : 'treasuryPaid'
    observed[field] = String(BigInt(observed[field]) - 1n)
  }
  return observed
}

// The observation is role-labelled. Conservation alone cannot detect a swapped pair.
export function audit(policy: Policy, observed: Observation) {
  const expected = expectedSplit(policy)
  const c = integer(observed.creatorPaid, 'Creator payout')
  const t = integer(observed.treasuryPaid, 'Treasury payout')
  const toC = account(observed.creatorTo, 'creator destination')
  const toT = account(observed.treasuryTo, 'treasury destination')
  const n = BigInt(policy.total),
    scaled = n * BigInt(policy.bps)
  const checks = {
    conservation: c + t === n,
    floor: c * unit <= scaled && scaled < (c + 1n) * unit,
    remainder: observed.treasuryPaid === expected.treasuryPaid,
    creator: toC === policy.creator,
    treasury: toT === policy.treasury,
  }
  return {
    schema: 'mki.payout.v1',
    scope: 'Offline comparison of role-labelled amounts and addresses only',
    policy: { ...policy },
    observed: { ...observed },
    expected,
    checks,
    delta: String(c + t - n),
    pass: Object.values(checks).every(Boolean),
  }
}
