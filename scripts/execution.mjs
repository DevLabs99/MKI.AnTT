import { parseArgs } from 'node:util'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { capture, quote } from '../src/market.mjs'
import { checkReport, parseRequest, same } from '../src/execution.ts'
import { compileGuard, execute } from '../lab/execution.mjs'

const string = { type: 'string' },
  flag = { type: 'boolean' }
const { values: o } = parseArgs({
  options: {
    pool: string,
    side: string,
    amount: string,
    tolerance: string,
    plan: string,
    out: string,
    verify: string,
    quote: flag,
    replay: flag,
    elf: string,
    source: string,
  },
})
async function read(path) {
  if ((await stat(path)).size > 400000) throw Error('Input exceeds 400 KB.')
  return JSON.parse(await readFile(path, 'utf8'))
}
if (
  [o.pool, o.plan, o.verify].filter(Boolean).length !== 1 ||
  (o.replay && !o.verify) ||
  (o.quote && (o.verify || o.elf || o.source))
)
  throw Error('Choose --pool with --side, --amount, --tolerance, or --plan, or --verify [--replay].')
const saved = o.verify ? await read(o.verify) : null
const request = parseRequest(
  o.verify
    ? saved.request
    : o.plan
      ? await read(o.plan)
      : { pool: o.pool, side: o.side, amount: o.amount, tolerance: o.tolerance },
)
let result, b
if (o.verify) {
  const q = await quote(request, saved.snapshot)
  b = await compileGuard(request, q.out)
  await checkReport(saved, request, q, b)
  if (o.replay) {
    const { snapshot, elf } = await capture(request, true)
    if (!same(saved.snapshot.deployment, snapshot.deployment))
      throw Error('Venue deployment changed since recording.')
    const { report } = await execute(request, { snapshot: saved.snapshot, elf })
    if (report.id !== saved.id) throw Error('Replay diverged from the supplied receipt.')
  }
  result = {
    id: saved.id,
    checks: o.replay
      ? 'Native proofs and all six traces matched'
      : 'Offline consistency only. Unsigned receipt.',
  }
} else if (o.quote) {
  const { snapshot } = await capture(request)
  result = await quote(request, snapshot)
} else {
  const run = await execute(request)
  b = run.b
  result = run.report
}
if (o.elf) await writeFile(o.elf, b.build.so)
if (o.source) await writeFile(o.source, b.program)
if (o.out) await writeFile(o.out, JSON.stringify(result) + '\n')
else console.log(JSON.stringify(result, null, 2))
