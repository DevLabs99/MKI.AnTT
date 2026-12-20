// Optional integration checks. Never asks a wallet to sign anything.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { loadCompiler } from '../src/vendor/rattlec.js'
import { createHash } from 'node:crypto'
const { examples } = JSON.parse(readFileSync('public/engine/examples.json'))
const programIds = {
  'unlock.rt': 'AFTvzSSvefzUSKLEouedr2RBiitVyoeoAx5h16n6JnkC',
  'counter.rt': '2Nxj6HWnyw6cjD7UMoTQgEgKguBGyoc2o4RMksbqmJPS',
  'amm.rt': 'BJVFp5v9PL6UNFA9y3cWFicgdS76M1dU7QtN3FMxEPsq',
  'bonding_curve.rt': '9omF6fdqVGj82BwMiZXsLF4191y3AVqG5ZDFUtsR6QQS',
}
const old = await loadCompiler(readFileSync('public/engine/rattle_svm-0.1.0.wasm'))
const jobs = [
  ['get_cluster_status', { cluster: 'devnet' }],
  ['get_cluster_status', { cluster: 'mainnet' }],
  ...Object.entries(programIds).map(([name, address]) => [
    'verify_program',
    { name, address, source: examples[name] },
  ]),
]
const data = jobs
  .map(([name, args], id) =>
    JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  )
  .join('\n')
const run = spawnSync(process.execPath, ['agents/mki.mts'], {
  input: data + '\n',
  encoding: 'utf8',
  timeout: 155000,
})
if (run.status !== 0) throw Error(run.stderr || 'RPC test timed out')
for (const line of run.stdout.trim().split('\n')) {
  const { id, result } = JSON.parse(line)
  const msg = result.content[0].text
  const name = jobs[id][1].name || jobs[id][1].cluster
  if (result.isError) {
    process.exitCode = 1
    console.log(name, msg)
    continue
  }
  const o = JSON.parse(msg)
  if (id < 2) console.log(name, o.epochInfo.absoluteSlot)
  else {
    const v = old.compile(examples[name])
    const archived =
      v.ok && createHash('sha256').update(v.so).digest('hex') === o.deployedWithPadding.sha256
    console.log(
      name,
      'slot',
      o.slot,
      'matched compiler',
      o.matchedCompiler,
      'legacy exact digest',
      archived,
    )
  }
}
