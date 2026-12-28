import { Buffer } from 'buffer'
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js'
import {
  compose,
  pk,
  defaultPools,
  dailyAddress,
  WSOL,
  USDC,
  type Policy,
  type State,
  type Route,
} from './transactions.ts'
import { natural } from './guards.ts'
import build from './pilot-build.json' with { type: 'json' }
export { build }
export const defaultPolicy: Policy = {
  pools: [...defaultPools],
  mints: [WSOL, USDC],
  perTrade: '1000000',
  daily: '4000000',
  reserve: '10000000',
  maxSlippageBps: '50',
}
export const mainUSDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const pilotAddress = (program: string, trader: string) =>
  dailyAddress(pk(program), pk(trader), pk(WSOL))
export const circuitAddress = (program: string) =>
  PublicKey.findProgramAddressSync([Buffer.from('circuit')], pk(program))[0]
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
export const actions = { save: 60, pause: 61, activate: 62, cancel: 63 }
export type Action = keyof typeof actions
export function limits(p: Policy) {
  const trade = natural(p.perTrade, 1000000n),
    day = natural(p.daily, 4000000n),
    reserve = natural(p.reserve),
    bps = natural(p.maxSlippageBps, 100n)
  if (
    !trade ||
    trade > day ||
    reserve < 10000000n ||
    !p.pools.length ||
    p.pools.some((x) => !defaultPools.includes(x)) ||
    p.mints.length !== 2 ||
    p.mints[0] !== WSOL ||
    p.mints[1] !== USDC
  )
    throw Error('Check wallet limits, approved pools and reserve.')
  return [
    trade,
    day,
    reserve,
    bps,
    BigInt(defaultPools.reduce((v, k, i) => (p.pools.includes(k) ? v | (1 << i) : v), 0)),
  ]
}
export function policyTx(
  program: string,
  trader: string,
  revision: string,
  action: Action,
  policy?: Policy,
) {
  if (!Object.hasOwn(actions, action)) throw Error('Unknown policy action.')
  const w = pk(trader),
    data = Buffer.alloc(action === 'save' ? 49 : 9)
  data[0] = actions[action]
  data.writeBigUInt64LE(natural(revision), 1)
  if (action === 'save') limits(policy!).forEach((n, i) => data.writeBigUInt64LE(n, 9 + 8 * i))
  return new Transaction({ feePayer: w }).add(
    new TransactionInstruction({
      programId: pk(program),
      keys: [meta(w, true, true), meta(pilotAddress(program, trader), true), meta(SystemProgram.programId)],
      data,
    }),
  )
}
export function circuitTx(program: string, signers: string[], revision: string, open: boolean) {
  if (
    signers.length !== 2 ||
    new Set(signers).size !== 2 ||
    !signers.every((x) => build.operators.includes(x))
  )
    throw Error('Two different operators must approve.')
  const data = Buffer.alloc(9)
  data[0] = open ? 71 : 70
  data.writeBigUInt64LE(natural(revision), 1)
  return new Transaction({ feePayer: pk(signers[0]) }).add(
    new TransactionInstruction({
      programId: pk(program),
      keys: [
        meta(pk(signers[0]), true, true),
        meta(pk(signers[1]), false, true),
        meta(circuitAddress(program), true),
        meta(SystemProgram.programId),
      ],
      data,
    }),
  )
}
export function decodeCircuit(data: Buffer) {
  if (
    data.length !== 48 ||
    data.subarray(16).toString('hex') !== build.models ||
    data.readBigUInt64LE(8) > 1n ||
    !data.readBigUInt64LE(0)
  )
    throw Error('Cannot verify circuit.')
  return { open: data[8] === 1, revision: String(data.readBigUInt64LE(0)) }
}
export function decodePolicy(data: Buffer, now: bigint) {
  if (data.length !== 152 || data.subarray(120).toString('hex') !== build.models)
    throw Error('Unknown policy certificate.')
  const read = (n: number) => data.readBigUInt64LE(n)
  if (now < 0n || read(0) > now / 86400n || read(104) > 1n || read(112) === 0n)
    throw Error('Invalid policy clock or revision.')
  const unpack = (i: number) => {
    const p = {
      perTrade: String(read(i)),
      daily: String(read(i + 8)),
      reserve: String(read(i + 16)),
      maxSlippageBps: String(read(i + 24)),
      pools: defaultPools.filter((_, k) => Boolean(read(i + 32) & (1n << BigInt(k)))),
      mints: [WSOL, USDC],
    }
    if (limits(p)[4] !== read(i + 32)) throw Error('Unknown pool flags.')
    return p
  }
  const policy = unpack(16),
    spent = read(0) === now / 86400n ? read(8) : 0n
  return {
    policy,
    revision: String(read(112)),
    paused: !!read(104),
    spent: String(spent),
    remaining: String(BigInt(policy.daily) > spent ? BigInt(policy.daily) - spent : 0n),
    pending: read(56)
      ? { policy: unpack(64), effectiveAt: Number(read(56)), ready: now >= read(56) }
      : null,
  }
}
export type StoredPolicy = ReturnType<typeof decodePolicy>
export function composePilot(
  program: string,
  trader: string,
  q: Route,
  p: Policy,
  s: State,
  revision: string,
  circuit: string,
  units: number,
  microLamports: number,
) {
  if (
    !Number.isInteger(units) ||
    units < 1 ||
    units > 400000 ||
    !Number.isInteger(microLamports) ||
    microLamports < 0 ||
    microLamports > 100000
  )
    throw Error('Priority budget outside pilot bounds.')
  const result = compose(program, trader, q, p, s),
    tx = result.tx
  const [pre, , post] = tx.instructions.slice(-3)
  pre.data = Buffer.concat([pre.data, Buffer.alloc(16)])
  pre.data[0] = 16
  post.data[0] = 17
  pre.data.set(Buffer.from(build.models, 'hex'), 104)
  pre.data.writeBigUInt64LE(natural(revision), 168)
  pre.data.writeBigUInt64LE(natural(circuit), 176)
  for (const ix of [pre, post]) ix.keys.push(meta(circuitAddress(program)))
  tx.instructions.unshift(
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
  )
  return result
}
