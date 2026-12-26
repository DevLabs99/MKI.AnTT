// Explicit devnet-only execution. The payer file is local to the CLI.
import { Keypair, PublicKey } from '@solana/web3.js'
import { parseArgs } from 'node:util'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { review, execute, genesis, devnetConnection } from '../src/deployment.ts'
import { checkRegistry } from '../src/guard-client.ts'
import { matchEvidence, policy, preset } from '../src/guards.ts'
import { nativeGuard } from '../lab/guard-run.mjs'
import { compileGuard } from './guard-build.mjs'
import { pilot } from './guard-pilot.mjs'

async function main() {
  const str = { type: 'string' },
    flag = { type: 'boolean' }
  const { values: v, tokens } = parseArgs({
    options: { plan: str, payer: str, program: str, journal: str, send: flag, help: flag },
    tokens: true,
  })
  if (v.help) {
    console.log(
      'npm run guard:devnet -- [--plan PLAN] [--program ID] [--payer DEVNET_KEYPAIR --send --journal NEW_FILE]',
    )
    return
  }
  if (
    tokens.length !== Object.keys(v).length ||
    Object.values(v).includes('') ||
    Boolean(v.send) !== Boolean(v.payer) ||
    Boolean(v.send) !== Boolean(v.journal)
  )
    throw Error('Use --help for options.')
  if (v.plan) {
    const info = lstatSync(v.plan)
    if (!info.isFile() || info.size > 4096) throw Error('Choose a small policy JSON file.')
  }
  const input = v.plan ? JSON.parse(readFileSync(v.plan, 'utf8')) : preset
  policy(input)
  const rpc = devnetConnection()
  if ((await rpc.getGenesisHash()) !== genesis) throw Error('Devnet required.')
  const b = await compileGuard(input)
  const estimates = await Promise.all(
    [37 + b.build.so.length, 36, 45 + b.build.so.length, 232, 128].map((n) =>
      rpc.getMinimumBalanceForRentExemption(n),
    ),
  )
  const peak = estimates.reduce((s, n) => s + n, 0) + 1000000
  console.log('Devnet · guard', b.build.hash, '· estimated funding including fee margin', peak, 'lamports')
  if (!v.send) {
    if (v.program) console.log(await checkRegistry(rpc, new PublicKey(v.program), b))
    return
  }
  const stat = lstatSync(v.payer)
  if (!stat.isFile() || stat.size > 1024 || stat.mode & 0o077)
    throw Error('Use a private devnet keypair file with mode 600.')
  const bytes = JSON.parse(readFileSync(v.payer, 'utf8'))
  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    bytes.some((x) => !Number.isInteger(x) || x < 0 || x > 255)
  )
    throw Error('Invalid keypair format.')
  const k = Keypair.fromSecretKey(Uint8Array.from(bytes))
  const funds = await rpc.getBalance(k.publicKey, 'confirmed')
  if (funds < (v.program ? estimates[3] + estimates[4] + 1000000 : peak))
    throw Error('Insufficient devnet SOL.')
  const e = await nativeGuard(input, b)
  matchEvidence(input, b, e)
  const log = {
    network: 'devnet',
    plan: input,
    payer: k.publicKey.toBase58(),
    hash: b.build.hash,
    events: [],
  }
  const save = () => writeFileSync(v.journal, JSON.stringify(log, null, 2) + '\n', { mode: 0o600 })
  writeFileSync(v.journal, '{}', { flag: 'wx', mode: 0o600 })
  const progress = (s) => {
    console.log(s)
    log.events.push(s)
    save()
  }
  let id
  if (v.program) id = new PublicKey(v.program)
  else {
    const wallet = {
      publicKey: k.publicKey,
      signAllTransactions: async (txs) =>
        txs.map((tx) => {
          tx.partialSign(k)
          return tx
        }),
    }
    const plan = await review(rpc, k.publicKey, b.build, { mode: 'deploy', extra: 0 })
    if (plan.cost > peak) throw Error('Quote exceeds the estimated funding.')
    const done = await execute(
      rpc,
      wallet,
      b.build,
      plan,
      (j) => {
        log.journal = j
        save()
      },
      progress,
    )
    id = new PublicKey(done.verified.program)
  }
  log.program = id.toBase58()
  save()
  log.pilot = await pilot(rpc, k, id, b, progress)
  save()
  console.log(JSON.stringify(log.pilot, null, 2))
}
main().catch((e) => {
  console.error('Devnet check incomplete.', e.message)
  process.exitCode = 1
})
