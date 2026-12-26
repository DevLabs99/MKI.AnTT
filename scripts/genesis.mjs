import { parseArgs } from 'node:util'
import { readFileSync as read, writeFileSync as write, statSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { genesis } from '../lab/genesis.mjs'
import { reference } from '../src/genesis.ts'
function json(path, max) {
  const s = statSync(path)
  if (!s.isFile() || s.size > max) throw Error('Invalid input file.')
  return JSON.parse(read(path, 'utf8'))
}
async function run() {
  const str = { type: 'string' }
  const { values: v, tokens } = parseArgs({
    tokens: true,
    options: {
      plan: str,
      verify: str,
      out: str,
      elf: str,
      record: { type: 'boolean' },
      check: { type: 'boolean' },
    },
  })
  if (
    tokens.length !== Object.keys(v).length ||
    Object.values(v).includes('') ||
    ((v.record || v.check) && tokens.length !== 1)
  )
    throw Error('Choose --plan, --verify, --out or --elf.')
  const plans =
    v.record || v.check
      ? [reference, { ...reference, received: '9949' }]
      : [v.plan ? json(v.plan, 4096) : reference]
  const reports = []
  for (const order of plans) {
    const { report, b } = await genesis(order)
    if (v.verify && !isDeepStrictEqual(report, json(v.verify, 300000)))
      throw Error('Fresh execution differs from the receipt.')
    if (v.out) write(v.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    if (v.elf) write(v.elf, b.build.so, { flag: 'wx', mode: 0o600 })
    console.log(report.verdict, report.id, report.commitments.binary, report.cases.length, 'transactions')
    reports.push(report)
    if (report.verdict === 'blocked' && !v.record && !v.check) process.exitCode = 1
  }
  const path = new URL('../src/settlements.json', import.meta.url)
  if (v.record) write(path, JSON.stringify(reports, null, 2) + '\n')
  if (v.check && !isDeepStrictEqual(reports, json(path, 700000))) throw Error('Recorded examples differ.')
}
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 2
})
