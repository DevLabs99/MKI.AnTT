import type { Build, Files } from './program'
import { compilerPath, digest, inputDigest, type BuildInput } from './engine.ts'
import { parseClaim, models, testWitness } from './models.mjs'
import { verifyResponse, type Outcome } from './verification.ts'

// The worker uses protocol 0.3.0. Check the ordered test plan locally, including
// the expected results. A truncated suite may explain a failure but never a pass.
const plans = {
  vault: {
    txs: [
      ['Open time lock', 'success'],
      ['Deposit two SOL', 'success'],
      ['One second early', 'StillLocked'],
      ['Wrong vault owner', 'WrongSeeds'],
      ['At exact unlock time', 'success'],
      ['Preserve rent', 'WouldEmptyVault'],
    ],
    checks: [
      ['Stored unlock time', '3600'],
      ['Exact payout from vault', '1000473800'],
      ['Rent reserve intact', '1000473800'],
    ],
  },
  escrow: {
    txs: [
      ['Lock 500 A for 300 B', 'success'],
      ['Reject redirected payment', 'WrongAuthority'],
      ['Settle both legs', 'success'],
      ['Reject second settlement', 'WrongOwner'],
    ],
    checks: [
      ['Locked amount', '500'],
      ['Maker protected on rejection', '500'],
      ['Maker receives B', '300'],
      ['Taker receives A', '500'],
      ['Taker debited B', '700'],
      ['Escrow and token vault closed', true],
      ['No second payout', '300'],
    ],
  },
  counter: {
    txs: [
      ['Create counter', 'success'],
      ['Increment by 5', 'success'],
      ['Increment by 7', 'success'],
      ['Increment by 1', 'NotTheAuthority'],
      ['Increment by 18446744073709551615', 'reject'],
    ],
    checks: [
      ['Initialized at zero', '0'],
      ['Exact sum', '12'],
      ['Rejected additions preserve state', '12'],
    ],
  },
  amm: {
    txs: [
      ['Create pool', 'success'],
      ['Seed reserves', 'success'],
      ['One unit above quote', 'Slippage'],
      ['At minimum output', 'success'],
    ],
    checks: [
      ['Rejected swap leaves reserves intact', '20000000000'],
      ['Exact fee and integer quote', '1974'],
      ['Input reaches reserve', '101000'],
      ['Reserve product does not fall', true],
    ],
  },
  multisig: {
    txs: [
      ['Create two-of-three', 'success'],
      ['Fund signing vault', 'success'],
      ['Propose transfer', 'success'],
      ['Below quorum', 'NotEnoughApprovals'],
      ['Second owner approves', 'success'],
      ['Execute at threshold', 'success'],
      ['Reject repeated execution', 'AlreadyExecuted'],
    ],
    checks: [['Recipient paid exactly once', '1000000000']],
  },
} as const
export type Suite = keyof typeof plans
export const suites = Object.keys(plans) as Suite[]
export const lockLimit = 2 * 1024 * 1024
export const binaryLimit = 8 * 1024 * 1024
export function suiteFor(name: string) {
  return suites.find((k) => name.split('/').at(-1) === 'rattler_' + k + '.rt')
}
export function exampleInput(files: Files, name: string, broken = false): BuildInput {
  if (!Object.hasOwn(files.examples, name)) throw Error('Unknown bundled program.')
  let source = files.examples[name]
  if (broken) {
    const line = 'a.counter.count += amount;'
    if (name !== 'rattler_counter.rt' || source.split(line).length !== 2)
      throw Error('Counter example changed.')
    source = source.replace(line, 'a.counter.count += 1;')
  }
  return { name, source, version: '0.4.0', lib: files.lib }
}

type Identity = NonNullable<Build['manifest']> & { version: string; binaryHash: string; bytes: number }
export type BuildLock = { format: 'mki.build-lock/1'; identity: Identity; checksum: string }
export type Differences = { field: string; before: string; after: string }[]
const hex = (x: unknown) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message)
}
const fields = (value: unknown, keys: string[]) =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...keys].sort())
const safePath = (k: string) =>
  k.length <= 370 &&
  k.endsWith('.rt') &&
  !/[\\:\x00-\x1f]/.test(k) &&
  k
    .split('/')
    .every(
      (t) => !['', '.', '..', '__proto__', 'prototype', 'constructor', '.git'].includes(t.toLowerCase()),
    )

async function seal(i: Identity): Promise<BuildLock> {
  const { root, version, compilerHash, inputHash, binaryHash, bytes } = i
  compilerPath(version)
  requireThat(
    typeof root === 'string' &&
      root.startsWith('examples/') &&
      safePath(root) &&
      hex(compilerHash) &&
      hex(inputHash) &&
      hex(binaryHash) &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 &&
      bytes <= binaryLimit,
    'Invalid build identity.',
  )
  requireThat(
    i.files && typeof i.files === 'object' && !Array.isArray(i.files) && Object.hasOwn(i.files, root),
    'Missing build inputs.',
  )
  const keys = Object.keys(i.files).sort()
  requireThat(
    keys.length <= 1300 && keys.every((k) => safePath(k) && hex(i.files[k])),
    'Invalid file list.',
  )
  const files = Object.fromEntries(keys.map((k) => [k, i.files[k]]))
  requireThat(
    (await inputDigest(root, version, compilerHash, files)) === inputHash,
    'Input manifest does not match its digest.',
  )
  const identity = { root, version, compilerHash, files, inputHash, binaryHash, bytes }
  return { format: 'mki.build-lock/1', identity, checksum: await digest(JSON.stringify(identity)) }
}
export async function lockBuild(build: Build) {
  requireThat(
    build.manifest && build.manifest.root === 'examples/' + build.name,
    'Missing or unrelated build manifest.',
  )
  requireThat(build.hash === (await digest(build.so)), 'Executable hash does not match the build.')
  return seal({ ...build.manifest, version: build.version, binaryHash: build.hash, bytes: build.so.length })
}
export async function readLock(raw: string): Promise<BuildLock> {
  requireThat(
    raw.length > 0 && new TextEncoder().encode(raw).length <= lockLimit,
    'Use a build lock under 2 MiB.',
  )
  const x = JSON.parse(raw)
  requireThat(
    fields(x, ['format', 'identity', 'checksum']) &&
      x.format === 'mki.build-lock/1' &&
      fields(x.identity, ['root', 'version', 'compilerHash', 'files', 'inputHash', 'binaryHash', 'bytes']),
    'Choose an MKI build lock exported from Release checks.',
  )
  const result = await seal(x.identity)
  requireThat(result.checksum === x.checksum, 'Build lock checksum mismatch.')
  return result
}
export function compareLocks(before: BuildLock, after: BuildLock): Differences {
  const a = before.identity,
    b = after.identity,
    rows: Differences = []
  function add(field: string, m?: string, n?: string) {
    if (m !== n) rows.push({ field, before: m ?? 'Absent', after: n ?? 'Absent' })
  }
  add('Entry point', a.root, b.root)
  add('Compiler version', a.version, b.version)
  add('Compiler bytes', a.compilerHash, b.compilerHash)
  for (const file of [...new Set([...Object.keys(a.files), ...Object.keys(b.files)])].sort())
    add(file, a.files[file], b.files[file])
  add('Executable', a.binaryHash, b.binaryHash)
  add('Byte count', String(a.bytes), String(b.bytes))
  return rows
}
export function firstDifference(a: Uint8Array, b: Uint8Array) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return i
  return a.length === b.length ? null : Math.min(a.length, b.length)
}
export async function reproduce(first: Build, second: Build) {
  const [a, b] = await Promise.all([lockBuild(first), lockBuild(second)])
  const offset = firstDifference(first.so, second.so)
  requireThat(offset === null, 'Independent builds differ at byte ' + offset + '.')
  requireThat(a.checksum === b.checksum, 'The compiler or source inputs changed between builds.')
  return a
}
export type EvidenceBuild = Pick<Build, 'name' | 'version' | 'so' | 'hash' | 'manifest'>
export function requestFor(build: EvidenceBuild, profile: Suite, claim: string = models[profile]?.source) {
  requireThat(
    Object.hasOwn(plans, profile) && build.manifest,
    'Select a named test suite and compile first.',
  )
  requireThat(build.so.length <= 524288, 'The transaction lab accepts programs up to 512 KiB.')
  let data = ''
  for (let i = 0; i < build.so.length; i += 4096)
    data += String.fromCharCode(...build.so.subarray(i, i + 4096))
  const draft = { profile, claim, methods: { lean: '', antt: '' } }
  const body = JSON.stringify({
    action: 'check',
    profile,
    binary: btoa(data),
    binaryHash: build.hash,
    manifestHash: build.manifest.inputHash,
    claim: draft.claim,
    methods: draft.methods,
  })
  return { draft, body }
}

export type ReleaseReceipt = Outcome & {
  vm: NonNullable<Outcome['vm']> & { profile: Suite; engine: string }
  proof: NonNullable<Outcome['proof']>
  trace: NonNullable<Outcome['trace']>
}
export type Reference = { lock: BuildLock; receipt?: ReleaseReceipt }
export type Catalog = Record<string, Reference>
export function refKey(build: Build, broken = false) {
  return broken ? 'counter-plus-one' : build.name
}
export async function review(build: EvidenceBuild, profile: Suite, result: Outcome, claim?: string) {
  const { draft, body } = requestFor(build, profile, claim)
  await verifyResponse(result, body, draft, 'check', build)
  const { vm, proof, trace } = result as ReleaseReceipt
  const parsed = parseClaim(draft.claim, draft.methods)
  requireThat(
    vm.profile === profile &&
      vm.engine === 'LiteSVM 1.6.4' &&
      proof.claim === draft.claim &&
      JSON.stringify(proof.variables) === JSON.stringify(parsed.variables),
    'The suite, engine or statement changed.',
  )
  const { txs, checks: assertions } = plans[profile]
  const cases = txs.length,
    checks = assertions.length
  for (const [engine, version] of [
    ['lean', '4.36.0'],
    ['antt', '3237c14'],
  ] as const) {
    const record = proof[engine] as { version?: string; pass: boolean; exitCode?: number }
    requireThat(
      record.version === version && (!record.pass || record.exitCode === 0),
      'Unexpected checker version or exit status.',
    )
  }
  requireThat(
    vm.cases.length <= cases &&
      vm.checks.length <= checks &&
      vm.values &&
      typeof vm.values === 'object' &&
      !Array.isArray(vm.values),
    'Invalid VM evidence.',
  )
  for (const [i, c] of vm.cases.entries()) {
    const match = c.expect === 'reject' ? c.observed !== 'success' : c.expect === c.observed
    requireThat(
      txs[i][0] === c.label &&
        txs[i][1] === c.expect &&
        !!c.label &&
        typeof c.expect === 'string' &&
        !!c.expect &&
        typeof c.observed === 'string' &&
        !!c.observed &&
        Number.isSafeInteger(c.units) &&
        c.units >= 0 &&
        (!c.pass ||
          (match &&
            c.simulationUnits === c.units &&
            (c as { simulationAgrees?: boolean }).simulationAgrees === true)),
      'Inconsistent transaction result.',
    )
  }
  for (const [i, c] of vm.checks.entries()) {
    requireThat(
      c &&
        assertions[i][0] === c.label &&
        assertions[i][1] === c.expected &&
        !!c.label &&
        ['number', 'boolean', 'string'].includes(typeof c.actual) &&
        ['number', 'boolean', 'string'].includes(typeof c.expected) &&
        c.pass === (c.actual === c.expected),
      'Inconsistent state assertion.',
    )
  }
  const vmOK =
    !vm.error &&
    vm.cases.length === cases &&
    vm.checks.length === checks &&
    vm.cases.every((row) => row.pass) &&
    vm.checks.every((row) => row.pass)
  requireThat(vm.pass === vmOK, 'Incomplete or inconsistent LiteSVM suite.')
  const values: Record<string, string> = {}
  for (const key of parsed.variables as string[]) {
    if (!Object.hasOwn(vm.values, key)) continue
    const v = vm.values[key]
    requireThat(typeof v === 'string' && /^(0|[1-9]\d{0,39})$/.test(v), 'Invalid value for ' + key + '.')
    values[key] = v
  }
  const witness = testWitness(parsed, values)
  requireThat(
    trace &&
      trace.pass === witness.pass &&
      JSON.stringify(trace.missing) === JSON.stringify(witness.missing) &&
      Array.isArray(trace.comparisons) === Array.isArray(witness.comparisons),
    'Witness disagrees with local evaluation.',
  )
  const comparisons = witness.comparisons ?? []
  requireThat((trace.comparisons?.length ?? 0) === comparisons.length, 'Incomplete witness.')
  const equations = parsed.clauses.map((c, i) => {
    const row = trace.comparisons?.[i]
    const own = comparisons[i]
    if (own)
      requireThat(
        row &&
          row.left === own.left &&
          row.op === own.op &&
          row.right === own.right &&
          row.holds === own.holds,
        'Witness disagrees with local evaluation.',
      )
    return {
      text: c.left.join(' + ') + ' ' + c.cmp + ' ' + c.right.join(' + '),
      kind: i === parsed.clauses.length - 1 ? 'Conclusion' : 'Premise ' + (i + 1),
      left: row?.left,
      right: row?.right,
      op: c.cmp,
      holds: row?.holds ?? null,
    }
  })
  const passed = proof.lean.pass && proof.antt.pass && vmOK && witness.pass === true
  requireThat(result.pass === passed, 'Contradictory overall status.')
  return {
    profile,
    passed,
    checked: result.generatedAt,
    request: result.requestHash,
    lean: proof.lean.pass,
    antt: proof.antt.pass,
    claim: draft.claim,
    vm: vmOK,
    trace: witness.pass === true,
    values,
    missing: (witness.missing ?? []) as string[],
    equations,
    cases: vm.cases.map(({ label, pass, units, observed, expect }) => ({
      label,
      pass,
      units,
      observed,
      expect,
    })),
    checks: vm.checks.map(({ label, actual, expected, pass }) => ({ label, actual, expected, pass })),
    error: vm.error ? 'The transaction suite stopped early.' : undefined,
  }
}
export type Review = Awaited<ReturnType<typeof review>>
export async function compareReference(
  build: Build,
  lock: BuildLock,
  profile: Suite | undefined,
  saved: Reference,
) {
  requireThat(lock.checksum === (await lockBuild(build)).checksum, 'The build does not match its lock.')
  const reference = await readLock(JSON.stringify(saved.lock))
  const changes = compareLocks(reference, lock)
  // Only show historical observations for the same compiler, inputs, output and suite.
  const recorded =
    !changes.length && saved.receipt && profile && saved.receipt.vm.profile === profile
      ? await review(build, profile, saved.receipt)
      : undefined
  return { changes, recorded }
}
