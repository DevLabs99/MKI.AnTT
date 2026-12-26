import { parseArgs } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { compileBytes } from '../src/engine.ts'
import { suites } from '../src/replay.ts'
import { sample, readReport, decide, rebuild, equal, replayReport, validate } from '../src/verified.ts'
import { collect } from '../lab/evidence.mjs'
import { limited } from './release-io.mjs'

const asset = (name) => readFile(new URL('../public/engine/' + name, import.meta.url))
const read = async (file, limit) =>
  new TextDecoder('utf-8', { fatal: true }).decode(await limited(file, limit))
const flag = { type: 'boolean' },
  str = { type: 'string' }
const usage =
  'npm run verified -- [--suite counter|vault|amm|multisig|escrow | --broken | --plan FILE] [--verify REPORT] [--out NEW_FILE]'
async function main() {
  const { values: v, tokens } = parseArgs({
    tokens: true,
    options: {
      suite: str,
      plan: str,
      verify: str,
      out: str,
      broken: flag,
      record: flag,
      check: flag,
      help: flag,
    },
  })
  if (v.help) {
    console.log(usage)
    return
  }
  if (
    tokens.length !== Object.keys(v).length ||
    [v.suite, v.plan, v.broken, v.record, v.check].filter((x) => x !== undefined).length > 1 ||
    (v.verify !== undefined && (v.broken || v.suite || v.record || v.check)) ||
    ((v.record || v.check) && v.out) ||
    Object.values(v).includes('')
  )
    throw Error(usage)
  const data = JSON.parse(await asset('examples.json')),
    wasm = new Uint8Array(await asset('rattlec.wasm')).buffer
  const compile = (q) => compileBytes(q, wasm)
  const file = new URL('../src/verified-records.json', import.meta.url)
  if (v.record || v.check) {
    const records = {},
      previous = v.check ? JSON.parse(await readFile(file, 'utf8')) : {}
    for (const key of [...suites, 'fault']) {
      const plan = key === 'fault' ? sample(data, 'counter', true) : sample(data, key)
      const pair = await rebuild(plan, data, compile)
      const evidence = await collect(plan, pair)
      const d = await decide(plan, pair, evidence)
      if (d.pass !== (key !== 'fault') || !d.candidate.checks[0].lean || !d.candidate.checks[0].antt)
        throw Error(key + ' unexpected result ' + d.issues.join(', '))
      if (v.check) {
        await decide(plan, pair, previous[key])
        if (!sameEvidence(previous[key], evidence)) throw Error('Stale evidence for ' + key)
      }
      records[key] = evidence
      console.log(key, d.pass ? 'PASS' : 'BLOCKED as expected', d.rows.length, 'transaction comparisons')
    }
    if (v.record) await writeFile(file, JSON.stringify(records) + '\n')
    return
  }
  const saved = v.verify ? await readReport(await read(v.verify, 8388608)) : null
  if (v.suite && !suites.includes(v.suite)) throw Error(usage)
  const plan = v.plan
    ? JSON.parse(await read(v.plan, 2097152))
    : (saved?.plan ?? sample(data, v.suite, !!v.broken))
  validate(plan)
  if (saved && !equal(plan, saved.plan))
    throw Error('The submitted plan differs from the trusted release plan.')
  const pair = await rebuild(plan, data, compile)
  if (saved) await replayReport(saved, pair)
  const native = await collect(plan, pair)
  const d = await decide(plan, pair, native)
  if (saved && !sameEvidence(saved.evidence, native))
    throw Error('Native replay differs from saved evidence.')
  if (v.out) await writeFile(v.out, JSON.stringify(d.report) + '\n', { flag: 'wx', mode: 0o600 })
  console.log(
    plan.suite,
    d.pass ? 'PASS' : 'BLOCKED',
    d.candidate.lock.identity.binaryHash,
    '·',
    d.rows.length,
    'comparisons',
  )
  for (const c of d.candidate.checks)
    console.log('Lean', c.lean, 'AnTT', c.antt, 'witness', c.trace, JSON.stringify(c.values))
  for (const issue of d.issues) console.error(issue)
  if (!d.pass) process.exitCode = 1
}
function sameEvidence(a, b) {
  const stable = (e) => {
    const c = structuredClone(e)
    for (const side of [c.baseline, c.candidate])
      for (const r of side.receipts) {
        delete r.generatedAt
        for (const mode of ['lean', 'antt']) {
          delete r.proof[mode].elapsedMs
          delete r.proof[mode].log
        }
      }
    return c
  }
  return equal(stable(a), stable(b))
}
main().catch((e) => {
  console.error('INCOMPLETE', e.message)
  process.exitCode = 2
})
