// A small common language for natural-number statements. Parsing regenerates all native declarations.
// No submitted source, tactics, environment variables or file names reach a shell.
export const models = {
  counter: {
    title: 'Counter · monotonic addition',
    source: 'prior + delta = current\n=> prior <= current',
  },
  vault: {
    title: 'Vault · protected rent',
    source: 'paid + rent <= initial\nremaining + paid = initial\n=> rent <= remaining',
  },
  escrow: {
    title: 'Escrow · settlement in mint B',
    source: 'remaining + paid = initial\npaid = wanted\n=> remaining + wanted = initial',
  },
  amm: {
    title: 'AMM · minimum proceeds',
    source: 'minimum <= received\nprior + received = current\n=> prior + minimum <= current',
  },
  multisig: {
    title: 'Multisig · crossing quorum',
    source: 'prior + 1 = threshold\ncurrent = prior + 1\n=> threshold <= current',
  },
  custom: { title: 'Your own statement', source: 'spent + fill <= cap\n=> spent <= cap' },
}
export function parseClaim(text, proofs = {}) {
  if (typeof text !== 'string' || text.length > 1200)
    throw Error('Provide a statement under 1,200 characters.')
  const rows = text
    .replaceAll('≤', '<=')
    .replaceAll('≡', '=')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  if (rows.length < 1 || rows.length > 5 || !rows.at(-1).startsWith('=>'))
    throw Error('Use up to four premises, then => followed by a conclusion.')
  rows[rows.length - 1] = rows.at(-1).slice(2).trim()
  const names = []
  function parseSum(expr) {
    const terms = expr.split('+').map((x) => x.trim())
    if (terms.length > 8) throw Error('Use at most eight terms per side.')
    for (const t of terms) {
      if (/^(0|[1-9][0-9]{0,8})$/.test(t)) continue
      if (!/^[a-z][a-z0-9]{0,18}$/.test(t))
        throw Error('Use positive sums of natural numbers, lowercase names and <= or =.')
      if (!names.includes(t)) names.push(t)
    }
    return terms
  }
  const clauses = rows.map((x) => {
    const parts = x.split(/(<=|=)/)
    if (parts.length !== 3) throw Error('One comparison per line, using <= or =.')
    const [left, cmp, right] = parts
    return { left: parseSum(left), cmp, right: parseSum(right) }
  })
  if (!names.length || names.length > 12) throw Error('Use 1–12 distinct natural number variables.')
  const vars = names.map((_, i) => 'v' + i).join(' ')
  const term = (t) => (names.includes(t) ? 'v' + names.indexOf(t) : t)
  const render = (r, ant = false) =>
    r.left.map(term).join(' + ') +
    (r.cmp === '<=' ? ' ≤ ' : ant ? ' ≡ ' : ' = ') +
    r.right.map(term).join(' + ')
  const pre = clauses.slice(0, -1),
    goal = clauses.at(-1)
  const hs = pre.map((_, i) => 'h' + i)
  const auto = 'omega' + (hs.length === 0 ? '' : hs.length === 1 ? ' h0' : ' (' + hs.join(', ') + ')')
  const leanProof = proofs.lean?.trim() || 'by omega',
    anttProof = proofs.antt?.trim() || auto
  if (
    !['by omega', 'by rfl', 'by simp', 'by decide', ...hs.map((h) => 'by exact ' + h)].includes(leanProof)
  )
    throw Error('Lean accepts by omega, by rfl, by simp, by decide or by exact h0 … h3.')
  if (![auto, 'omega', ...hs, ...hs.map((h) => 'omega ' + h)].includes(anttProof))
    throw Error('AnTT accepts omega, ' + auto + ' or one premise such as h0.')
  const lean =
    'theorem claim (' +
    vars +
    ' : Nat) ' +
    pre.map((r, i) => '(h' + i + ' : ' + render(r) + ') ').join('') +
    ': ' +
    render(goal) +
    ' := ' +
    leanProof +
    '\n#print axioms claim\n'
  const eq = clauses.some((r) => r.cmp === '=')
  const antt =
    'from Prim.Native.Nat use ℕ' +
    (text.includes('+') ? ', ◌+◌' : '') +
    (clauses.some((r) => r.cmp === '<=') ? ', ◌≤◌' : '') +
    '\n' +
    (eq ? 'from std.Path use ◌≡◌\n' : '') +
    '\npub claim : (' +
    vars +
    ' : ℕ) → ' +
    clauses.map((r) => render(r, true)).join(' → ') +
    '\nclaim ' +
    [vars, ...hs].join(' ') +
    ' = ' +
    anttProof +
    '\n'
  return { lean, antt, variables: names, clauses, methods: { lean: leanProof, antt: anttProof } }
}
export function testWitness(claim, values) {
  const missing = claim.variables.filter((n) => !Object.hasOwn(values, n))
  if (missing.length) return { pass: false, missing }
  const total = (xs) => xs.reduce((s, x) => s + BigInt(/^\d+$/.test(x) ? x : values[x]), 0n)
  const comparisons = claim.clauses.map((row) => {
    const a = total(row.left),
      b = total(row.right)
    return { left: String(a), op: row.cmp, right: String(b), holds: row.cmp === '=' ? a === b : a <= b }
  })
  return { pass: comparisons.every((c) => c.holds), comparisons }
}
