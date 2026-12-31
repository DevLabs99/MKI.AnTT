export type LaunchSpec = {
  name: string
  symbol: string
  uri: string
  supply: number
  reserve: string
  creatorPct: number
  partner: string
  // Total trader fees, in whole basis points. V1 uses fixed presets.
  curveFeeBps?: number
  poolFeeBps?: number
}
export const defaults: LaunchSpec = {
  name: 'Penguin Pilot',
  symbol: 'PILOT',
  uri: '',
  supply: 1000000,
  reserve: '0.01',
  creatorPct: 20,
  partner: '',
}
export const defaultFeeBps = 100
export const maxFeeBps = 375
export const protocolPct = 20
export const rewardChoices = Array.from({ length: 15 }, (_, i) => (i + 1) * 25)
export function feeRates(s: Pick<LaunchSpec, 'reserve' | 'curveFeeBps' | 'poolFeeBps'>) {
  const { curveFeeBps = defaultFeeBps, poolFeeBps = defaultFeeBps } = s
  if (
    ![curveFeeBps, poolFeeBps].every((n) => Number.isInteger(n) && n <= maxFeeBps) ||
    curveFeeBps < 25 ||
    poolFeeBps < 10
  )
    throw Error('Invalid creator reward. Maximum 3% per stage.')
  if (!wholeTarget(s.reserve) && (curveFeeBps !== defaultFeeBps || poolFeeBps !== defaultFeeBps))
    throw Error('Independent creator rewards require the new mainnet guard.')
  return { curveFeeBps, poolFeeBps }
}
export const percent = (bps: number) =>
  (bps / 100).toLocaleString('en-US', { maximumFractionDigits: 5 }) + '%'
export const rewardBps = (bps: number, share = 100) => (bps * (100 - protocolPct) * share) / 10000
// Integer DBC quote fees round up, protocol and creator shares round down.
// Post-bond LP accounting can introduce another rounding step.
export function rewardExample(bps: number, share = 100, volume = 1_000_000_000n) {
  if (!Number.isSafeInteger(bps) || bps < 10 || bps > maxFeeBps || volume < 0n)
    throw Error('Invalid fee estimate.')
  const gross = (volume * BigInt(bps) + 9999n) / 10000n
  const protocol = (gross * BigInt(protocolPct)) / 100n
  return { gross, protocol, ...shares(gross - protocol, share) }
}
export const supplies = [1000000, 1000000000]
export const reserves = ['0.01', '0.1', '1', '10']
export const thresholds = [10000000n, 100000000n, 1000000000n, 10000000000n]
// V1 receipts keep their original [1, index, percentage] encoding.
// A v2 target uses the first two bytes as one big-endian profile ID.
export const minTarget = 100
export const maxTarget = 500
export const targetCount = maxTarget - minTarget + 1
export const rangeBase = 0x2000
export function wholeTarget(text: string) {
  return typeof text === 'string' && /^(?:[1-4][0-9]{2}|500)$/.test(text)
}
export const targetError = 'Enter a whole number from 100 to 500 SOL.'
export function decodeProfile(first: number, second: number) {
  const legacy = first === 1
  const index = legacy ? second : first * 256 + second - rangeBase
  const count = legacy ? reserves.length : targetCount
  if (!Number.isInteger(index) || index < 0 || index >= supplies.length * count)
    throw Error('Unknown graduation profile.')
  return {
    supply: supplies[Math.floor(index / count)],
    reserve: legacy ? reserves[index % count] : String(minTarget + (index % count)),
  }
}
export function reserveLamports(text: string) {
  if (wholeTarget(text)) return BigInt(text) * 1_000_000_000n
  const legacy = reserves.indexOf(text)
  if (legacy < 0) throw Error(targetError)
  return thresholds[legacy]
}
export const modes = ['As promised', 'Shift 1 lamport', 'Graduate early', 'Unlock 1% of LP'] as const
export type Scenario = (typeof modes)[number]
export function validate(spec: LaunchSpec) {
  feeRates(spec)
  const { name, symbol, uri, supply, reserve, creatorPct, partner } = spec
  if (
    !name ||
    name.trim() !== name ||
    new TextEncoder().encode(name).length > 32 ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name)
  )
    throw Error('Use a token name of 1 to 32 UTF-8 bytes without surrounding spaces or controls.')
  if (!/^[A-Z0-9]{1,10}$/.test(symbol))
    throw Error('Use 1 to 10 uppercase letters or digits for the ticker.')
  if (uri) {
    if (!/^https:\/\/[\x21-\x7e]+$/.test(uri) || uri.length > 70)
      throw Error('Use an HTTPS metadata link of at most 70 characters, or leave it empty.')
    const u = new URL(uri)
    if (u.username || u.password || !u.hostname)
      throw Error('Use a public metadata link without credentials.')
  }
  if (!supplies.includes(supply) || (!wholeTarget(reserve) && !reserves.includes(reserve)))
    throw Error('Choose a supported launch profile.')
  if (!Number.isInteger(creatorPct) || creatorPct < 0 || creatorPct > 100)
    throw Error('Creator share must be a whole percentage from 0 to 100.')
  if (partner && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(partner))
    throw Error('Enter a valid Solana partner address.')
  if (wholeTarget(reserve))
    return rangeBase + supplies.indexOf(supply) * targetCount + Number(reserve) - minTarget
  return supplies.indexOf(supply) * reserves.length + reserves.indexOf(reserve)
}
export function shares(net: bigint, pct: number) {
  if (
    typeof net !== 'bigint' ||
    net < 0n ||
    net > 18446744073709551615n ||
    !Number.isInteger(pct) ||
    pct < 0 ||
    pct > 100
  )
    throw Error('Invalid net fee or percentage.')
  const creator = (net * BigInt(pct)) / 100n
  return { creator, partner: net - creator }
}
export function sol(n: bigint) {
  return (n / 1000000000n).toString() + '.' + (n % 1000000000n).toString().padStart(9, '0')
}
export function rules(s: LaunchSpec) {
  validate(s)
  const { curveFeeBps, poolFeeBps } = feeRates(s)
  const { creator, partner } = wholeTarget(s.reserve)
    ? rewardExample(curveFeeBps, s.creatorPct)
    : shares(10000n, s.creatorPct)
  return { threshold: reserveLamports(s.reserve), creator, partner, lock: 100, curveFeeBps, poolFeeBps }
}
export function compare(s: LaunchSpec, received: ReturnType<typeof rules>) {
  const x = rules(s)
  const failures: string[] = []
  if (received.curveFeeBps !== x.curveFeeBps || received.poolFeeBps !== x.poolFeeBps)
    failures.push('A pre-bond or post-bond fee changed.')
  if (received.threshold < x.threshold)
    failures.push('Graduation is one or more lamports below the required reserve.')
  if (received.creator + received.partner !== x.creator + x.partner) failures.push('The fee total changed.')
  if (received.creator !== x.creator || received.partner !== x.partner)
    failures.push(
      received.creator === x.creator - 1n && received.partner === x.partner + 1n
        ? 'The fee total matches, but the creator is short 1 lamport.'
        : 'The payout differs from the published split.',
    )
  if (received.lock !== x.lock) failures.push('All migrated LP must be permanently locked.')
  return failures
}
export function rehearse(s: LaunchSpec, mode: Scenario) {
  const promised = rules(s),
    actual = { ...promised }
  if (mode === modes[1]) {
    const offset = actual.creator === 0n ? -1n : 1n
    actual.creator -= offset
    actual.partner += offset
  } else if (mode === modes[2]) actual.threshold--
  else if (mode === modes[3]) actual.lock--
  else if (mode !== modes[0]) throw Error('Unknown scenario.')
  const failures = compare(s, actual)
  return { mode, promised, actual, failures, passed: failures.length === 0 }
}
export function serialise(o: unknown) {
  return JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? String(v) : v), 2)
}
export async function sha(bytes: string | Uint8Array) {
  const input = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', input)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}
