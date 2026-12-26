import { digest, type BuildInput } from './engine.ts'
import { models, parseClaim, testWitness } from './models.mjs'
import type { Build, Files } from './program'
import {
  exampleInput,
  reproduce,
  requestFor,
  review,
  suites,
  type ReleaseReceipt,
  type Suite,
} from './replay.ts'

export const checkpoints: Record<Suite, string> = {
  counter: 'Increment by 7',
  vault: 'One second early',
  amm: 'One unit above quote',
  escrow: 'Reject redirected payment',
  multisig: 'Below quorum',
}
export type Plan = {
  suite: Suite
  baseline: string
  candidate: string
  claim: string
  maxExtraCU: number
  maxExtraBytes: number
  maxCU: number
}
export function sample(files: Files, suite: Suite = 'counter', broken = false): Plan {
  const name = 'rattler_' + suite + '.rt'
  return {
    suite,
    baseline: exampleInput(files, name).source,
    candidate: exampleInput(files, name, broken).source,
    claim: models[suite].source,
    maxExtraCU: 0,
    maxExtraBytes: 0,
    maxCU: 200000,
  }
}
export const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function need(ok: unknown, msg: string): asserts ok {
  if (!ok) throw Error(msg)
}
export function validate(plan: Plan) {
  need(
    plan &&
      equal(Object.keys(plan).sort(), [
        'baseline',
        'candidate',
        'claim',
        'maxCU',
        'maxExtraBytes',
        'maxExtraCU',
        'suite',
      ]) &&
      suites.includes(plan.suite),
    'Invalid release plan or unsupported program family.',
  )
  for (const s of [plan.baseline, plan.candidate])
    need(
      typeof s === 'string' && s.trim() && s.length <= 131072,
      'Use two Rattle entries up to 131,072 characters each.',
    )
  for (const [n, max] of [
    [plan.maxExtraBytes, 524288],
    [plan.maxExtraCU, 1400000],
    [plan.maxCU, 1400000],
  ])
    need(
      Number.isSafeInteger(n) && n >= 0 && n <= max && plan.maxCU > 0,
      'Use integer limits and a positive CU ceiling up to 1,400,000.',
    )
  const base = models[plan.suite].source
  const allowed = parseClaim(base).variables as string[]
  const vars = parseClaim(plan.claim).variables as string[]
  need(
    vars.length && vars.every((v) => allowed.includes(v)),
    'Use observed fields only. Choose from ' + allowed.join(', ') + '.',
  )
  return [...new Set([base, plan.claim])]
}
export type Compile = (input: BuildInput) => Promise<Build>
export async function rebuild(plan: Plan, files: Files, compile: Compile) {
  validate(plan)
  const one = async (source: string) => {
    const input = { ...exampleInput(files, 'rattler_' + plan.suite + '.rt'), source }
    const build = await compile(input)
    const lock = await reproduce(build, await compile(input))
    const binary = JSON.parse(requestFor(build, plan.suite).body).binary as string
    return { build, lock, binary }
  }
  return { baseline: await one(plan.baseline), candidate: await one(plan.candidate) }
}
export type Pair = Awaited<ReturnType<typeof rebuild>>
type State = {
  address: string
  absent?: boolean
  owner?: string
  executable?: boolean
  lamports?: string
  size?: number
  data?: string
  sha256?: string
}[]
type Step = {
  label: string
  program: string
  keys: [string, boolean, boolean][]
  data: string
  payer: string
  wireBytes: number
  before: State
  after: State
  units: number
  simulationUnits: number
  observed: string
  pass: boolean
}
type Carry = {
  programId: string
  start: State
  steps: Step[]
  values: Record<string, string>
  checks: ReleaseReceipt['vm']['checks']
  pass: boolean
}
type Side = { receipts: ReleaseReceipt[]; carry: Carry }
export type Evidence = { baseline: Side; candidate: Side }
const sides = ['baseline', 'candidate'] as const
export async function decide(plan: Plan, pair: Pair, evidence: Evidence) {
  const claims = validate(plan),
    issues: string[] = []
  const check = (ok: unknown, msg: string) => {
    if (!ok) issues.push(msg)
  }
  const sidesResult = async (side: (typeof sides)[number]) => {
    const { build, lock, binary } = pair[side],
      { receipts, carry } = evidence[side]
    need(receipts.length === claims.length, 'Missing proof or transaction evidence.')
    const checks = await Promise.all(
      claims.map((claim, i) => review(build, plan.suite, receipts[i], claim)),
    )
    const first = checks[0]
    for (const [i, r] of checks.entries()) {
      need(equal(receipts[i].vm, receipts[0].vm), 'Different VM runs for one statement set.')
      check(r.lean && r.antt, side + ' · statement ' + (i + 1) + ' failed native proof.')
      check(r.trace, side + ' · statement ' + (i + 1) + ' does not hold on the clean run.')
      check(
        testWitness(parseClaim(r.claim), carry.values).pass,
        side + ' · statement ' + (i + 1) + ' does not hold after upgrade.',
      )
    }
    check(first.vm, side + ' · clean run failed a transaction or state check.')
    check(
      carry.pass === true &&
        equal(carry.checks, receipts[0].vm.checks) &&
        equal(carry.values, receipts[0].vm.values),
      side + ' · inherited state failed the suite or diverged from a clean run.',
    )
    const index = first.cases.findIndex((x) => x.label === checkpoints[plan.suite])
    check(
      index > 0 &&
        carry.steps.length > 0 &&
        carry.steps.length === first.cases.length - index &&
        carry.programId ===
          (receipts[0].vm as (typeof receipts)[0]['vm'] & { programId: string }).programId &&
        carry.start?.length &&
        equal(carry.start, carry.steps[0]?.before),
      side + ' · incomplete checkpoint replay.',
    )
    for (const [i, s] of carry.steps.entries()) {
      const row = first.cases[i + index]
      check(
        s.pass === true &&
          s.label === row?.label &&
          s.observed === row.observed &&
          s.units === s.simulationUnits &&
          Number.isSafeInteger(s.units) &&
          s.units >= 0 &&
          s.wireBytes > 0 &&
          s.wireBytes <= 1232 &&
          s.before.length &&
          s.after.length,
        side + ' · replay failed at ' + s.label + '.',
      )
    }
    return { lock, binary, checks, carry }
  }
  const baseline = await sidesResult('baseline'),
    candidate = await sidesResult('candidate')
  const a = baseline.carry,
    b = candidate.carry
  check(
    a.programId === b.programId && equal(a.start, b.start),
    'Different initial accounts or program IDs.',
  )
  check(a.steps.length === b.steps.length, 'Truncated upgrade sequence.')
  const growth = candidate.lock.identity.bytes - baseline.lock.identity.bytes
  check(growth <= plan.maxExtraBytes, 'Executable grew by ' + growth + ' bytes.')
  const rows: {
    phase: string
    label: string
    before: number
    after: number
    delta: number
    ok: boolean
  }[] = []
  function budget(phase: string, label: string, before: number, after: number) {
    const delta = after - before
    const ok = before <= plan.maxCU && after <= plan.maxCU && delta <= plan.maxExtraCU
    rows.push({ phase, label, before, after, delta, ok })
    check(ok, phase + ' · ' + label + ' exceeds the CU budget.')
  }
  for (const [i, s] of candidate.checks[0].cases.entries()) {
    const prev = baseline.checks[0].cases[i]
    check(
      prev?.observed === s.observed && prev.label === s.label,
      'Changed transaction result at ' + s.label + '.',
    )
    if (prev) budget('Clean', s.label, prev.units, s.units)
  }
  for (const [i, s] of b.steps.entries()) {
    const prev = a.steps[i]
    if (!prev) continue
    check(
      ['label', 'program', 'keys', 'data', 'payer', 'wireBytes', 'observed'].every((k) =>
        equal(prev[k as keyof Step], s[k as keyof Step]),
      ),
      'Different instruction or outcome at ' + s.label + '.',
    )
    check(
      equal(prev.before, s.before) && equal(prev.after, s.after),
      'Account state changed at ' + s.label + '.',
    )
    budget('Upgrade', s.label, prev.units, s.units)
  }
  const artifact = ({ lock, binary }: typeof baseline) => ({ lock, binary })
  const payload = {
    format: 'mki.verified-release/1',
    plan,
    baseline: artifact(baseline),
    candidate: artifact(candidate),
    evidence,
    issues,
  }
  const report = { ...payload, checksum: await digest(JSON.stringify(payload)) }
  return { baseline, candidate, rows, issues, growth, report, pass: !issues.length }
}
export type Decision = Awaited<ReturnType<typeof decide>>
export type Report = Decision['report']
export async function readReport(raw: string): Promise<Report> {
  need(new TextEncoder().encode(raw).length <= 8 * 1024 * 1024, 'Maximum report size is 8 MiB.')
  const r = JSON.parse(raw)
  const { checksum, ...payload } = r
  need(
    payload.format === 'mki.verified-release/1' && checksum === (await digest(JSON.stringify(payload))),
    'Unknown report or checksum mismatch.',
  )
  validate(payload.plan)
  return r
}
export async function replayReport(r: Report, pair: Pair) {
  const d = await decide(r.plan, pair, r.evidence)
  need(equal(d.report, r), 'Rebuilt bytes, inputs or verdict differ from the report.')
  return d
}
