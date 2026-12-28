// Read-only preflight for a future reviewed mainnet artifact. Never transfers authority.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { PublicKey } from '@solana/web3.js'
import * as squads from '@sqds/multisig'
import { build } from '../src/pilot-policy.ts'
import { programData } from '../src/guard-client.ts'
import { readFrom } from '../src/pilot-rpc.ts'
import { digest } from '../src/engine.ts'
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
export function verifyVault(key, account, authority, index) {
  if (
    !account?.owner.equals(squads.PROGRAM_ID) ||
    account.executable ||
    !account.data.subarray(0, 8).equals(Buffer.from(squads.accounts.multisigDiscriminator))
  )
    throw Error('Invalid Squads v4 account.')
  const [config] = squads.accounts.Multisig.fromAccountInfo(account)
  const [address, bump] = squads.getMultisigPda({ createKey: config.createKey })
  if (!address.equals(key) || bump !== config.bump || !config.configAuthority.equals(PublicKey.default))
    throw Error('Expected self-governed multisig at its canonical PDA.')
  const keys = config.members.map((x) => String(x.key))
  const voters = config.members.filter((x) => x.permissions.mask & squads.types.Permission.Vote)
  if (
    new Set(keys).size !== keys.length ||
    config.threshold < 2 ||
    config.threshold > voters.length ||
    voters.length < 3 ||
    !config.members.some((x) => x.permissions.mask & 1) ||
    !config.members.some((x) => x.permissions.mask & 4)
  )
    throw Error(
      'Require three distinct voters, quorum of at least two and viable proposer and executor roles.',
    )
  if (!Number.isInteger(index) || index < 0 || index > 255) throw Error('Invalid vault index.')
  const [vault] = squads.getVaultPda({ multisigPda: key, index })
  if (!vault.equals(authority)) throw Error('Loader authority differs from the expected vault.')
  return {
    multisig: String(key),
    vault: String(vault),
    voters: voters.length,
    threshold: config.threshold,
    timeLock: config.timeLock,
  }
}
export async function checkCustody(rpc, config, bytes) {
  if ((await rpc.getGenesisHash()) !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d')
    throw Error('Expected Solana mainnet.')
  if (
    config.binary === build.binary ||
    config.binary !== (await digest(bytes)) ||
    bytes.readUInt32LE(48) !== 3 ||
    !bytes.includes(Buffer.from(build.models, 'hex'))
  )
    throw Error('Expected a separate pinned production image.')
  const key = new PublicKey(config.multisig),
    program = new PublicKey(config.program),
    pd = programData(program)
  const {
    context,
    value: [app, data, multisig],
  } = await rpc.getMultipleAccountsInfoAndContext([program, pd, key], { commitment: 'finalized' })
  if (
    !app?.executable ||
    !app.owner.equals(loader) ||
    app.data.length !== 36 ||
    app.data.readUInt32LE() !== 2 ||
    !pd.equals(new PublicKey(app.data.subarray(4))) ||
    !data?.owner.equals(loader) ||
    data.data.readUInt32LE() !== 3 ||
    data.data[12] !== 1 ||
    !data.data.subarray(45, 45 + bytes.length).equals(bytes) ||
    !data.data.subarray(45 + bytes.length).every((x) => x === 0)
  )
    throw Error('Production loader or deployed image mismatch.')
  const authority = new PublicKey(data.data.subarray(13, 45))
  return {
    ...verifyVault(key, multisig, authority, config.index),
    slot: context.slot,
    program: config.program,
    binary: config.binary,
    execution: false,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, image] = process.argv
  if (!file || !image)
    throw Error('Usage: npm run pilot:custody -- <public-config.json> <reviewed-mainnet.so>')
  const config = JSON.parse(readFileSync(file)),
    bytes = readFileSync(image)
  const { result } = await readFrom('mainnet', (rpc) => checkCustody(rpc, config, bytes), process.env)
  console.log(JSON.stringify(result, null, 2))
}
