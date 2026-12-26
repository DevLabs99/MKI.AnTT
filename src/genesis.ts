// Canonical inputs shared by the editor, native runner and agent APIs.
import { digest, type BuildInput } from './engine.ts'
import { certificate, generate, natural, u64 } from './guards.ts'
import { reproduce } from './replay.ts'
import type { Build, Files } from './program'
export type Order = { quote: string; tolerance: string; cap: string; received: string }
export const reference: Order = { quote: '10000', tolerance: '50', cap: '1000000', received: '9950' }
export function terms(order: Order) {
  if (!order || Object.keys(order).sort().join() !== 'cap,quote,received,tolerance')
    throw Error('Invalid order fields.')
  const cap = natural(order.cap),
    quote = natural(order.quote),
    tolerance = natural(order.tolerance, 9999n),
    received = natural(order.received)
  if (!quote || cap < quote) throw Error('Quote must be positive and fit the per-leg cap.')
  const words = certificate(quote, tolerance)
  return { cap, quote, tolerance, received, words, minimum: words[2], pass: received >= words[2] }
}
const settlement = `
// Append this instruction to the signed transaction. The client commits
// to both initial balances and mints. Validate final classic SPL balances.
#[accounts]
struct Settlement {
    #[signer]
    trader: Account,
    debit: Account,
    credit: Account,
    input_mint: Account,
    output_mint: Account,
    #[address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")]
    token: Account,
}

#[instruction(5)]
fn settle(a: &Settlement, start_in: u64, start_out: u64, quote: u64, discount: u64, minimum: u64, q: u64, r: u64, w: u64, s: u64) -> u64 {
    let rc = certificate(quote, discount, minimum, q, r, w, s);
    if rc != 0 { return rc; }
    let x = adopt(a.debit as u64);
    let y = adopt(a.credit as u64);
    if key_eq(a.input_mint.key.as_ptr(), a.output_mint.key.as_ptr()) { return 7101; }
    if !owned_by(x, a.token.key.as_ptr()) || !owned_by(y, a.token.key.as_ptr()) { return 7102; }
    if x.data_len != 165 || y.data_len != 165 { return 7103; }
    let px = data(x);
    let py = data(y);
    if load_u8(px + 108) != 1 || load_u8(py + 108) != 1 { return 7104; }
    if !key_eq(px, a.input_mint.key.as_ptr()) || !key_eq(py, a.output_mint.key.as_ptr()) { return 7105; }
    if !key_eq(px + 32, a.trader.key.as_ptr()) || !key_eq(py + 32, a.trader.key.as_ptr()) { return 7106; }
    let after_in = load_u64(px + 64);
    let after_out = load_u64(py + 64);
    if after_in > start_in || start_in - after_in > LIMIT { return 7107; }
    if after_out < start_out || after_out - start_out < minimum { return 7108; }
    0
}
`
export function generateSettlement(order: Order) {
  const { words } = terms(order)
  const base = generate({ creatorBps: order.tolerance, limit: order.cap, total: '1' })
  const spec = {
    format: 'mki.settlement/1',
    token: 'spl-token',
    quoteCap: order.cap,
    debitCap: order.cap,
    slippageBps: order.tolerance,
    minimum: 'quote - floor(quote * bps / 10000)',
    baselines: 'signed',
  }
  const proofs = {
    lean:
      base.proofs.lean +
      `
theorem settlementFloor (quote discount minimum beforeOut afterOut : Nat)
    (conserved : discount + minimum = quote)
    (enough : beforeOut + minimum ≤ afterOut) :
    quote ≤ discount + (afterOut - beforeOut) := by omega

theorem debitCap (start finish spent : Nat) (balance : finish + spent = start)
    (safe : spent ≤ ${order.cap}) : start ≤ finish + ${order.cap} := by omega
#print axioms settlementFloor
#print axioms debitCap
`,
    antt:
      base.proofs.antt +
      `
pub settlementFloor : (quote discount minimum beforeOut afterOut : ℕ) →
  discount + minimum ≡ quote → beforeOut + minimum ≤ afterOut →
  quote ≤ discount + (afterOut - beforeOut)
settlementFloor quote discount minimum beforeOut afterOut conserved enough =
  omega (conserved, enough)

pub debitCap : (start finish spent : ℕ) → finish + spent ≡ start →
  spent ≤ ${order.cap} → start ≤ finish + ${order.cap}
debitCap start finish spent balance safe = omega (balance, safe)
`,
  }
  return { program: base.program + settlement, proofs, spec, words: words.map(String) }
}
export async function buildSettlement(
  order: Order,
  lib: Files['lib'],
  compile: (q: BuildInput) => Promise<Build>,
) {
  const src = generateSettlement(order)
  const input = { name: 'settlement.rt', source: src.program, lib, version: '0.4.0' }
  const build = await compile(input)
  const lock = await reproduce(build, await compile(input))
  const commitments = {
    binary: build.hash,
    compiler: lock.identity.compilerHash,
    proof: await digest(JSON.stringify(src.proofs)),
    specification: await digest(JSON.stringify(src.spec)),
  }
  return { ...src, build, lock, commitments }
}
export type Settlement = Awaited<ReturnType<typeof buildSettlement>>
export type Trace = {
  name: string
  code: number
  cu: number
  bytes: number
  input: string
  output: string
  logs: string[]
}
export type Report = {
  format: 'mki.genesis/1'
  order: Order
  build: string
  commitments: Settlement['commitments']
  words: string[]
  tools: { lean: string; antt: string }
  cases: Trace[]
  verdict: 'pass' | 'blocked'
  id: string
}
export const sortedOrder = (p: Order) => ({
  quote: p.quote,
  tolerance: p.tolerance,
  cap: p.cap,
  received: p.received,
})
export function expected(p: Order) {
  const { pass, cap } = terms(p)
  return [
    ['Signed order', pass ? 0 : 7108],
    ['At minimum', 0],
    ['One unit short', 7108],
    ['Altered certificate', 7005],
    ['Different mint', 7105],
    ['Foreign owner', 7106],
    ...(cap < u64 ? [['Over debit cap', 7107]] : []),
    ['Balance decreases', 7108],
  ] as [string, number][]
}
export async function manifestId(r: Omit<Report, 'id'>) {
  return digest(JSON.stringify(r))
}
export async function validateReport(p: Order, b: Settlement, r: Report) {
  const { id, ...body } = r
  const { pass, minimum } = terms(p)
  const same = (a: unknown, c: unknown) => JSON.stringify(a) === JSON.stringify(c)
  const cases = expected(p)
  if (
    r.format !== 'mki.genesis/1' ||
    r.build !== b.lock.checksum ||
    !same(r.order, sortedOrder(p)) ||
    !same(b.commitments, r.commitments) ||
    !same(b.words, r.words) ||
    r.verdict !== (pass ? 'pass' : 'blocked') ||
    r.tools.lean !== '4.36.0' ||
    r.tools.antt !== '3237c14' ||
    !Array.isArray(r.cases) ||
    r.cases.length !== cases.length ||
    r.cases.some(
      (t, i) =>
        t.name !== cases[i][0] ||
        t.code !== cases[i][1] ||
        !Number.isSafeInteger(t.cu) ||
        t.cu <= 0 ||
        !Number.isSafeInteger(t.bytes) ||
        t.bytes <= 0 ||
        t.bytes > 1232 ||
        t.input !== (t.code ? '0' : '1') ||
        t.output !== (t.code ? '0' : i ? String(minimum) : p.received) ||
        !Array.isArray(t.logs) ||
        !t.logs.every((l) => typeof l === 'string'),
    ) ||
    (await manifestId(body)) !== id
  )
    throw Error('Evidence does not match this build and order.')
}
export function shareParams(p: Order, id: string) {
  terms(p)
  if (!/^[0-9a-f]{64}$/.test(id)) throw Error('Invalid report ID.')
  return '#genesis/receipt?' + new URLSearchParams({ ...sortedOrder(p), id })
}
