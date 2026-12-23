// Maintainer task. Only local fixtures and a local isolated lab are used.
import { readFile, writeFile, rename } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { isolate } from '../lab/server.mjs'
import { compileBytes } from '../src/engine.ts'
import { exampleInput, refKey, reproduce, requestFor, review, suiteFor } from '../src/replay.ts'
const files = JSON.parse(await readFile('public/engine/examples.json', 'utf8'))
const bytes = new Uint8Array(await readFile('public/engine/rattlec.wasm')).buffer
const catalog = {}
for (const file of [...Object.keys(files.examples), 'counter-plus-one']) {
  const broken = file === 'counter-plus-one'
  const input = exampleInput(files, broken ? 'rattler_counter.rt' : file, broken)
  const a = await compileBytes(input, bytes)
  const lock = await reproduce(a, await compileBytes(input, bytes))
  const item = { lock }
  const suite = suiteFor(input.name)
  if (suite) {
    const { body } = requestFor(a, suite)
    const r = await isolate(JSON.parse(body))
    if (r.error) throw Error(r.error)
    const result = await review(a, suite, r)
    assert.equal(result.passed, !broken)
    assert(result.lean && result.antt)
    if (broken)
      assert(
        !result.vm && !result.trace && result.equations[0].holds === false && result.equations[1].holds,
      )
    console.log(
      file,
      result.cases.length,
      result.checks.length,
      result.values,
      result.lean,
      result.antt,
      result.vm,
      result.trace,
    )
    // Keep public statements and observed numbers. Omit random fixture IDs, logs and source program bytes.
    delete r.vm.programId
    delete r.vm.error
    for (const t of r.vm.cases) {
      t.logs = []
      t.explanation = ''
    }
    for (const mode of ['lean', 'antt']) r.proof[mode].log = ''
    await review(a, suite, r)
    item.receipt = r
  }
  catalog[refKey(a, broken)] = item
}
const dest = 'public/proofs/replays.json'
await writeFile(dest + '.tmp', JSON.stringify(catalog) + '\n')
await rename(dest + '.tmp', dest)
console.log(Object.keys(catalog).length, 'reproducible builds recorded')
