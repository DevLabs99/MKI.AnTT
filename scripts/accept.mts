// The catalogue accepts only a user-selected, byte-matched devnet program.
// Treat everything in the submission as untrusted, including previous receipts.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { PublicKey } from '@solana/web3.js'

async function verify() {
  const candidate = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const { name, address, source } = candidate
  if (typeof name !== 'string' || !/^[-\w]{1,64}\.rt$/.test(name)) throw Error('Provide an .rt filename.')
  if (typeof address !== 'string' || new PublicKey(address).toBase58() !== address)
    throw Error('Invalid address.')
  if (typeof source !== 'string' || Buffer.byteLength(source) > 131072 || source.includes('\0'))
    throw Error('Invalid source.')
  const call = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'verify_program', arguments: { name, address, source, cluster: 'devnet' } },
  }
  const child = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../agents/mki.mts', import.meta.url))],
    {
      input: JSON.stringify(call) + '\n',
      timeout: 35000,
      encoding: 'utf8',
      maxBuffer: 1_000_000,
    },
  )
  if (child.status !== 0) throw Error('Verifier unavailable.')
  const response = JSON.parse(child.stdout)
  if (!response.result || response.result.isError) throw Error('Unable to confirm on devnet.')
  const result = JSON.parse(response.result.content[0].text)
  if (!result.matchedCompiler) throw Error('Source and deployed bytes differ.')
  const sourceHash = createHash('sha256').update(source).digest('hex')
  const record = {
    name,
    address,
    source,
    cluster: 'devnet',
    sourceHash,
    verifiedSlot: result.slot,
    authority: result.authority,
    compiler: result.matchedCompiler,
    deployedHash: result.deployedWithPadding.sha256,
  }
  process.stdout.write(JSON.stringify(record))
}
verify().catch(() => {
  console.error('Rejected. Supply a valid byte-matched devnet source and try again.')
  process.exitCode = 1
})
