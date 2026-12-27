import { PublicKey, TransactionInstruction, SystemProgram, type Connection } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { genesis, inspect } from './deployment.ts'
import { digest } from './engine.ts'
import type { Commitments, GuardBuild } from './guards.ts'
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const fields = ['binary', 'specification', 'proof', 'compiler'] as const
const extended = [...fields, 'source', 'rehearsal'] as const
export type ExecutionCommitments = Commitments & { source: string; rehearsal: string }
type RecordHashes = Commitments | ExecutionCommitments
function keysFor(hashes: RecordHashes) {
  if ('source' in hashes !== 'rehearsal' in hashes) throw Error('Incomplete execution record.')
  return 'source' in hashes ? extended : fields
}
const meta = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
function word(n: bigint) {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(n)
  return b
}
const pack = (tag: number, nums: bigint[]) => Buffer.concat([Buffer.from([tag]), ...nums.map(word)])
function pda(program: PublicKey, seed: string, key: PublicKey, index: bigint) {
  return PublicKey.findProgramAddressSync([Buffer.from(seed), key.toBuffer(), word(index)], program)[0]
}
export const recordAddress = (program: PublicKey, target: PublicKey, slot: bigint) =>
  pda(program, 'release-v1', target, slot)
export const vaultAddress = (program: PublicKey, authority: PublicKey, index: bigint) =>
  pda(program, 'payout-v1', authority, index)
export const programData = (target: PublicKey) =>
  PublicKey.findProgramAddressSync([target.toBuffer()], loader)[0]
export function guardClient(
  programId: PublicKey,
  authority: PublicKey,
  creator: PublicKey,
  treasury: PublicKey,
  index = 0n,
) {
  const vault = vaultAddress(programId, authority, index)
  const system = meta(SystemProgram.programId)
  return {
    vault,
    open: () =>
      new TransactionInstruction({
        programId,
        keys: [meta(authority, true, true), meta(creator), meta(treasury), meta(vault, true), system],
        data: pack(0, [index]),
      }),
    pay: (words: bigint[], seq = 0n) =>
      new TransactionInstruction({
        programId,
        keys: [meta(authority, false, true), meta(creator, true), meta(treasury, true), meta(vault, true)],
        data: pack(1, [index, seq, ...words]),
      }),
    close: () =>
      new TransactionInstruction({
        programId,
        keys: [meta(authority, true, true), meta(vault, true)],
        data: pack(3, [index]),
      }),
    check: (words: bigint[]) =>
      new TransactionInstruction({ programId, keys: [meta(authority, false, true)], data: pack(4, words) }),
  }
}
export function publishRecord(
  programId: PublicKey,
  target: PublicKey,
  publisher: PublicKey,
  slot: bigint,
  length: bigint,
  hashes: RecordHashes,
) {
  const record = recordAddress(programId, target, slot)
  const digests = keysFor(hashes).map((field) => {
    const s = (hashes as ExecutionCommitments)[field]
    if (!/^[a-f0-9]{64}$/.test(s)) throw Error('Malformed commitment.')
    return Buffer.from(s, 'hex')
  })
  return new TransactionInstruction({
    programId,
    keys: [
      meta(publisher, true, true),
      meta(target),
      meta(programData(target)),
      meta(record, true),
      meta(SystemProgram.programId),
      meta(loader),
    ],
    data: Buffer.concat([pack(2, [slot, length]), Buffer.from([digests.length * 32, 0, 0, 0]), ...digests]),
  })
}
export function decodeRecord(data: Buffer) {
  if (
    ![232, 296].includes(data.length) ||
    !data.subarray(0, 8).equals(Buffer.from([32, 45, 56, 79, 163, 113, 198, 68]))
  )
    throw Error('Unexpected registry layout.')
  const key = (offset: number) => new PublicKey(data.subarray(offset, offset + 32)).toBase58()
  const policy = data.readBigUInt64LE(200)
  if (policy !== (data.length === 296 ? 2n : 1n)) throw Error('Mismatched release record version.')
  const base = Object.fromEntries(
    fields.map((k, i) => [k, data.subarray(72 + 32 * i, 104 + 32 * i).toString('hex')]),
  ) as Commitments
  const hashes: RecordHashes =
    policy === 1n
      ? base
      : {
          ...base,
          source: data.subarray(232, 264).toString('hex'),
          rehearsal: data.subarray(264, 296).toString('hex'),
        }
  return {
    target: key(8),
    publisher: key(40),
    hashes,
    policy: data.readBigUInt64LE(200),
    deployment: data.readBigUInt64LE(208),
    recorded: data.readBigUInt64LE(216),
    length: data.readBigUInt64LE(224),
  }
}
// Read the release and deployment at a single RPC context. A new slot always
// needs a new record, even for an otherwise identical binary.
export async function checkRegistry(
  rpc: Connection,
  program: PublicKey,
  b: Pick<GuardBuild, 'build'> & { commitments: RecordHashes },
) {
  if ((await rpc.getGenesisHash()) !== genesis) throw Error('Devnet required.')
  const id = program.toBase58()
  const first = await inspect(rpc, id, b.build)
  if (!first.matches) throw Error('Deployed bytes differ from the selected guard build.')
  const slot = BigInt(first.deployedSlot),
    record = recordAddress(program, program, slot)
  const {
    value: [target, pd, entry],
    context,
  } = await rpc.getMultipleAccountsInfoAndContext([program, programData(program), record], {
    commitment: 'confirmed',
    minContextSlot: first.observedSlot,
  })
  if (
    !target?.executable ||
    !target.owner.equals(loader) ||
    target.data.length !== 36 ||
    target.data.readUInt32LE(0) !== 2 ||
    !target.data.subarray(4).equals(programData(program).toBuffer()) ||
    !pd?.owner.equals(loader) ||
    pd.data.length < 45 ||
    pd.data.readUInt32LE(0) !== 3 ||
    pd.data.readBigUInt64LE(4) !== slot ||
    pd.data[12] !== 1 ||
    (await digest(pd.data.subarray(45))) !== first.accountHash
  )
    throw Error('Deployment changed or no active authority. Recheck the release.')
  if (!entry) throw Error('No release record for the current deployment slot.')
  if (!entry.owner.equals(program) || entry.executable) throw Error('Unexpected registry owner.')
  const r = decodeRecord(entry.data)
  if (
    r.target !== id ||
    r.publisher !== new PublicKey(pd.data.subarray(13, 45)).toBase58() ||
    r.policy !== ('source' in b.commitments ? 2n : 1n) ||
    r.deployment !== slot ||
    r.recorded < slot ||
    r.recorded > BigInt(context.slot) ||
    r.length !== BigInt(b.build.so.length) ||
    keysFor(b.commitments).some(
      (k) => (r.hashes as ExecutionCommitments)[k] !== (b.commitments as ExecutionCommitments)[k],
    )
  )
    throw Error('Record, authority or release commitments differ.')
  return {
    record: record.toBase58(),
    publisher: r.publisher,
    observed: context.slot,
    deployed: String(slot),
    registered: String(r.recorded),
    bytes: entry.data.length,
  }
}
