#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFile } from 'node:fs/promises'
import { compileBytes } from '../src/engine.ts'
import { binaryLimit, lockLimit, readLock, suites } from '../src/replay.ts'
import { assess, bundled, limit, rehearse } from '../src/rehearsal.ts'
import { limited, requestLab } from './release-io.mjs'

const root = new URL('../public/', import.meta.url)
const asset = (name) => readFile(new URL(name, root))
const flag = { type: 'boolean' },
  str = { type: 'string' }
const help = `node scripts/rehearse.mjs --demo [--lab]
node scripts/rehearse.mjs --suite NAME --candidate-lock FILE --candidate-so FILE
  [--baseline-lock FILE --baseline-so FILE] [--max-extra-cu N] [--max-extra-bytes N] [--lab]
Without --lab, only matching bundled records are used. --lab sends both builds to the local transaction lab.
0 passed within the selected scope, 1 blocked, 2 incomplete or invalid.`
async function main() {
  const { values: v, tokens } = parseArgs({
    strict: true,
    tokens: true,
    options: {
      demo: flag,
      help: flag,
      lab: flag,
      suite: str,
      'baseline-lock': str,
      'baseline-so': str,
      'candidate-lock': str,
      'candidate-so': str,
      'max-extra-cu': str,
      'max-extra-bytes': str,
    },
  })
  if (v.help) {
    console.log(help)
    return
  }
  if (tokens.length !== Object.keys(v).length || Object.values(v).includes(''))
    throw Error('Do not repeat or leave options empty.')
  const paths = ['baseline-lock', 'baseline-so', 'candidate-lock', 'candidate-so']
  if (v.demo && (v.suite || paths.some((k) => v[k]))) throw Error('Choose --demo or a pair of releases.')
  const suite = v.demo ? 'counter' : v.suite
  if (!suites.includes(suite)) throw Error('Choose --demo or --suite ' + suites.join('|') + '.')
  if (!v.demo && (!v['candidate-lock'] || !v['candidate-so'])) throw Error('Supply both candidate files.')
  if (!!v['baseline-lock'] !== !!v['baseline-so']) throw Error('Supply both baseline files or neither.')
  const limits = { extraBytes: limit(v['max-extra-bytes']), extraCU: limit(v['max-extra-cu']) }
  async function side(key) {
    if (v[key + '-lock']) {
      const lock = await readLock(
        new TextDecoder('utf8', { fatal: true }).decode(await limited(v[key + '-lock'], lockLimit)),
      )
      return { origin: 'files', lock, so: await limited(v[key + '-so'], binaryLimit) }
    }
    const wasm = new Uint8Array(await asset('engine/rattlec.wasm')).buffer
    return bundled(JSON.parse(await asset('engine/examples.json')), suite, key === 'candidate', (q) =>
      compileBytes(q, wasm),
    )
  }
  const source = v.lab
    ? { mode: 'local', run: requestLab }
    : { mode: 'recorded', catalog: JSON.parse(await asset('proofs/replays.json')) }
  const result = assess(
    await rehearse(await side('baseline'), await side('candidate'), suite, source),
    limits,
  )
  console.log(JSON.stringify(result, null, 2))
  process.exitCode = result.status === 'blocked' ? 1 : result.status === 'incomplete' ? 2 : 0
}
main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }))
  process.exitCode = 2
})
