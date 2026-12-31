import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import { METAPLEX_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { DBC, DAMM, DAMM_CONFIG, CUSTOM_CONFIG, pk } from './venue.ts'
import { recordProgram } from './record.ts'
import { sha } from './policy.ts'
import build from './build.json' with { type: 'json' }
import pins from './mainnet.json' with { type: 'json' }
import graduation from './graduation.json' with { type: 'json' }
import plan from './upgrade-plan.json' with { type: 'json' }
import opening from './opening.json' with { type: 'json' }
import next from './opening-plan.json' with { type: 'json' }
export const graduationSlot = 488209170
export const originalSlot = 488012675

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
export function programMatches(a: StateAccount, target: string) {
  return (
    !!a?.executable &&
    a.owner.equals(loader) &&
    a.data.length === 36 &&
    a.data.readUInt32LE(0) === 2 &&
    a.data.subarray(4).equals(pk(target).toBuffer())
  )
}
export async function checkBinary(data: Uint8Array, manifest = build) {
  const bytes = Buffer.from(data)
  if (
    bytes.length !== manifest.bytes ||
    (await sha(bytes)) !== manifest.binary ||
    !bytes.includes(Buffer.from(manifest.models, 'hex'))
  )
    throw Error('The launch program does not match the reviewed build and model digest.')
}
export async function verifiedGuard(
  program: StateAccount,
  data: StateAccount,
  slot: number,
  manifest = build,
) {
  if (
    !programMatches(program, pins.data) ||
    !data ||
    data.executable ||
    !data.owner.equals(loader) ||
    data.data.length !== 45 + manifest.bytes ||
    data.data.readUInt32LE(0) !== 3 ||
    data.data[12] !== 1 ||
    !data.data.subarray(13, 45).equals(pk(pins.vault).toBuffer())
  )
    throw Error('Launch guard or Squads upgrade authority mismatch. Signing disabled.')
  const deployedSlot = Number(data.data.readBigUInt64LE(4))
  if (!Number.isSafeInteger(deployedSlot) || deployedSlot <= 0 || deployedSlot > slot)
    throw Error('Unexpected deployment slot.')
  await checkBinary(data.data.subarray(45), manifest)
  return deployedSlot
}
export function bufferBytes(account: StateAccount, length = build.bytes, authority = payer) {
  if (
    !account ||
    account.executable ||
    !account.owner.equals(loader) ||
    account.data.length !== 37 + length ||
    account.data.readUInt32LE(0) !== 1 ||
    account.data[4] !== 1 ||
    !account.data.subarray(5, 37).equals(pk(authority).toBuffer())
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
    accounts: [program, data, buffer, multi, wallet, fee, custom],
    slot,
  } = await multiple(
    [pins.program, pins.data, pins.buffer, pins.multisig, payer, DAMM_CONFIG, CUSTOM_CONFIG],
    Math.max(minContextSlot, ...Object.values(versions)),
  )
  // The full reviewed Squads v4 account commits to threshold, members and permissions.
  const multiHash = multi && (await sha(multi.data))
  if (
    !multi ||
    multi.executable ||
    String(multi.owner) !== pins.squads ||
    (multiHash !== pins.multiHash && multiHash !== plan.multiHash && multiHash !== next.multiHash)
  )
    throw Error('The MKI 2-of-3 configuration has changed. Review Squads custody before signing.')
  if (!fee || fee.executable || String(fee.owner) !== DAMM || (await sha(fee.data)) !== pins.feeConfigHash)
    throw Error('DAMM v2 migration settings changed.')
  if (
    !custom ||
    custom.executable ||
    String(custom.owner) !== DAMM ||
    (await sha(custom.data)) !== pins.customConfigHash
  )
    throw Error('The DAMM v2 creator reward configuration changed.')
  // The primary RPC allows at most ten accounts per request. Read the
  // four 36-byte executables alongside their 45-byte loader headers at the
  // same finalized slot or later. The seven full accounts stay together.
  const { accounts: headers } = await multiple([...venues, ...pdas], slot, true)
  for (const [i, version] of [versions.dbc, versions.damm, versions.meta, versions.record].entries()) {
    const header = headers[venues.length + i]
    if (
      !programMatches(headers[i], pdas[i]) ||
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
  const v2 = data?.data.length === 45 + graduation.bytes
  const v3 = data?.data.length === 45 + opening.bytes
  const manifest = v3 ? opening : v2 ? graduation : build
  const deployedSlot = program || data ? await verifiedGuard(program, data, slot, manifest) : null
  if (
    v2 &&
    ((multiHash !== plan.multiHash && multiHash !== next.multiHash) || deployedSlot !== graduationSlot)
  )
    throw Error('Cannot verify the approved guard upgrade.')
  if (v3 && (multiHash !== next.multiHash || !deployedSlot || deployedSlot <= graduationSlot))
    throw Error('Cannot verify the atomic launch upgrade.')
  if (!v2 && !v3 && deployedSlot && deployedSlot !== originalSlot) throw Error('Unknown launch release.')
  if (!deployedSlot && buffer) bufferBytes(buffer)
  return {
    slot,
    deployedSlot,
    buffer,
    wallet,
    generation: v3 ? 3 : v2 ? 2 : 1,
    binary: manifest.binary,
    multiHash,
    data,
  }
}
