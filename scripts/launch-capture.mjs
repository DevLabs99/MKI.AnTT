import pins from '../src/launch/mainnet.json' with { type: 'json' }
import fs from 'node:fs'
import { Connection, PublicKey } from '@solana/web3.js'
import { deriveDbcPoolAuthority, METAPLEX_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { DBC, DAMM, WSOL, DAMM_CONFIG, CUSTOM_CONFIG, pk, DEVNET } from '../src/launch/venue.ts'
import { devnetConnection } from '../src/deployment.ts'
import { networks } from '../src/launch/networks.ts'
import { protection } from '../src/launch/operator.ts'
import { recordProgram } from '../src/launch/record.ts'
const main = process.argv.includes('--mainnet')
const rpc = main ? new Connection(networks.mainnet.backup, 'finalized') : devnetConnection()
const dir = main ? '.build/launch-mainnet/' : '.build/launch/'
if ((await rpc.getGenesisHash()) !== (main ? networks.mainnet.genesis : DEVNET))
  throw Error('Wrong Solana network.')
fs.mkdirSync(dir, { recursive: true })
const programs = {
  dbc: DBC,
  damm: DAMM,
  metaplex: METAPLEX_PROGRAM_ID,
  ...(main ? { record: recordProgram, squads: pins.squads } : {}),
}
const keys = {
  authority: await deriveDbcPoolAuthority(),
  config: DAMM_CONFIG,
  wsol: WSOL,
  ...(main ? { custom: CUSTOM_CONFIG } : {}),
}
const loader = 'BPFLoaderUpgradeab1e11111111111111111111111'
const { context, value } = await rpc.getMultipleAccountsInfoAndContext(
  [...Object.values(programs), ...Object.values(keys)].map(pk),
  { commitment: 'finalized' },
)
for (const [i, n] of Object.keys(keys).entries()) {
  const a = value[i + Object.keys(programs).length]
  if (!a || a.executable) throw Error('Missing ' + n)
  fs.writeFileSync(
    dir + n + '.json',
    JSON.stringify({ owner: String(a.owner), lamports: a.lamports, data: a.data.toString('base64') }),
  )
}
for (const [i, [n, id]] of Object.entries(programs).entries()) {
  const p = value[i]
  const pd = PublicKey.findProgramAddressSync([pk(id).toBuffer()], pk(loader))[0]
  if (!p?.executable || String(p.owner) !== loader || !p.data.subarray(4).equals(pd.toBuffer()))
    throw Error('Loader mismatch for ' + n)
  const account = await rpc.getAccountInfo(pd, { commitment: 'finalized', minContextSlot: context.slot })
  if (
    !account ||
    String(account.owner) !== loader ||
    account.data.readUInt32LE() !== 3 ||
    account.data.readBigUInt64LE(4) > BigInt(context.slot)
  )
    throw Error('Program changed. Capture again.')
  fs.writeFileSync(dir + n + '.so', account.data.subarray(45))
}
if (main) {
  // Keep the complete program and loader state for the same protection checks as production.
  const pd = PublicKey.findProgramAddressSync([pk(protection).toBuffer()], pk(loader))[0]
  const snapshot = await rpc.getMultipleAccountsInfoAndContext([pk(protection), pd], {
    commitment: 'finalized',
    minContextSlot: context.slot,
  })
  fs.writeFileSync(
    dir + 'protection.json',
    JSON.stringify({
      context: snapshot.context,
      value: snapshot.value.map(
        (a) => a && { ...a, owner: String(a.owner), data: [a.data.toString('base64'), 'base64'] },
      ),
    }),
  )
}
console.log(
  'Captured finalized ' + (main ? 'mainnet' : 'devnet') + ' accounts and programs at',
  context.slot,
)
