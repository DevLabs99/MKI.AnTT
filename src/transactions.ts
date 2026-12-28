import { Buffer } from 'buffer'
import {
  PublicKey,
  SystemProgram,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  Transaction,
  TransactionInstruction,
  type Connection,
} from '@solana/web3.js'
import { programs } from './chain.ts'
import { devnetConnection, genesis, inspect } from './deployment.ts'
import { actor, routeAddress, parseRequest, type Request13, type SwapQuote } from './execution.ts'
import { certificate, natural, u64 } from './guards.ts'
import { captureDevnet, quote } from './market.mjs'
import { SPL } from './settlement-client.ts'
import build from './transaction-build.json' with { type: 'json' }
export { build }
export const WSOL = 'So11111111111111111111111111111111111111112'
export const USDC = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
export const defaultPools = [
  '3xoczq45qQL5e2vsq1c8LeyoRqxJBggnF3tMZUvHE68Y',
  'A7sYJqmWsqyKzkyEZg8fQrMWFKdrFpQA4E1Msa9Pnvur',
]
const ata = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const sys = SystemProgram.programId
export type Mode = 'in' | 'out'
export type Order14 = Request13 & { mode: Mode }
export type Snapshot = Awaited<ReturnType<typeof captureDevnet>>['snapshot']
export type Route = SwapQuote & { request: Order14; input: string; maximum: string }
export type Policy = {
  pools: string[]
  mints: string[]
  perTrade: string
  daily: string
  maxSlippageBps: string
  reserve: string
}
export type State = {
  beforeIn: bigint
  beforeOut: bigint
  createIn: boolean
  createOut: boolean
  spent: bigint
}
export const pk = (s: string) => {
  const k = new PublicKey(s)
  if (typeof s !== 'string' || String(k) !== s) throw Error('Enter a canonical Solana address.')
  return k
}
export async function devnet(rpc: Connection) {
  if ((await rpc.getGenesisHash()) !== genesis) throw Error('This operation requires Solana devnet.')
}
export function request14(r: Order14) {
  const { mode, ...fields } = r
  if (mode !== 'in' && mode !== 'out') throw Error('Choose exact input or exact output.')
  return parseRequest(fields)
}
export function dailyAddress(guard: PublicKey, user: PublicKey, mint: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('daily'), user.toBuffer(), mint.toBuffer()],
    guard,
  )[0]
}
// Ask the two programs for this mint pair only. RPC ordering never sets the ranking.
export async function discover(from: string, to: string, rpc = devnetConnection()) {
  await devnet(rpc)
  if (pk(from).equals(pk(to))) throw Error('Choose different mints.')
  const results = await Promise.all(
    programs.map(async (program, i) => {
      const at = i ? 168 : 88
      const rows = await Promise.all(
        [true, false].map(async (direct) => {
          const mints = direct ? [from, to] : [to, from]
          const accounts = await rpc.getProgramAccounts(pk(program), {
            commitment: 'confirmed',
            dataSlice: { offset: 0, length: 8 },
            filters: [
              { dataSize: i ? 1112 : 904 },
              ...mints.map((bytes, j) => ({ memcmp: { offset: at + j * 32, bytes } })),
            ],
          })
          return accounts
            .filter((a) => a.account.data.toString('hex') === (i ? 'f19a6d0411b16dbc' : '210b3162b565b10d'))
            .map((a) => ({
              pool: String(a.pubkey),
              venue: i ? 'DAMM v2' : 'DLMM',
              side: direct ? ('AtoB' as const) : ('BtoA' as const),
            }))
        }),
      )
      return rows.flat()
    }),
  )
  return results.flat()
}
export async function price(request: Order14, snapshot: Snapshot, user = actor): Promise<Route> {
  const req = request14(request)
  const q = await quote(req, snapshot, String(pk(user)), request.mode === 'out')
  const input = q.input ?? req.amount,
    maximum = q.maximum ?? req.amount
  return { ...q, input, maximum, request: { ...req, mode: request.mode } }
}
export async function devnetQuote(request: Order14, user = actor, rpc = devnetConnection()) {
  const { snapshot } = await captureDevnet(request14(request), rpc)
  return { route: await price(request, snapshot, user), snapshot }
}
export function compare(routes: Route[]) {
  if (!routes.length) return []
  const r = routes[0]
  for (const q of routes)
    if (
      q.from !== r.from ||
      q.to !== r.to ||
      q.request.mode !== r.request.mode ||
      q.request.amount !== r.request.amount ||
      q.request.tolerance !== r.request.tolerance
    )
      throw Error('Compare the same pair, order size, mode and slippage.')
  const score = (q: Route) => (q.request.mode === 'in' ? BigInt(q.minimum) : -BigInt(q.maximum))
  return [...routes].sort((a, b) => (score(a) > score(b) ? -1 : score(a) < score(b) ? 1 : b.slot - a.slot))
}
export function assess(q: Route, p: Policy, spent: bigint) {
  const { pool, tolerance, amount } = request14(q.request)
  if (
    !Array.isArray(p.pools) ||
    !Array.isArray(p.mints) ||
    !p.pools.includes(pool) ||
    ![q.from, q.to].every((k) => p.mints.includes(k)) ||
    q.from === q.to
  )
    throw Error('Pool or mint is outside the approved list.')
  if (natural(tolerance) > natural(p.maxSlippageBps, 9999n)) throw Error('Slippage exceeds policy.')
  const exact = q.request.mode === 'out',
    input = natural(q.input),
    out = natural(q.out)
  if ((exact ? q.out : q.input) !== amount || !input || !out) throw Error('Quote size mismatch.')
  const [, slack, , , , , rem] = certificate(exact ? input : out, BigInt(tolerance))
  const cap = exact ? input + slack : input,
    floor = exact ? out : out - slack
  if (cap !== natural(q.maximum) || floor !== natural(q.minimum) || ![q.from, q.to].includes(q.feeMint))
    throw Error('Invalid quote bounds.')
  if (cap > natural(p.perTrade)) throw Error('Trade exceeds the per-trade limit.')
  if (spent < 0n || spent + cap > natural(p.daily))
    throw Error('Trade exceeds the remaining UTC day budget.')
  natural(p.reserve)
  return { cap, floor, slack, rem, input, out, exact }
}
function meta(pubkey: PublicKey, isWritable = false, isSigner = false) {
  return { pubkey, isWritable, isSigner }
}
function createATA(owner: PublicKey, account: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: ata,
    keys: [meta(owner, true, true), meta(account, true), meta(owner), meta(mint), meta(sys), meta(SPL)],
    data: Buffer.alloc(0),
  })
}
export function compose(program: string, trader: string, q: Route, p: Policy, s: State) {
  const guard = pk(program),
    user = pk(trader),
    from = pk(q.from),
    to = pk(q.to)
  const debit = routeAddress(trader, q.from),
    credit = routeAddress(trader, q.to)
  const { cap, floor, slack, rem, input, out, exact } = assess(q, p, s.spent)
  const wrap =
    s.createIn && q.from === WSOL
      ? 1
      : s.createOut && q.to === WSOL
        ? 2
        : q.from === WSOL && s.beforeIn < cap
          ? 3
          : 0
  const topup = wrap === 1 || wrap === 3 ? cap - s.beforeIn : 0n
  const start = s.beforeIn + topup
  if (
    (s.createIn && s.beforeIn !== 0n) ||
    (s.createOut && s.beforeOut !== 0n) ||
    start < cap ||
    s.beforeOut + out > u64
  )
    throw Error('Check token balances. Input must cover the maximum debit.')
  const dl = q.venue === 'DLMM',
    ix = q.instruction,
    token = dl ? 4 : 2
  const data = Buffer.from(ix.data, 'base64')
  const expected = Buffer.from(
    (dl && exact ? '2bd7f784893cf351' : '414b3f4ceb5b5b88') +
      '0'.repeat(32) +
      (dl ? '0200000000000100' : exact ? '02' : '00'),
    'hex',
  )
  expected.writeBigUInt64LE(!dl && exact ? floor : cap, 8)
  expected.writeBigUInt64LE(!dl && exact ? cap : floor, 16)
  const key = (i: number) => ix.accounts[i]?.address
  const [x, y] = q.request.side === 'AtoB' ? [q.from, q.to] : [q.to, q.from]
  if (
    (!dl && q.venue !== 'DAMM v2') ||
    ix.program !== programs[dl ? 0 : 1] ||
    !expected.equals(data) ||
    key(dl ? 0 : 1) !== q.request.pool ||
    key(6) !== x ||
    key(7) !== y ||
    key(token) !== String(debit) ||
    key(token + 1) !== String(credit) ||
    key(dl ? 10 : 8) !== trader ||
    ix.accounts.filter((a) => a.role >= 2).length !== 1 ||
    ix.accounts[dl ? 10 : 8].role < 2 ||
    !/^[a-f0-9]{64}$/.test(q.stateId) ||
    !Number.isSafeInteger(q.slot) ||
    q.slot < 1
  )
    throw Error('Swap instruction differs from the selected route.')
  const terms = Buffer.alloc(168)
  terms.set([14, dl ? 0 : 1, Number(exact), wrap])
  terms.writeUInt16LE(Number(q.request.tolerance), 4)
  terms.writeUInt16LE(Number(p.maxSlippageBps), 6)
  const words = [
    input,
    out,
    slack,
    rem,
    start,
    s.beforeOut,
    BigInt(p.perTrade),
    BigInt(p.daily),
    BigInt(p.reserve),
    BigInt(q.slot),
    natural(q.fee),
    BigInt(q.feeMint === q.to),
  ]
  words.forEach((v, i) => terms.writeBigUInt64LE(v, 8 + i * 8))
  terms.set(Buffer.from(build.models, 'hex'), 104)
  terms.set(Buffer.from(q.stateId, 'hex'), 136)
  const daily = dailyAddress(guard, user, from)
  const keys = [
    meta(user, true, true),
    meta(debit, true),
    meta(credit, true),
    meta(from),
    meta(to),
    meta(pk(q.request.pool)),
    meta(daily, true),
    meta(SYSVAR_INSTRUCTIONS_PUBKEY),
    meta(sys),
    meta(SPL),
  ]
  const check = (data: Buffer) =>
    new TransactionInstruction({ programId: guard, keys: keys.map((k) => ({ ...k })), data })
  const swap = new TransactionInstruction({
    programId: pk(ix.program),
    data,
    keys: ix.accounts.map((k) => meta(pk(k.address), Boolean(k.role & 1), k.role >= 2)),
  })
  const tx = new Transaction({ feePayer: user })
  if (s.createIn) tx.add(createATA(user, debit, from))
  if (s.createOut) tx.add(createATA(user, credit, to))
  if (topup > 0n)
    tx.add(
      SystemProgram.transfer({ fromPubkey: user, toPubkey: debit, lamports: topup }),
      new TransactionInstruction({ programId: SPL, keys: [meta(debit, true)], data: Buffer.from([17]) }),
    )
  tx.add(check(terms), swap, check(Buffer.from([15])))
  return { tx, wrap, daily, topup }
}

export async function deployment(rpc: Connection, program: string, minSlot = 0) {
  pk(program)
  const installed = await inspect(
    rpc,
    program,
    { hash: build.binary, so: new Uint8Array(build.bytes) },
    minSlot,
  )
  if (!installed.matches) throw Error('The devnet program differs from the v1.4 guard.')
  return installed
}
