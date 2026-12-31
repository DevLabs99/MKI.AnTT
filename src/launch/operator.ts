import { Buffer } from 'buffer'
import {
  ComputeBudgetProgram,
  MessageV0,
  TransactionInstruction,
  VersionedTransaction,
} from '@solana/web3.js'
import { mainnet, validateWallet, type Wallet } from './client.ts'
import { loader, payer } from './mainnet.ts'
import { message, pk } from './venue.ts'
import { sha } from './policy.ts'

// MKI's existing Solflare Lighthouse policy. Only the exact, payer-only
// minimum-balance, zero-length, system-owner assertion can be appended.
export const protection = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'
const protectionData = 'CJ5WEjifs4d77pEA9DpewppByFjHcAkNv3YYSuSoDk7c'
const protectionHash = 'a89179ae024ac36aa5fc308251caa84cd0a3390ae66d8523514004a86d5148bb'
export const maxPriority = 60_000
const changed = 'Wallet, fee or instructions changed outside the deployment limits. Nothing submitted.'
export async function checkProtection() {
  const {
    accounts: [program, data],
  } = await mainnet.multiple([protection, protectionData])
  if (
    !program?.executable ||
    !program.owner.equals(loader) ||
    program.data.length !== 36 ||
    program.data.readUInt32LE(0) !== 2 ||
    !program.data.subarray(4).equals(pk(protectionData).toBuffer()) ||
    !data ||
    data.executable ||
    !data.owner.equals(loader) ||
    data.data.length !== 424293 ||
    data.data.readUInt32LE(0) !== 3 ||
    data.data[12] !== 0 ||
    (await sha(data.data.subarray(45))) !== protectionHash
  )
    throw Error('Unrecognised wallet protection program. Nothing submitted.')
}
export function payerProtection(floor: number, actor = payer) {
  const data = Buffer.from('0605030000000000000000000403000001000000000000000000', 'hex')
  data.writeBigUInt64LE(BigInt(floor), 4)
  return new TransactionInstruction({
    programId: pk(protection),
    keys: [{ pubkey: pk(actor), isWritable: false, isSigner: false }],
    data,
  })
}
// Rebuild from our own deployment template. Byte-compare the entire serialized
// message, allowing only bounded compute settings and equivalent account ordering.
export function reconstruct(
  ixs: TransactionInstruction[],
  hash: string,
  signed: VersionedTransaction,
  actor = payer,
) {
  const m = signed.message
  if (
    m.version !== 0 ||
    m.addressTableLookups.length ||
    m.recentBlockhash !== hash ||
    m.header.numRequiredSignatures !== 1 ||
    signed.signatures.length !== 1 ||
    signed.serialize().length > 1232
  )
    throw Error(changed)
  const calls = m.compiledInstructions
  if (calls.length !== ixs.length && calls.length !== ixs.length + 1) throw Error(changed)
  const reverse = calls[0].data[0] === 3
  const [limitIx, priceIx] = reverse ? [calls[1], calls[0]] : [calls[0], calls[1]]
  if (
    limitIx.data.length !== 5 ||
    priceIx.data.length !== 9 ||
    limitIx.data[0] !== 2 ||
    priceIx.data[0] !== 3
  )
    throw Error(changed)
  const units = Buffer.from(limitIx.data).readUInt32LE(1)
  const microLamports = Buffer.from(priceIx.data).readBigUInt64LE(1)
  const priority = (BigInt(units) * microLamports + 999999n) / 1000000n
  if (units < 10000 || units > 1400000 || priority > BigInt(maxPriority))
    throw Error('Wallet compute limit or priority fee exceeds the allowed range. Nothing sent.')
  const budget = [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
  ]
  if (reverse) budget.reverse()
  const expected = [...budget, ...ixs.slice(2)]
  let floor = 0
  if (calls.length > ixs.length) {
    const data = Buffer.from(calls.at(-1)!.data)
    if (data.length !== 26) throw Error(changed)
    floor = Number(data.readBigUInt64LE(4))
    if (!Number.isSafeInteger(floor) || floor <= 0) throw Error(changed)
    expected.push(payerProtection(floor, actor))
  }
  const base = message(actor, expected, hash).message
  const keys = m.staticAccountKeys
  if (base.version !== 0 || keys.length !== base.staticAccountKeys.length || String(keys[0]) !== actor)
    throw Error(changed)
  const translate = (i: number) => {
    const index = keys.findIndex((k) => k.equals(base.staticAccountKeys[i]))
    if (
      index < 0 ||
      m.isAccountWritable(index) !== base.isAccountWritable(i) ||
      m.isAccountSigner(index) !== base.isAccountSigner(i)
    )
      throw Error(changed)
    return index
  }
  const template = new MessageV0({
    header: base.header,
    staticAccountKeys: keys,
    recentBlockhash: hash,
    addressTableLookups: [],
    compiledInstructions: base.compiledInstructions.map((c) => ({
      programIdIndex: translate(c.programIdIndex),
      accountKeyIndexes: c.accountKeyIndexes.map(translate),
      data: c.data,
    })),
  })
  if (!Buffer.from(template.serialize()).equals(Buffer.from(m.serialize()))) throw Error(changed)
  return { tx: new VersionedTransaction(template), floor, cost: 5000 + Number(priority) }
}
export async function verifyOperator(
  wallet: Wallet,
  ixs: TransactionInstruction[],
  original: VersionedTransaction,
  actor = payer,
) {
  const result = await wallet.signTransaction(VersionedTransaction.deserialize(original.serialize()))
  const approved = VersionedTransaction.deserialize(result.serialize())
  const { tx, floor, cost } = reconstruct(ixs, original.message.recentBlockhash, approved, actor)
  await validateWallet(wallet, { actor, wire: Buffer.from(tx.serialize()).toString('base64') }, approved)
  tx.addSignature(pk(actor), new Uint8Array(approved.signatures[0]))
  if (floor) await checkProtection()
  return { tx, floor, cost }
}
