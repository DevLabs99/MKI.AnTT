import templates from './guard-source.json' with { type: 'json' }
import { digest, type BuildInput } from './engine.ts'
import { reproduce } from './replay.ts'
import type { Build, Files } from './program'

export type GuardPlan = { creatorBps: string; limit: string; total: string }
export const preset: GuardPlan = { creatorBps: '5000', limit: '1000000', total: '101' }
export const u64 = (1n << 64n) - 1n
export function natural(s: string, max = u64) {
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(s) || BigInt(s) > max)
    throw Error('Expected a whole number from 0 to ' + max + '.')
  return BigInt(s)
}
export function policy(plan: GuardPlan) {
  if (!plan || Object.keys(plan).sort().join(',') !== 'creatorBps,limit,total')
    throw Error('Invalid guard plan.')
  natural(plan.creatorBps, 10000n)
  const limit = natural(plan.limit)
  const total = natural(plan.total, 1000000n)
  if (!total || total > limit)
    throw Error('Choose a sample from 1 to 1,000,000 lamports within the policy limit.')
  return {
    format: 'mki.payout/1',
    creatorBps: plan.creatorBps,
    limit: plan.limit,
    rounding: 'floor',
    remainder: 'treasury',
    accounts: 'distinct, bound at vault creation',
    certificate: 'divmod/1',
  }
}
export function generate(plan: GuardPlan) {
  const spec = policy(plan)
  const render = (source: string) =>
    source.replace(/\b(5000|1000000)\b/g, (n) => (n === '5000' ? spec.creatorBps : spec.limit))
  const program = render(templates.program)
  const proofs = { lean: render(templates.lean), antt: render(templates.antt) }
  return { spec, program, proofs }
}
export function certificate(total: bigint, bps: bigint) {
  if (total < 1n || total > u64 || bps < 0n || bps > 10000n) throw Error('Invalid certificate inputs.')
  const q = total / 10000n,
    r = total % 10000n,
    w = (r * bps) / 10000n,
    s = (r * bps) % 10000n
  const c = q * bps + w
  return [total, c, total - c, q, r, w, s]
}
export function checkCertificate(plan: GuardPlan, words: bigint[]) {
  const { limit, creatorBps } = policy(plan)
  if (words.length !== 7 || words.some((n) => typeof n !== 'bigint' || n < 0n || n > u64)) return false
  const [n, c, t, q, r, w, s] = words,
    b = BigInt(creatorBps)
  return (
    n > 0n &&
    n <= BigInt(limit) &&
    c + t === n &&
    q * 10000n + r === n &&
    r < 10000n &&
    w * 10000n + s === r * b &&
    s < 10000n &&
    c === q * b + w
  )
}
export type Commitments = { binary: string; specification: string; proof: string; compiler: string }
export async function buildGuard(
  plan: GuardPlan,
  lib: Files['lib'],
  compile: (input: BuildInput) => Promise<Build>,
) {
  const { program, spec, proofs } = generate(plan)
  const input = { name: 'guard.rt', source: program, version: '0.4.0', lib }
  const build = await compile(input)
  const lock = await reproduce(build, await compile(input))
  const commitments = {
    binary: build.hash,
    specification: await digest(JSON.stringify(spec)),
    proof: await digest(JSON.stringify(proofs)),
    compiler: lock.identity.compilerHash,
  }
  return {
    build,
    lock,
    commitments,
    program,
    spec,
    proofs,
    words: certificate(BigInt(plan.total), BigInt(plan.creatorBps)).map(String),
  }
}
export type GuardBuild = Awaited<ReturnType<typeof buildGuard>>
export type Measurement = { label: string; code: number; cu: number; bytes: number }
export type GuardEvidence = {
  format: string
  plan: GuardPlan
  commitments: Commitments
  lock: string
  words: string[]
  native: { lean: string; antt: string }
  cases: Measurement[]
  storage: { vault: number; record: number }
  deltas: string[]
}
export function matchEvidence(plan: GuardPlan, b: GuardBuild, e: GuardEvidence) {
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
  const codes: Record<string, number> = {
    'Create policy vault': 0,
    'Preserve vault rent': 7011,
    'Fund test vault': 0,
    'Wrong signer': 2008,
    'Missing signature': 2002,
    'Swapped recipients': 7008,
    'Redirect creator': 7008,
    'Incorrect rounding': 7006,
    'Unbalanced payout': 7003,
    'Zero payout': 7002,
    ...(BigInt(plan.limit) < u64 ? { 'Over allocation cap': 7002 } : {}),
    'Wrong witness q': 7004,
    'Wrong witness r': 7004,
    'Wrong witness w': 7005,
    'Wrong witness s': 7005,
    'Largest allowed certificate': 0,
    'Malformed certificate': 101,
    'Guarded payout': 0,
    'Repeated sequence': 7009,
    'Next sequence': 0,
    'Close test vault': 0,
  }
  if (
    !Array.isArray(e.cases) ||
    !same(
      e.cases.map((c) => [c.label, c.code]),
      Object.entries(codes),
    ) ||
    e.storage.vault !== 128 ||
    e.storage.record !== 232
  )
    throw Error('Unexpected transaction outcome or storage layout.')
  if (
    e.format !== 'mki.guard-evidence/1' ||
    !same(e.plan, plan) ||
    !same(e.commitments, b.commitments) ||
    e.lock !== b.lock.checksum ||
    !same(e.words, b.words) ||
    e.native.lean !== '4.36.0' ||
    e.native.antt !== '3237c14' ||
    !same(e.deltas, b.words.slice(1, 3)) ||
    !Array.isArray(e.cases) ||
    e.cases.length < 12 ||
    e.cases.some(
      (c) =>
        !Number.isSafeInteger(c.cu) ||
        c.cu <= 0 ||
        !Number.isSafeInteger(c.bytes) ||
        c.bytes <= 0 ||
        c.bytes > 1232,
    )
  )
    throw Error('Mismatched or incomplete native guard evidence.')
}
