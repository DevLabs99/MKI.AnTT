import { Buffer } from 'buffer'
import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { certificate } from './guards.ts'
import { terms, type Order } from './genesis.ts'
export const SPL = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export type Balances = {
  trader: PublicKey
  debit: PublicKey
  credit: PublicKey
  fromMint: PublicKey
  toMint: PublicKey
  beforeIn: bigint
  beforeOut: bigint
}
// Place after the trade in the same transaction. All limits and addresses are signed.
export function postcondition(programId: PublicKey, order: Order, a: Balances) {
  const { quote, tolerance } = terms(order)
  const data = Buffer.alloc(73)
  data[0] = 5
  ;[a.beforeIn, a.beforeOut, ...certificate(quote, tolerance)].forEach((n, i) =>
    data.writeBigUInt64LE(n, 1 + 8 * i),
  )
  return new TransactionInstruction({
    programId,
    keys: [a.trader, a.debit, a.credit, a.fromMint, a.toMint, SPL].map((pubkey, i) => ({
      pubkey,
      isWritable: false,
      isSigner: i === 0,
    })),
    data,
  })
}
