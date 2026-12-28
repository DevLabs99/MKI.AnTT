import { getBase58Encoder } from '@solana/kit'
import { Transaction, type TransactionResponse } from '@solana/web3.js'
import { devnetConnection } from './deployment.ts'
import { pk } from './transactions.ts'
import { network, verifyPilot, type PilotReceipt } from './pilot-sdk.ts'
import { decodeSigned } from './transaction-explorer.ts'
const { program } = network.devnet
export function checkSignature(s: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(s) || getBase58Encoder().encode(s).length !== 64)
    throw Error('Expected a signature.')
  return s
}
async function settlement(
  signature: string,
  rec: TransactionResponse,
  snapshot?: PilotReceipt['snapshot'],
) {
  const row = await decodeSigned(signature, rec, snapshot, true)
  if (row.program !== program || row.slot <= network.devnet.deployedSlot)
    throw Error('Outside the pilot deployment.')
  const exact = row.quote.request.mode === 'out'
  const base = BigInt(exact ? row.quote.input : row.quote.out)
  const difference = exact ? BigInt(row.paid) - base : base - BigInt(row.received)
  return {
    ...row,
    compute: rec.meta?.computeUnitsConsumed ?? null,
    slippageBps: row.ok ? Number((1000000n * difference) / base) / 100 : null,
  }
}
export async function inspectPilot(input: string | PilotReceipt, rpc = devnetConnection()) {
  if (
    typeof input !== 'string' &&
    (input.cluster !== 'devnet' ||
      input.kind !== 'swap' ||
      input.format !== 'mki.pilot/1' ||
      !input.snapshot)
  )
    throw Error('Expected a devnet pilot swap receipt.')
  const signature = checkSignature(typeof input === 'string' ? input : input.signature)
  const verified = await verifyPilot(rpc)
  const rec = await rpc.getTransaction(signature, { commitment: 'confirmed' })
  if (!rec) throw Error('No confirmed devnet transaction yet.')
  const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]
  if (
    !status ||
    !['confirmed', 'finalized'].includes(status.confirmationStatus ?? '') ||
    status.slot !== rec.slot ||
    !!status.err !== !!rec.meta?.err
  )
    throw Error('Inconsistent confirmation status.')
  const row = await settlement(signature, rec, typeof input === 'string' ? undefined : input.snapshot)
  if (verified.observedSlot < rec.slot) await verifyPilot(rpc, rec.slot)
  return { ...row, confirmation: status.confirmationStatus, guardHash: verified.buildHash }
}
type Row = Awaited<ReturnType<typeof settlement>>
export function aggregate(rows: Row[]) {
  const ok = rows.filter((x) => x.ok),
    cu = ok.flatMap((x) => (x.compute === null ? [] : [x.compute]))
  return {
    settled: ok.length,
    rejected: rows.length - ok.length,
    volumeLamports: String(ok.reduce((v, r) => v + BigInt(r.paid), 0n)),
    outputRaw: String(ok.reduce((v, r) => v + BigInt(r.received), 0n)),
    meanCompute: cu.length ? Math.round(cu.reduce((a, b) => a + b, 0) / cu.length) : null,
    meanSlippageBps: ok.length
      ? Number((ok.reduce((v, r) => v + r.slippageBps!, 0) / ok.length).toFixed(2))
      : null,
  }
}
export async function pilotFeed(rpc = devnetConnection(), limit = 12) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw Error('Invalid feed window.')
  const check = await verifyPilot(rpc)
  const signatures = await rpc.getSignaturesForAddress(pk(program), { limit }, 'finalized')
  const rows: Row[] = []
  let skipped = 0,
    unavailable = 0
  for (const s of signatures) {
    if (s.slot <= network.devnet.deployedSlot) {
      skipped++
      continue
    }
    try {
      const rec = await rpc.getTransaction(s.signature, { commitment: 'finalized' })
      if (!rec || rec.slot !== s.slot || !!rec.meta?.err !== !!s.err) throw Error('Incomplete record.')
      const pre = Transaction.populate(rec.transaction.message, rec.transaction.signatures).instructions.at(
        -3,
      )
      if (!pre || String(pre.programId) !== program || pre.data[0] !== 16) {
        skipped++
        continue
      }
      rows.push(await settlement(s.signature, rec))
    } catch {
      unavailable++
    }
  }
  if (rows.some((r) => r.slot > check.observedSlot)) await verifyPilot(rpc, rows[0].slot)
  return {
    asOf: check.observedSlot,
    scanned: signatures.length,
    skipped,
    unavailable,
    rows,
    totals: aggregate(rows),
  }
}
