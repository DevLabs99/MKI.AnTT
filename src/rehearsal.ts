// Comparison logic shared by the IDE and the CI command. Keep raw binaries and
// unchecked lab responses out of the serializable comparison.
import type { Build, Files } from './program'
import type { BuildInput } from './engine'
import { digest } from './engine.ts'
import {
  compareLocks,
  exampleInput,
  readLock,
  reproduce,
  review,
  suites,
  type BuildLock,
  type Catalog,
  type Suite,
  type Review,
  type EvidenceBuild,
} from './replay.ts'
import type { Outcome } from './verification'

export type Artifact = {
  origin: 'bundle' | 'compiler' | 'files'
  lock: BuildLock
  so: Uint8Array
}
export type Side = 'baseline' | 'candidate'
export type EvidenceSource =
  | { mode: 'recorded'; catalog: Catalog }
  | { mode: 'local' | 'staging'; run: (build: EvidenceBuild, suite: Suite, side: Side) => Promise<Outcome> }
export type Limits = { extraCU?: number; extraBytes?: number }

export function limit(text?: string) {
  if (text === undefined || text === '') return undefined
  if (!/^\d{1,9}$/.test(text))
    throw Error('Use a whole number from 0 to 999999999 or leave the limit empty.')
  return Number(text)
}

export async function bundled(
  files: Files,
  profile: Suite,
  broken: boolean,
  compile: (input: BuildInput) => Promise<Build>,
): Promise<Artifact> {
  const input = exampleInput(files, 'rattler_' + profile + '.rt', broken)
  const a = await compile(input)
  return { origin: 'bundle', lock: await reproduce(a, await compile(input)), so: a.so }
}

// A lock proves no provenance. Recompute its manifest and checksum and bind it
// to the exact file before contacting either worker, even for manual imports.
async function prepare(input: Artifact, side: Side) {
  const lock = await readLock(JSON.stringify(input.lock))
  const { bytes, binaryHash, root, compilerHash, files, inputHash, version } = lock.identity
  const so = new Uint8Array(input.so)
  if (so.length !== bytes || (await digest(so)) !== binaryHash)
    throw Error('The ' + side + ' executable does not match its build lock.')
  const build: EvidenceBuild = {
    name: root.slice('examples/'.length),
    so,
    version,
    hash: binaryHash,
    manifest: { root, compilerHash, files, inputHash },
  }
  return { lock, build, origin: input.origin }
}

export function byteChanges(a: Uint8Array, b: Uint8Array) {
  let count = 0
  const offsets: number[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    if (offsets.length < 16) offsets.push(i)
    count++
  }
  return { count, first: offsets[0] ?? null, offsets, sizeDelta: b.length - a.length }
}

type Sample = { origin: Artifact['origin']; lock: BuildLock; evidence: Review | null }

async function observe(
  { lock, build, origin }: Awaited<ReturnType<typeof prepare>>,
  profile: Suite,
  source: EvidenceSource,
  side: Side,
): Promise<Sample> {
  let receipt: Outcome
  if (source.mode === 'recorded') {
    const match = Object.values(source.catalog).find(
      (r) => r.lock.checksum === lock.checksum && r.receipt?.vm.profile === profile,
    )
    if (!match?.receipt) return { origin, lock, evidence: null }
    await readLock(JSON.stringify(match.lock))
    receipt = match.receipt
  } else {
    receipt = await source.run(build, profile, side)
  }
  return { origin, lock, evidence: await review(build, profile, receipt) }
}

type Reading = { value: string; pass: boolean | null; units?: number }
function differences(before: Review | null, after: Review | null) {
  function readings(v: Review | null) {
    const map = new Map<string, Reading>()
    if (v) {
      for (const [label, pass] of [
        ['LiteSVM', v.vm],
        ['Lean 4', v.lean],
        ['AnTT', v.antt],
        ['Witness', v.trace],
      ] as const)
        map.set('Checks/' + label, { value: pass ? 'Pass' : 'Fail', pass })
      for (const t of v.cases)
        map.set('Transactions/' + t.label, { value: t.observed, pass: t.pass, units: t.units })
      for (const t of v.checks)
        map.set('Account state/' + t.label, { value: String(t.actual), pass: t.pass })
      for (const [label, value] of Object.entries(v.values))
        map.set('Observed values/' + label, { value, pass: null })
      for (const t of v.equations)
        map.set('Model/' + t.kind + ' · ' + t.text, {
          value: t.holds === null ? 'Unknown' : t.left + ' ' + t.op + ' ' + t.right,
          pass: t.holds,
        })
    }
    return map
  }
  const a = readings(before),
    b = readings(after)
  return [...new Set([...a.keys(), ...b.keys()])].map((key) => {
    const left = a.get(key) ?? null,
      right = b.get(key) ?? null
    const cuDelta =
      left?.units !== undefined && right?.units !== undefined ? right.units - left.units : null
    const [group, label] = key.split('/')
    const change =
      !left || !right
        ? 'missing'
        : left.pass === true && right.pass === false
          ? 'regression'
          : left.pass === false && right.pass === true
            ? 'recovery'
            : left.value !== right.value || left.pass !== right.pass
              ? 'changed'
              : cuDelta
                ? 'compute'
                : 'same'
    return { group, label, baseline: left, candidate: right, cuDelta, change }
  })
}

export async function rehearse(
  baseline: Artifact,
  candidate: Artifact,
  suite: Suite,
  source: EvidenceSource,
  signal?: AbortSignal,
) {
  if (!suites.includes(suite)) throw Error('Choose a supported rehearsal suite.')
  signal?.throwIfAborted()
  const a = await prepare(baseline, 'baseline'),
    b = await prepare(candidate, 'candidate')
  if (source.mode !== 'recorded' && Math.max(a.build.so.length, b.build.so.length) > 524288)
    throw Error('The transaction lab accepts programs up to 512 KiB.')
  const binary = byteChanges(a.build.so, b.build.so)
  const changes = compareLocks(a.lock, b.lock)
  signal?.throwIfAborted()
  const left = await observe(a, suite, source, 'baseline')
  signal?.throwIfAborted()
  const right = await observe(b, suite, source, 'candidate')
  signal?.throwIfAborted()
  return {
    suite,
    mode: source.mode,
    comparedAt: new Date().toISOString(),
    baseline: left,
    candidate: right,
    binary,
    changes,
    rows: differences(left.evidence, right.evidence),
  }
}
export type Comparison = Awaited<ReturnType<typeof rehearse>>

export function assess(pair: Comparison, limits: Limits = {}) {
  const { extraBytes, extraCU } = limits
  for (const n of [extraBytes, extraCU]) {
    if (n !== undefined && (!Number.isSafeInteger(n) || n < 0 || n > 999999999))
      throw Error('Invalid rehearsal limit.')
  }
  const issues: string[] = []
  const unknown = !pair.baseline.evidence || !pair.candidate.evidence
  for (const side of ['baseline', 'candidate'] as const) {
    const evidence = pair[side].evidence
    const name = side === 'baseline' ? 'Baseline' : 'Candidate'
    if (!evidence) issues.push(name + ' has no matching recorded suite. Run both versions in a live lab.')
    else if (!evidence.passed) {
      const failures = pair.rows
        .filter((r) => r.group === 'Checks' && r[side]?.pass === false)
        .map((r) => r.label)
      issues.push(name + ' failed ' + failures.join(' and ') + '.')
    }
  }
  if (extraBytes !== undefined && pair.binary.sizeDelta > extraBytes)
    issues.push(
      'Executable grew by ' + pair.binary.sizeDelta + ' bytes, over the ' + extraBytes + ' byte limit.',
    )
  if (extraCU !== undefined)
    for (const r of pair.rows) {
      if (r.cuDelta !== null && r.cuDelta > extraCU)
        issues.push(r.label + ' used ' + r.cuDelta + ' extra CU, over the ' + extraCU + ' CU limit.')
    }
  const status = unknown
    ? 'incomplete'
    : issues.length
      ? 'blocked'
      : pair.mode === 'recorded'
        ? 'sample_pass'
        : 'live_pass'
  return {
    ...pair,
    format: 'mki.upgrade-rehearsal/1',
    status,
    limits: { extraCU, extraBytes },
    issues,
  } as const
}
export type RehearsalReport = ReturnType<typeof assess>
