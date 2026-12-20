import { readFileSync as read } from 'node:fs'
import assert from 'node:assert/strict'
import { loadCompiler } from '../src/vendor/rattlec.js'
import { makeInterfaces } from '../src/interfaces.ts'
import {
  sources,
  starter,
  openArchive,
  makeProject,
  archive,
  validatePath,
  githubProject,
  textOf,
} from '../src/workspace.ts'
import { zipSync } from 'fflate'
const { lib } = JSON.parse(read('public/engine/examples.json'))
const compiler = await loadCompiler(read('public/engine/rattlec.wasm'))
const project = starter()
project.files['media/sample.bin'] = Uint8Array.of(1, 0, 127, 221, 255)
const restored = openArchive('project.zip', archive(project))
assert.deepEqual(restored.files, project.files)
assert.equal(restored.entry, 'src/lib.rt')
const build = (p) => compiler.compileFiles('examples/' + p.entry, sources(p, lib))
const original = build(restored)
assert(original.ok, original.error)
const iface = await makeInterfaces(
  read('public/engine/interfaces.wasm'),
  restored.entry,
  textOf(restored.files[restored.entry]),
  sources(restored, lib),
)
assert(iface.typescript)
restored.files['src/number.rt'] = new TextEncoder().encode('pub fn zero() -> u64 { 1 }')
const changed = build(restored)
assert(changed.ok)
assert.notDeepEqual(original.so, changed.so)
delete restored.files['src/number.rt']
assert(!build(restored).ok)
for (const k of ['../x.rt', '/bad', 'ok/../bad', '.git/files', 'a\\b', '__proto__', 'C:/bad'])
  assert.throws(() => validatePath(k))
assert.throws(() => openArchive('bad.zip', zipSync({ '../bad.rt': new Uint8Array() })))
assert.throws(() => makeProject('oversize', { 'x.rt': new Uint8Array(8388609) }))
await assert.rejects(
  githubProject('https://github.com.fake.test/a/b', '', () => {}, AbortSignal.timeout(2000)),
)
console.log(
  'Multi-file build, linked IDL, module edits, missing module, ZIP round trip and path/size validation passed.',
)
if (process.env.TEST_GITHUB) {
  const p = await githubProject(
    'https://github.com/RattleSolana/Rattler',
    '398be33953f8d4a4028fc7d12a310d4cb45351df',
    () => {},
    AbortSignal.timeout(180000),
  )
  assert.equal(Object.keys(p.files).length, 186)
  assert.equal(p.revision, '398be33953f8d4a4028fc7d12a310d4cb45351df')
  p.entry = 'examples/auction/src/lib.rt'
  const r = build(p)
  assert(r.ok, r.error)
  assert.deepEqual(openArchive('rattler.zip', archive(p)).files[p.entry], p.files[p.entry])
  console.log(
    'Complete GitHub snapshot pinned, 186 files imported, auction built and ZIP round trip verified.',
  )
}
for (const name of ['counter', 'vault', 'escrow', 'amm', 'multisig']) {
  const { examples } = JSON.parse(read('public/engine/examples.json'))
  const file = 'rattler_' + name + '.rt'
  const output = await makeInterfaces(
    read('public/engine/interfaces.wasm'),
    file,
    examples[file],
    lib,
    '11111111111111111111111111111111',
  )
  assert.equal(output.typescript, read('lab/clients/' + name + '.ts', 'utf8'), name + ' client drift')
}
console.log('All five bundled clients match generated interfaces.')
