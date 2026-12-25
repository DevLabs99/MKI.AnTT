import type { Program } from './mki-sdk'
import { models, parseClaim } from './models.mjs'
import type { Draft } from './invariants'
import type { Build } from './program'

export type Outcome = {
  version: string
  pass: boolean
  generatedAt: string
  requestHash: string
  scope: string
  action: string
  proof?: { pass: boolean; claim: string; variables: string[]; lean: Check; antt: Check }
  vm?: {
    binaryHash: string
    error?: string
    pass: boolean
    cases: {
      pass: boolean
      label: string
      units: number
      simulationUnits: number
      expect: string
      observed: string
      logs: string[]
      explanation: string
    }[]
    checks: { pass: boolean; label: string; actual: string | number; expected: string | number }[]
    values: Record<string, string>
  }
  trace?: {
    pass: boolean
    missing?: string[]
    comparisons?: { holds: boolean; left: string; op: string; right: string }[]
  }
}
export type Check = {
  mode: string
  pass: boolean
  source: string
  sourceHash: string
  elapsedMs: number
  log: string
}

export const localWorker = 'http://127.0.0.1:41919'
export const protocol = '0.3.0'
export const storeKey = 'mki.verification.1'
export const sourceModes = ['lean', 'antt'] as const
export const limit = 12
export const maxBytes = 24576

export async function sha(text: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}
type Verdicts = { lean: boolean; antt: boolean }
export function verdict(v?: Verdicts | null) {
  if (!v) return 'Unchecked'
  if (v.lean !== v.antt) return 'Disagreement'
  return v.lean ? 'Both passed' : 'Neither passed'
}
export function compareVerdicts(before: Verdicts | null, after: Verdicts) {
  if (!before) return verdict(after)
  const lost = sourceModes.filter((k) => before[k] && !after[k])
  if (lost.length) return 'Regression · ' + lost.map((k) => (k === 'lean' ? 'Lean 4' : 'AnTT')).join(' + ')
  if (sourceModes.some((k) => !before[k] && after[k])) return 'Improved · ' + verdict(after)
  return 'Unchanged · ' + verdict(after)
}
export const decisions = (proof: NonNullable<Outcome['proof']>) => ({
  lean: proof.lean.pass,
  antt: proof.antt.pass,
})

function requireField(condition: unknown, reason = 'Invalid verification passport.'): asserts condition {
  if (!condition) throw Error(reason)
}
function hash(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
function date(value: unknown) {
  return typeof value === 'string' && value.length < 50 && Number.isFinite(Date.parse(value))
}
function exact(x: unknown, keys: string): x is Record<string, unknown> {
  return (
    typeof x === 'object' &&
    !!x &&
    !Array.isArray(x) &&
    Object.keys(x).sort().join(' ') === keys.split(' ').sort().join(' ')
  )
}

// Reject results for a different request, build, or proof script. A worker error is
// never counted as a proof failure. Native rejection is not proof of the negation.
export async function verifyResponse(
  result: Outcome,
  body: string,
  draft: Draft,
  action: string,
  build?: Pick<Build, 'hash'>,
) {
  requireField(
    result &&
      result.version === protocol &&
      result.action === action &&
      result.requestHash === (await sha(body)) &&
      typeof result.pass === 'boolean' &&
      (!build || result.vm?.binaryHash === build.hash),
    'The response is for a different request or build.',
  )
  if (build) {
    const vm = result.vm
    requireField(
      vm &&
        Array.isArray(vm.cases) &&
        Array.isArray(vm.checks) &&
        typeof vm.pass === 'boolean' &&
        vm.cases.every(
          (c) => c && Array.isArray(c.logs) && typeof c.pass === 'boolean' && Number.isFinite(c.units),
        ),
      'Invalid VM receipt.',
    )
  }
  if (action === 'simulate') {
    requireField(
      !!build && !result.proof && result.pass === result.vm?.pass,
      'Inconsistent simulation result.',
    )
    return
  }
  const preview = parseClaim(draft.claim, draft.methods),
    proof = result.proof
  requireField(proof && date(result.generatedAt), 'Missing proof receipt.')
  for (const mode of sourceModes) {
    const check = proof[mode]
    requireField(
      check &&
        check.mode === mode &&
        check.source === preview[mode] &&
        check.sourceHash === (await sha(preview[mode])) &&
        typeof check.pass === 'boolean' &&
        typeof check.log === 'string' &&
        Number.isFinite(check.elapsedMs) &&
        check.elapsedMs >= 0,
      'Returned ' + mode + ' source or receipt differs from the preview.',
    )
  }
  requireField(proof.pass === (proof.lean.pass && proof.antt.pass), 'Inconsistent checker verdicts.')
  if (action === 'proof')
    requireField(result.pass === proof.pass && !result.vm && !result.trace, 'Inconsistent proof response.')
  if (action === 'check')
    requireField(
      typeof result.vm?.pass === 'boolean' &&
        result.pass === (proof.pass && result.vm.pass && result.trace?.pass === true),
      'Inconsistent combined result.',
    )
}
export async function submitJob(
  url: string,
  code: string,
  body: string,
  draft: Draft,
  action: string,
  signal: AbortSignal,
  build?: Pick<Build, 'hash'>,
) {
  if (url !== localWorker && url !== 'https://mki-lab-staging.up.railway.app')
    throw Error('Unknown proof worker.')
  const response = await fetch(url + '/v1/check', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: {
      'Content-Type': 'application/json',
      ...(url !== localWorker && code.trim() ? { Authorization: 'Bearer ' + code.trim() } : {}),
    },
    body,
    signal,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result || result.error)
    throw Error(
      typeof result?.error === 'string'
        ? result.error.slice(0, 280)
        : 'Worker unavailable · HTTP ' + response.status,
    )
  await verifyResponse(result, body, draft, action, build)
  signal.throwIfAborted()
  return result as Outcome
}
export function replay(draft: Draft, url: string, code: string, signal: AbortSignal) {
  const body = JSON.stringify({
    action: 'proof',
    profile: draft.profile,
    claim: draft.claim,
    methods: draft.methods,
  })
  return submitJob(url, code, body, draft, 'proof', AbortSignal.any([signal, AbortSignal.timeout(90000)]))
}

export type Identity = { binary: string; inputs: string | null; compiler: string | null; version: string }
export function identify(built?: Build): Identity | null {
  return built
    ? {
        binary: built.hash,
        inputs: built.manifest?.inputHash ?? null,
        compiler: built.manifest?.compilerHash ?? null,
        version: built.version,
      }
    : null
}
export type Passport = {
  format: 'mki.passport/1'
  created: string
  draft: Draft
  sources: { lean: string; antt: string }
  build: Identity | null
  receipt:
    | null
    | (Verdicts & {
        request: string
        checked: string
        worker: 'local' | 'staging'
        vm: boolean | null
        trace: boolean | null
      })
}
export type Envelope = { passport: Passport; digest: string }

export async function seal(
  draft: Draft,
  build: Identity | null,
  record: Outcome | undefined,
  local: boolean,
): Promise<Envelope> {
  const p = parseClaim(draft.claim, draft.methods)
  const passport: Passport = {
    format: 'mki.passport/1',
    created: new Date().toISOString(),
    draft: {
      profile: draft.profile,
      claim: draft.claim,
      methods: { lean: draft.methods.lean, antt: draft.methods.antt },
    },
    sources: { lean: await sha(p.lean), antt: await sha(p.antt) },
    build,
    receipt: record?.proof
      ? {
          ...decisions(record.proof),
          request: record.requestHash,
          checked: record.generatedAt,
          worker: local ? 'local' : 'staging',
          vm: record.vm?.pass ?? null,
          trace: record.trace?.pass ?? null,
        }
      : null,
  }
  if (record?.proof) {
    requireField(
      sourceModes.every((k) => passport.sources[k] === record.proof![k].sourceHash) &&
        (record.vm?.binaryHash ?? null) === (build?.binary ?? null),
      'Run the updated inputs before export.',
    )
  }
  return { passport, digest: await sha(JSON.stringify(passport)) }
}

// This checksum detects corruption, not authorship. Never promote an import to a live result.
export async function unseal(input: string): Promise<Envelope> {
  requireField(input.length <= maxBytes, 'Passport is too large.')
  const box = JSON.parse(input)
  requireField(exact(box, 'passport digest') && hash(box.digest))
  const p = box.passport as Passport
  requireField(
    exact(p, 'format created draft sources build receipt') &&
      p.format === 'mki.passport/1' &&
      date(p.created),
  )
  requireField(box.digest === (await sha(JSON.stringify(p))), 'Passport checksum mismatch.')
  const d = p.draft
  requireField(
    exact(d, 'profile claim methods') &&
      typeof d.profile === 'string' &&
      Object.hasOwn(models, d.profile) &&
      typeof d.claim === 'string' &&
      exact(d.methods, 'lean antt') &&
      sourceModes.every((k) => typeof d.methods[k] === 'string' && d.methods[k].length <= 80),
  )
  const parsed = parseClaim(d.claim, d.methods)
  requireField(
    exact(p.sources, 'lean antt') &&
      p.sources.lean === (await sha(parsed.lean)) &&
      p.sources.antt === (await sha(parsed.antt)),
    'Source hashes do not match the statement.',
  )
  const b = p.build,
    r = p.receipt
  requireField(
    b === null ||
      (exact(b, 'binary inputs compiler version') &&
        hash(b.binary) &&
        (b.inputs === null || hash(b.inputs)) &&
        (b.compiler === null || hash(b.compiler)) &&
        typeof b.version === 'string' &&
        /^\d+\.\d+\.\d+$/.test(b.version)),
  )
  requireField(
    r === null ||
      (exact(r, 'lean antt request checked worker vm trace') &&
        typeof r.lean === 'boolean' &&
        typeof r.antt === 'boolean' &&
        hash(r.request) &&
        date(r.checked) &&
        (r.worker === 'local' || r.worker === 'staging') &&
        (b
          ? typeof r.vm === 'boolean' && (r.trace === null || typeof r.trace === 'boolean')
          : r.vm === null && r.trace === null)),
  )
  return box as Envelope
}
export async function readShelf(storage: Pick<Storage, 'getItem'>): Promise<Envelope[]> {
  const raw = storage.getItem(storeKey)
  if (!raw) return []
  requireField(raw.length <= limit * maxBytes, 'Saved proof history exceeds the size limit.')
  const list = JSON.parse(raw)
  requireField(Array.isArray(list) && list.length <= limit, 'Invalid proof history.')
  return Promise.all(list.map((row) => unseal(JSON.stringify(row))))
}
export function storeShelf(storage: Pick<Storage, 'setItem'>, items: Envelope[]) {
  if (items.length > limit) throw Error('Remove one of the 12 saved versions first.')
  storage.setItem(storeKey, JSON.stringify(items))
}

export function changes(a: Program, b: Program) {
  if (
    a.cluster !== b.cluster ||
    a.address !== b.address ||
    a.programData !== b.programData ||
    b.slot < a.slot
  )
    throw Error('Unrelated or older program observation.')
  return [
    a.accountHash !== b.accountHash ? 'Account bytes' : '',
    a.deployedSlot !== b.deployedSlot ? 'Deployment slot' : '',
    a.authority !== b.authority ? 'Upgrade authority' : '',
    a.capacity !== b.capacity ? 'Capacity' : '',
  ].filter(Boolean)
}
