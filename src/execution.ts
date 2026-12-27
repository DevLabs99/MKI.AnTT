import { PublicKey } from '@solana/web3.js'
import { natural, u64 } from './guards.ts'
export type Request13 = { pool: string; side: 'AtoB' | 'BtoA'; amount: string; tolerance: string }
export function parseRequest(q: Request13) {
  if (
    !q ||
    Object.keys(q).sort().join() !== 'amount,pool,side,tolerance' ||
    typeof q.pool !== 'string' ||
    new PublicKey(q.pool).toBase58() !== q.pool ||
    typeof q.side !== 'string' ||
    !['AtoB', 'BtoA'].includes(q.side) ||
    natural(q.amount, u64 - 2039282n) === 0n
  )
    throw Error('Choose a pool, direction and positive raw input amount.')
  natural(q.tolerance, 9999n)
  return { pool: q.pool, side: q.side, amount: q.amount, tolerance: q.tolerance }
}
import { Buffer } from 'buffer'
import { TransactionInstruction } from '@solana/web3.js'
import { digest, type BuildInput } from './engine.ts'
import type { Build, Files } from './program'
import { generateSettlement, type Order } from './genesis.ts'
import { reproduce } from './replay.ts'
import { postcondition, type Balances } from './settlement-client.ts'
import { certificate } from './guards.ts'
export type SwapQuote = {
  venue: string
  slot: number
  from: string
  to: string
  decimals: number[]
  out: string
  minimum: string
  fee: string
  feeMint: string
  bins: string[]
  stateId: string
  instruction: { program: string; accounts: { address: string; role: number }[]; data: string }
}
export const guardAddress = 'FLCbA5rPHLmgEeQSg1CiewVizRGw6Gy5MXc1m17HyxUG'
export const actor = 'EUhWSZAfU8hDki7AXskYrwh8ErwXN8iqicaHTP7yQfYS'
export const routeAddress = (owner: string, mint: string) =>
  PublicKey.findProgramAddressSync(
    [
      new PublicKey(owner).toBuffer(),
      new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA').toBuffer(),
      new PublicKey(mint).toBuffer(),
    ],
    new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'),
  )[0]
export function limits(req: Request13, out: string): Order {
  const { amount, tolerance } = parseRequest(req)
  const quote = natural(out)
  if (!quote) throw Error('Quote must be positive.')
  // v1.2 validates quote against cap. The v2 program has a separate raw debit limit.
  return { quote: out, tolerance, cap: BigInt(amount) > quote ? amount : out, received: out }
}
function expand(template: string, replacements: [string, string][]) {
  for (const [token, value] of replacements) {
    if (template.split(token).length !== 2) throw Error('Unexpected guard template.')
    template = template.replace(token, value)
  }
  return template
}
export function executionSource(request: Request13, out: string) {
  const req = parseRequest(request)
  const order = limits(req, out)
  const g = generateSettlement(order)
  // Preserve the original compiler inputs and hashes for Genesis releases.
  const program =
    expand(g.program, [
      ['    length: u64,\n}', '    length: u64,\n    source: Pubkey,\n    rehearsal: Pubkey,\n}'],
      ['hashes.len() != 128', 'hashes.len() != 192'],
      [
        'a.record.policy = 1;',
        `memcpy(a.record.source.as_ptr(), hashes.as_ptr() + 128, 32);
    memcpy(a.record.rehearsal.as_ptr(), hashes.as_ptr() + 160, 32);
    a.record.policy = 2;`,
      ],
      ['attests to four hashes', 'attests to six hashes'],
      ['start_in - after_in > LIMIT', 'start_in - after_in > ' + req.amount],
      [
        'let rc = certificate(quote,',
        'if quote != ' + out + ' { return 7109; }\n    let rc = certificate(quote,',
      ],
    ]) +
    `
#[instruction(6)]
fn before_swap(a: &Settlement, start_in: u64, start_out: u64) -> u64 {
    let x = adopt(a.debit as u64);
    let y = adopt(a.credit as u64);
    if !owned_by(x, a.token.key.as_ptr()) || !owned_by(y, a.token.key.as_ptr()) { return 7102; }
    if x.data_len != 165 || y.data_len != 165 { return 7103; }
    if load_u64(data(x) + 64) != start_in || load_u64(data(y) + 64) != start_out { return 7110; }
    0
}
`
  const spec = {
    ...g.spec,
    format: 'mki.execution/1',
    debitCap: req.amount,
    quote: out,
    baselines: 'checked before and after swap',
    pool: req.pool,
    side: req.side,
  }
  const proofs = {
    lean:
      g.proofs.lean +
      `
theorem executionBounds (x y a b : Nat)
    (debit : x ≤ y + ${req.amount})
    (credit : a + ${g.words[2]} ≤ b) :
    x - y ≤ ${req.amount} ∧ ${out} ≤ b - a + ${g.words[1]} := by omega
#print axioms executionBounds
`,
    antt:
      g.proofs.antt +
      `
pub executionDebit : (x y : ℕ) → x ≤ y + ${req.amount} → x - y ≤ ${req.amount}
executionDebit x y debit = omega (debit)
pub executionCredit : (a b : ℕ) → a + ${g.words[2]} ≤ b → ${out} ≤ b - a + ${g.words[1]}
executionCredit a b credit = omega (credit)
`,
  }
  return { program, spec, proofs, words: g.words }
}
export async function buildExecution(
  req: Request13,
  out: string,
  lib: Files['lib'],
  compile: (q: BuildInput) => Promise<Build>,
) {
  const src = executionSource(req, out)
  const input = { name: 'execution.rt', source: src.program, lib, version: '0.4.0' }
  const build = await compile(input)
  const lock = await reproduce(build, await compile(input))
  const commitments = {
    binary: build.hash,
    compiler: lock.identity.compilerHash,
    source: await digest(src.program),
    proof: await digest(JSON.stringify(src.proofs)),
    specification: await digest(JSON.stringify(src.spec)),
  }
  return { ...src, build, lock, commitments }
}
export type ExecutionBuild = Awaited<ReturnType<typeof buildExecution>>
export function composeExecution(guard: PublicKey, req: Request13, q: SwapQuote, a: Balances) {
  const { instruction: ix } = q
  const data = Buffer.from(ix.data, 'base64')
  const n = BigInt(parseRequest(req).amount)
  if (
    String(a.fromMint) !== q.from ||
    String(a.toMint) !== q.to ||
    a.fromMint.equals(a.toMint) ||
    !routeAddress(String(a.trader), q.from).equals(a.debit) ||
    !routeAddress(String(a.trader), q.to).equals(a.credit) ||
    a.beforeIn < n ||
    a.beforeIn > u64 ||
    a.beforeOut < 0n ||
    a.beforeOut + natural(q.out) > u64
  )
    throw Error('Invalid accounts or baseline.')
  const dl = q.venue === 'DLMM',
    offset = dl ? 4 : 2
  const key = (i: number) => ix.accounts[i]?.address
  const [left, right] = req.side === 'AtoB' ? [q.from, q.to] : [q.to, q.from]
  if (
    (!dl && q.venue !== 'DAMM v2') ||
    dl !== (ix.program === 'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo') ||
    key(dl ? 0 : 1) !== req.pool ||
    key(6) !== left ||
    key(7) !== right ||
    key(offset) !== String(a.debit) ||
    key(offset + 1) !== String(a.credit) ||
    key(dl ? 10 : 8) !== String(a.trader) ||
    ix.accounts.some((k) => ![0, 1, 2, 3].includes(k.role)) ||
    ix.accounts.filter((k) => k.role >= 2).length !== 1 ||
    !ix.accounts[offset].role ||
    !ix.accounts[offset + 1].role ||
    data.subarray(0, 8).toString('hex') !== '414b3f4ceb5b5b88' ||
    data.subarray(24).toString('hex') !== (dl ? '0200000000000100' : '00') ||
    data.toString('base64') !== ix.data
  )
    throw Error('Invalid swap instruction or account order.')
  if (
    ![
      'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo',
      'cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG',
    ].includes(ix.program) ||
    !ix.accounts.some((k) => k.address === req.pool) ||
    !ix.accounts.some((k) => k.address === String(a.trader) && k.role >= 2) ||
    ix.accounts.some((k) => k.role >= 2 && k.address !== String(a.trader)) ||
    data.readBigUInt64LE(8) !== n ||
    data.readBigUInt64LE(16) !== BigInt(q.minimum) ||
    String(certificate(natural(q.out), natural(req.tolerance))[2]) !== q.minimum
  )
    throw Error('Instruction does not match the exact-input order.')
  const swap = new TransactionInstruction({
    programId: new PublicKey(ix.program),
    keys: ix.accounts.map((k) => ({
      pubkey: new PublicKey(k.address),
      isSigner: k.role >= 2,
      isWritable: !!(k.role & 1),
    })),
    data,
  })
  const end = postcondition(guard, limits(req, q.out), a)
  const prefix = Buffer.from(end.data.subarray(0, 17))
  prefix[0] = 6
  const start = new TransactionInstruction({ programId: guard, keys: end.keys, data: prefix })
  return [start, swap, end]
}
export type RunCase = {
  label: string
  code: number
  cu: number
  bytes: number
  input: string
  output: string
  logs: string[]
}
export type MarketSnapshot = {
  slot: number
  records: Record<string, { owner: string; data: string; executable: boolean; lamports: number } | null>
  deployment: { program: string; slot: string; hash: string } | null
}
export type ExecutionReport = {
  format: 'mki.execution/1'
  request: Request13
  snapshot: MarketSnapshot
  q: SwapQuote
  tools: { lean: string; antt: string; litesvm: string }
  build: string
  commitments: ExecutionBuild['commitments'] & { rehearsal: string }
  cases: RunCase[]
  id: string
}
export function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b)
}
export const outcomes = [
  ['Quoted swap', 0],
  ['At the minimum', 0],
  ['One unit short', 7108],
  ['Extra debit', 7107],
  ['Stale balance', 7110],
  ['Altered certificate', 7005],
] as const
// The file is unsigned. Recalculate the quote and the guard in the caller.
// Matching a receipt checks integrity, never publisher identity or execution.
export async function checkReport(r: ExecutionReport, request: Request13, q: SwapQuote, b: ExecutionBuild) {
  const { id, ...body } = r
  if (
    body.format !== 'mki.execution/1' ||
    !same(body.request, parseRequest(request)) ||
    !same(q, body.q) ||
    body.build !== b.lock.checksum ||
    body.snapshot.slot !== q.slot ||
    q.stateId !== (await digest(JSON.stringify(body.snapshot))) ||
    !same(r.tools, { lean: '4.36.0', antt: '3237c14', litesvm: '1.6.4' })
  )
    throw Error('Request, snapshot, SDK quote or local build differs.')
  const deploy = r.snapshot.deployment
  if (
    !deploy ||
    deploy.program !== q.instruction.program ||
    !/^[a-f0-9]{64}$/.test(deploy.hash) ||
    natural(deploy.slot) > BigInt(q.slot)
  )
    throw Error('Invalid program identity.')
  if (!Array.isArray(r.cases) || r.cases.length !== outcomes.length) throw Error('Expected six traces.')
  for (const [i, c] of r.cases.entries()) {
    const [label, code] = outcomes[i]
    const terminal =
      'Program ' +
      guardAddress +
      (code ? ' failed: custom program error: 0x' + code.toString(16) : ' success')
    if (
      c.label !== label ||
      c.code !== code ||
      c.input !== (code ? '0' : request.amount) ||
      c.output !== (code ? '0' : i ? q.minimum : q.out) ||
      !Number.isSafeInteger(c.bytes) ||
      c.bytes < 1 ||
      c.bytes > 1232 ||
      !Number.isSafeInteger(c.cu) ||
      c.cu < 1 ||
      c.cu > 1400000 ||
      !Array.isArray(c.logs) ||
      !c.logs.every((s) => typeof s === 'string') ||
      c.logs.at(-1) !== terminal ||
      (code !== 7110 && !c.logs.includes('Program ' + deploy.program + ' success'))
    )
      throw Error('Unexpected execution trace for ' + label + '.')
  }
  const rehearsal = await digest(
    JSON.stringify({ request: body.request, q, cases: r.cases, tools: r.tools }),
  )
  if (!same({ ...b.commitments, rehearsal }, r.commitments) || (await digest(JSON.stringify(body))) !== id)
    throw Error('Receipt or commitments changed.')
}
