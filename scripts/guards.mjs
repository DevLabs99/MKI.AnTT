import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { isDeepStrictEqual } from 'node:util'
import { compileGuard } from './guard-build.mjs'
import { nativeGuard } from '../lab/guard-run.mjs'
import { matchEvidence, preset, policy } from '../src/guards.ts'

function json(path, max = 32768) {
  const s = statSync(path)
  if (!s.isFile() || s.size > max) throw Error('Choose a regular file within the size limit.')
  return JSON.parse(readFileSync(path, 'utf8'))
}
const str = { type: 'string' },
  flag = { type: 'boolean' }
async function main() {
  const { values: v, tokens } = parseArgs({
    tokens: true,
    options: { plan: str, out: str, verify: str, elf: str, check: flag, record: flag, help: flag },
  })
  if (v.help) {
    console.log(
      'npm run guards -- [--plan plan.json] [--out report.json] [--verify report.json] [--elf guard.so]',
    )
    return
  }
  if (
    tokens.length !== Object.keys(v).length ||
    Object.values(v).includes('') ||
    ((v.record || v.check) && tokens.length !== 1)
  )
    throw Error('Check options with --help.')
  const plan = v.plan ? json(v.plan, 4096) : preset
  policy(plan)
  const b = await compileGuard(plan)
  const report = await nativeGuard(plan, b)
  matchEvidence(plan, b, report)
  const file = new URL('../src/guard-record.json', import.meta.url)
  if (v.verify || v.check) {
    const saved = json(v.verify || file)
    if (!isDeepStrictEqual(report, saved)) throw Error('Independent execution differs from this report.')
  }
  if (v.elf) writeFileSync(v.elf, b.build.so, { flag: 'wx', mode: 0o600 })
  if (v.out) writeFileSync(v.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  if (v.record) writeFileSync(file, JSON.stringify(report, null, 2) + '\n')
  console.log(
    'PASS · Lean 4 + AnTT · ' +
      report.cases.length +
      ' LiteSVM transactions · ' +
      report.deltas.join(' / ') +
      ' lamports',
  )
  console.log('sBPF', b.build.hash, b.build.so.length, 'bytes')
  console.table(report.cases)
}
main().catch((e) => {
  console.error('Guard evidence incomplete.', e.message)
  process.exitCode = 1
})
