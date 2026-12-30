import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import { METAPLEX_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { DBC, DAMM, DAMM_CONFIG, pk } from './venue.ts'
import { recordProgram } from './record.ts'
import { sha } from './policy.ts'
import build from './build.json' with { type: 'json' }
import pins from './mainnet.json' with { type: 'json' }

export const payer = pins.operators[0]
export const loader = pk(pins.loader)
export type StateAccount = { owner: PublicKey; data: Buffer; executable: boolean; lamports: number } | null
type Multiple = (
  keys: string[],
  minContextSlot?: number,
  headerOnly?: boolean,
) => Promise<{ accounts: StateAccount[]; slot: number }>
const dataAddress = (program: string) =>
  String(PublicKey.findProgramAddressSync([pk(program).toBytes()], loader)[0])
function programMatches(a: StateAccount, target: string) {
  return (
    !!a?.executable &&
    a.owner.equals(loader) &&
    a.data.length === 36 &&
    a.data.readUInt32LE(0) === 2 &&
    a.data.subarray(4).equals(pk(target).toBuffer())
  )
}
export async function checkBinary(data: Uint8Array) {
  const bytes = Buffer.from(data)
  if (
    bytes.length !== build.bytes ||
    (await sha(bytes)) !== build.binary ||
    !bytes.includes(Buffer.from(build.models, 'hex'))
  )
    throw Error('The launch program does not match the reviewed build and model digest.')
}
export async function verifiedGuard(program: StateAccount, data: StateAccount, slot: number) {
  if (
    !programMatches(program, pins.data) ||
    !data ||
    data.executable ||
    !data.owner.equals(loader) ||
    data.data.length !== 45 + build.bytes ||
    data.data.readUInt32LE(0) !== 3 ||
    data.data[12] !== 1 ||
    !data.data.subarray(13, 45).equals(pk(pins.vault).toBuffer())
  )
    throw Error('Launch guard or Squads upgrade authority mismatch. Signing disabled.')
  const deployedSlot = Number(data.data.readBigUInt64LE(4))
  if (!Number.isSafeInteger(deployedSlot) || deployedSlot <= 0 || deployedSlot > slot)
    throw Error('Unexpected deployment slot.')
  await checkBinary(data.data.subarray(45))
  return deployedSlot
}
export function bufferBytes(account: StateAccount) {
  if (
    !account ||
    account.executable ||
    !account.owner.equals(loader) ||
    account.data.length !== 37 + build.bytes ||
    account.data.readUInt32LE(0) !== 1 ||
    account.data[4] !== 1 ||
    !account.data.subarray(5, 37).equals(pk(payer).toBuffer())
  )
    throw Error('Unexpected upload buffer or authority. Stop and inspect the account.')
  return account.data.subarray(37)
}
export async function checkAddresses() {
  const seeded = async (seed: string) => String(await PublicKey.createWithSeed(pk(payer), seed, loader))
  const vault = PublicKey.findProgramAddressSync(
    [Buffer.from('multisig'), pk(pins.multisig).toBytes(), Buffer.from('vault'), Buffer.of(0)],
    pk(pins.squads),
  )[0]
  if (
    (await seeded(pins.programSeed)) !== pins.program ||
    (await seeded(pins.bufferSeed)) !== pins.buffer ||
    dataAddress(pins.program) !== pins.data ||
    String(vault) !== pins.vault
  )
    throw Error('Unexpected program, buffer or vault address.')
}
export async function mainnetState(multiple: Multiple, minContextSlot = 0) {
  await checkAddresses()
  const venues = [DBC, DAMM, METAPLEX_PROGRAM_ID, recordProgram]
  const pdas = venues.map(dataAddress)
  const versions = pins.venueSlots
  const {
    accounts: [program, data, buffer, multi, wallet, dbc, damm, fee, record, meta],
    slot,
  } = await multiple(
    [
      pins.program,
      pins.data,
      pins.buffer,
      pins.multisig,
      payer,
      DBC,
      DAMM,
      DAMM_CONFIG,
      recordProgram,
      METAPLEX_PROGRAM_ID,
    ],
    Math.max(minContextSlot, ...Object.values(versions)),
  )
  // The full reviewed Squads v4 account commits to threshold, members and permissions.
  if (
    !multi ||
    multi.executable ||
    String(multi.owner) !== pins.squads ||
    (await sha(multi.data)) !== pins.multiHash
  )
    throw Error('The MKI 2-of-3 configuration has changed. Review Squads custody before signing.')
  if (!fee || fee.executable || String(fee.owner) !== DAMM || (await sha(fee.data)) !== pins.feeConfigHash)
    throw Error('DAMM v2 migration settings changed.')
  const { accounts: headers } = await multiple(pdas, slot, true)
  for (const [i, version] of [versions.dbc, versions.damm, versions.meta, versions.record].entries()) {
    const header = headers[i]
    if (
      !programMatches([dbc, damm, meta, record][i], pdas[i]) ||
      !header ||
      header.executable ||
      !header.owner.equals(loader) ||
      header.data.length !== 45 ||
      header.data.readUInt32LE(0) !== 3 ||
      header.data.readBigUInt64LE(4) !== BigInt(version)
    )
      throw Error(
        ['Meteora DBC', 'DAMM v2', 'Metaplex', 'SPL Record'][i] + ' changed. A new rehearsal is required.',
      )
  }
  const deployedSlot = program || data ? await verifiedGuard(program, data, slot) : null
  if (!deployedSlot && buffer) bufferBytes(buffer)
  return { slot, deployedSlot, buffer, wallet }
}
