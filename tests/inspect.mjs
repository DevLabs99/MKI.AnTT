import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { loadCompiler } from '../src/vendor/rattlec.js'
const { examples, lib } = JSON.parse(readFileSync('public/engine/examples.json'))
const { records } = JSON.parse(readFileSync('public/proofs/index.json'))
const compiler = await loadCompiler(readFileSync('public/engine/rattlec.wasm'))
const temp = '.build/images'
mkdirSync(temp, { recursive: true })
const run = (file, other, code = 0) => {
  const r = spawnSync('scripts/mki', ['inspect', file, ...(other ? [other] : [])], { encoding: 'utf8' })
  assert.equal(r.status, code, r.stderr)
  return JSON.parse(r.stdout)
}
function inspect(name, bytes) {
  const path = temp + '/' + name + '.so'
  writeFileSync(path, bytes)
  const read = run(path)
  assert.equal(read.sha256, createHash('sha256').update(bytes).digest('hex'))
  assert(read.codeBytes > 0)
  return path
}
for (const [name, s] of Object.entries(examples)) {
  const file = 'examples/' + name
  const r = compiler.compileFiles(file, { ...lib, [file]: s })
  inspect(name, r.so)
}
for (const r of records) if (r.lean.binary) inspect(r.key, Buffer.from(r.lean.binary, 'base64'))
const full = temp + '/hello.rt.so',
  other = temp + '/other.bin',
  bytes = readFileSync(full)
writeFileSync(other, Buffer.concat([bytes, Buffer.alloc(900)]))
assert.equal(run(full, other).equivalentWithPadding, true)
writeFileSync(other, bytes.subarray(0, bytes.length - 4))
assert.equal(run(full, other, 1).firstDifference, bytes.length - 4)
writeFileSync(other, Buffer.concat([bytes, Buffer.from([0, 0, 1])]))
assert.equal(run(full, other, 1).firstDifference, bytes.length + 2)
const change = Buffer.from(bytes)
change[212] ^= 1
writeFileSync(other, change)
assert.equal(run(full, other, 1).firstDifference, 212)
console.log(
  'Verified executable headers and exact comparison for',
  Object.keys(examples).length,
  'Rattle images and',
  records.filter((r) => r.lean.binary).length,
  'Lean images.',
)
