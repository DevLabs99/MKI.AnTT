import { models, parseClaim, testWitness } from './models.mjs'

export type Profile = keyof typeof models
export type Draft = { profile: Profile; claim: string; methods: { lean: string; antt: string } }
export type Parsed = ReturnType<typeof parseClaim>
type Row = { left: string[]; cmp: string; right: string[] }
export const preset = (profile: Profile): Draft => ({
  profile,
  claim: models[profile].source,
  methods: { lean: '', antt: '' },
})
const sum = (xs: string[]) => xs.join(' + ')
const render = (r: Row) => sum(r.left) + ' ' + r.cmp + ' ' + sum(r.right)
const normalize = (xs: string[]) => [...xs].sort().join('+')
const includes = (xs: string[], ys: string[]) => normalize(xs) === normalize(ys)
const phrase = (r: Row) => normalize(r.left) + r.cmp + normalize(r.right)

// Operate on the parsed grammar only. Suggestions have no proof status.
export function suggest(parsed: Parsed) {
  const rows: Row[] = parsed.clauses
  const premises = rows.slice(0, -1)
  const taken = new Set(rows.map(phrase))
  const output: { claim: string; reason: string; goal: string }[] = []
  function add(left: string[], cmp: string, right: string[], reason: string) {
    const row = { left, cmp, right }
    if (!left.length || !right.length || includes(left, right) || taken.has(phrase(row))) return
    if (cmp === '=' && taken.has(phrase({ left: right, cmp, right: left }))) return
    const claim = [...premises.map(render), '=> ' + render(row)].join('\n')
    try {
      parseClaim(claim)
    } catch {
      return
    }
    output.push({ claim, reason, goal: render(row) })
    taken.add(phrase(row))
  }
  const edges = premises.flatMap((r, i) => {
    const forward = { ...r, i }
    return r.cmp === '=' ? [forward, { left: r.right, cmp: r.cmp, right: r.left, i }] : [forward]
  })
  for (const a of edges) {
    for (const b of edges) {
      if (a.i === b.i) continue
      const cmp = a.cmp === '=' && b.cmp === '=' ? '=' : '<='
      const reason = 'Combine h' + a.i + ' and h' + b.i
      if (includes(a.right, b.left)) add(a.left, cmp, b.right, reason + ' by transitivity.')
      if (b.left.length === 1 && a.right.includes(b.left[0])) {
        const next = [...a.right]
        next.splice(next.indexOf(b.left[0]), 1, ...b.right)
        add(a.left, cmp, next, reason + ' by substitution.')
      }
    }
    const right = [...a.right]
    const left = a.left.filter((x) => {
      const j = right.indexOf(x)
      if (j < 0) return true
      right.splice(j, 1)
      return false
    })
    if (left.length !== a.left.length)
      add(
        left.length ? left : ['0'],
        a.cmp,
        right.length ? right : ['0'],
        'Cancel equal terms on both sides of h' + a.i + '.',
      )
    if (a.left.length > 1) {
      for (const name of a.left)
        if (!/^\d/.test(name)) add([name], '<=', a.right, 'All terms in h' + a.i + ' are nonnegative.')
    }
  }
  if (!output.length) {
    for (const name of parsed.variables as string[]) {
      add(['0'], '<=', [name], 'A natural number cannot be negative.')
      if (output.length >= 3) break
    }
  }
  return output.slice(0, 6)
}

export type Sample = Record<string, string>
export type Sampling = {
  tried: number
  matched: number
  counterexample?: Sample
  witness?: Sample
  exhaustive: boolean
}
export function classify(parsed: Parsed, sample: Sample) {
  for (const name of parsed.variables) {
    if (!Object.hasOwn(sample, name) || !/^(0|[1-9][0-9]{0,39})$/.test(sample[name]))
      throw Error('Use whole numbers of up to 40 digits.')
  }
  const result = testWitness(parsed, sample)
  if (result.missing) throw Error('Missing sample values.')
  if (!result.comparisons.slice(0, -1).every((c: { holds: boolean }) => c.holds)) return 'Outside premises'
  return result.pass ? 'Holds on sample' : 'Counterexample'
}

// Exhaust small products, then use a bounded, deterministic sample over all variables.
// An empty set of admissible examples is different from a passing sample.
export function explore(parsed: Parsed, limit = 4096): Sampling {
  const variables = parsed.variables as string[]
  const constants = parsed.clauses
    .flatMap((r: Row) => [...r.left, ...r.right])
    .filter((s: string) => /^\d/.test(s))
  const values = [
    ...new Set([
      '0',
      '1',
      '2',
      '3',
      '18446744073709551615',
      ...constants.flatMap((v: string) => [
        v,
        String(BigInt(v) + 1n),
        String(BigInt(v) > 0n ? BigInt(v) - 1n : 0n),
      ]),
    ]),
  ]
  const total = values.length ** variables.length
  const count = Math.min(total, limit)
  const stats: Sampling = { tried: 0, matched: 0, exhaustive: false }
  let seed = 29
  for (let i = 0; i < count; i++) {
    const sample: Sample = {}
    let n = i
    for (const v of variables) {
      if (total <= limit || i < limit / 2) {
        sample[v] = values[n % values.length]
        n = Math.floor(n / values.length)
      } else {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
        sample[v] = values[seed % values.length]
      }
    }
    stats.tried++
    const result = classify(parsed, sample)
    if (result === 'Outside premises') continue
    stats.matched++
    if (result === 'Counterexample') return { ...stats, counterexample: sample }
    stats.witness ??= sample
  }
  return { ...stats, exhaustive: total <= limit }
}

export type Change = { field: string; before: string; after: string }
export function proofDiff(before: Draft, after: Draft) {
  const a = parseClaim(before.claim, before.methods),
    b = parseClaim(after.claim, after.methods)
  const result: Change[] = []
  function line(field: string, x: string, y: string) {
    if (x !== y) result.push({ field, before: x, after: y })
  }
  line('Suite', before.profile, after.profile)
  const pa = a.clauses.slice(0, -1),
    pb = b.clauses.slice(0, -1)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    line('Premise h' + i, pa[i] ? render(pa[i]) : '', pb[i] ? render(pb[i]) : '')
  }
  line('Conclusion', render(a.clauses.at(-1)!), render(b.clauses.at(-1)!))
  line('Lean 4 tactic', a.methods.lean, b.methods.lean)
  line('AnTT term', a.methods.antt, b.methods.antt)
  if (!result.length && before.claim !== after.claim) line('Statement spelling', before.claim, after.claim)
  if (
    !result.length &&
    (before.methods.lean !== after.methods.lean || before.methods.antt !== after.methods.antt)
  ) {
    line('Script input', JSON.stringify(before.methods), JSON.stringify(after.methods))
  }
  return result
}
