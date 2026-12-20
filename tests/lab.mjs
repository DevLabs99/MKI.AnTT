import { loadCompiler } from '../src/vendor/rattlec.js'
import { readFileSync as read } from 'node:fs'
import { runSuite } from '../lab/vm.mjs'
import assert from 'node:assert/strict'
const { lib, examples } = JSON.parse(read('public/engine/examples.json'))
const engine = await loadCompiler(read('public/engine/rattlec.wasm'))
const compile = (name) => {
  const file = 'examples/' + name,
    out = engine.compileFiles(file, { ...lib, [file]: examples[name] })
  assert.ok(out.ok, out.error)
  return Buffer.from(out.so).toString('base64')
}
for (const profile of ['counter', 'vault', 'escrow', 'amm', 'multisig', 'custom']) {
  const binary = compile(profile === 'custom' ? 'hello.rt' : 'rattler_' + profile + '.rt')
  const fixture = { instructions: [{ keys: [], data: '', expect: 'success' }] }
  const r = runSuite({ binary, profile, fixture })
  console.log(
    profile,
    r.pass,
    r.error ?? '',
    r.cases.map((c) => c.observed + ' ' + c.units),
    r.values,
    r.checks.filter((t) => !t.pass),
  )
  if (!r.pass) {
    console.log(r.cases.at(-1)?.logs?.slice(-4))
    process.exitCode = 1
  }
}
// Exercise the raw fixture adapter with both a writable and a read-only program account.
const binary = compile('counter.rt')
const fixture = {
  accounts: [{ owner: 'program', data: '0000000000000000' }],
  instructions: [
    { keys: [{ index: 1, writable: true }], data: '', expect: 'success', after: { 1: '0100000000000000' } },
    { keys: [{ index: 1, writable: false }], data: '', expect: 'reject', after: { 1: '0100000000000000' } },
  ],
}
const run = () => runSuite({ binary, profile: 'custom', fixture })
assert(run().pass)
fixture.instructions[0].after[1] = '0000000000000000'
assert.equal(run().pass, false)
fixture.instructions[0].data = 'bad hex'
assert.match(run().error, /hexadecimal/)
console.log('Post-state, rejected write, wrong output and malformed fixture tests passed.')
