import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { changes, inspectProgram } from '../src/chain.ts'
const str = { type: 'string' }
const { values: v } = parseArgs({
  options: { program: str, network: str, baseline: str, save: str, once: { type: 'boolean' } },
})
if (!v.program || !['devnet', 'mainnet'].includes(v.network))
  throw Error('Use --program ID --network mainnet|devnet [--baseline file] [--once] [--save new-file]')
let base = v.baseline ? JSON.parse(readFileSync(v.baseline, 'utf8')) : null
let last = 0
do {
  try {
    const live = await inspectProgram(v.program, v.network)
    if (live.observed < last) throw Error('Stale observation')
    base ??= live
    const diff = changes(base, live)
    if (!last && v.save) writeFileSync(v.save, JSON.stringify(live, null, 2), { flag: 'wx' })
    last = live.observed
    console.log(JSON.stringify({ live, diff }))
    if (v.once && diff.length) process.exitCode = 1
  } catch (e) {
    console.error(JSON.stringify({ error: e.message }))
    if (v.once || !last) {
      process.exitCode = 2
      break
    }
  }
  if (!v.once) await sleep(60000)
} while (!v.once)
