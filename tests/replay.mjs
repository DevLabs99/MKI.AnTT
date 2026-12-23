import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileBytes, digest } from '../src/engine.ts'
import {
  exampleInput,
  reproduce,
  readLock,
  lockBuild,
  compareLocks,
  firstDifference,
  compareReference,
  requestFor,
  review,
  suites,
  suiteFor,
  lockLimit,
} from '../src/replay.ts'

const files = JSON.parse(readFileSync('public/engine/examples.json'))
const wasm = new Uint8Array(readFileSync('public/engine/rattlec.wasm')).buffer
const catalog = JSON.parse(readFileSync('public/proofs/replays.json'))
const name = 'rattler_counter.rt'
const input = exampleInput(files, name)
const a = await compileBytes(input, wasm)
const lock = await lockBuild(a)
const actual = catalog[name]
const clean = actual.receipt

test('a new compiler instance reproduces the counter and the sealed historical lock', async () => {
  const second = await compileBytes(input, wasm)
  assert.deepEqual(await reproduce(a, second), await readLock(JSON.stringify(actual.lock)))
  assert.equal(firstDifference(a.so, second.so), null)
  assert.equal(suiteFor('src/' + name), 'counter')
  assert.equal(suiteFor('other_' + name), undefined)
  assert.throws(() => exampleInput(files, 'hello.rt', true))
  assert.throws(() => exampleInput(files, '__proto__'))
})
test('an edit that generates identical instructions invalidates the sample', async () => {
  const edit = await compileBytes({ ...input, source: input.source + '\n' }, wasm)
  assert.equal(edit.hash, a.hash)
  const changed = await lockBuild(edit)
  const diff = await compareReference(edit, changed, 'counter', actual)
  assert.deepEqual(
    diff.changes.map((r) => r.field),
    ['examples/' + name],
  )
  assert.equal(diff.recorded, undefined)
  assert.equal((await compareReference(a, lock, 'vault', actual)).recorded, undefined)
  await assert.rejects(compareReference(edit, lock, 'counter', actual))
  await assert.rejects(reproduce(a, edit), /inputs changed/)
})
test('compares program bytes even for prefix matches and corrupt output metadata', async () => {
  const so = a.so.slice()
  so[17] ^= 1
  assert.equal(firstDifference(a.so, so), 17)
  assert.equal(firstDifference(a.so, a.so.slice(0, 20)), 20)
  assert.equal(firstDifference(so.slice(0, 8), a.so), 8)
  await assert.rejects(lockBuild({ ...a, so }), /hash/)
  await assert.rejects(reproduce(a, { ...a, so, hash: await digest(so) }), /byte 17/)
  await assert.rejects(lockBuild({ ...a, name: 'wrong.rt' }))
})
test('lock rejects truncation, unexpected fields, unsafe paths and changed hashes', async () => {
  for (const change of [
    (r) => {
      r.extra = true
    },
    (r) => {
      r.identity.root = '../lost.rt'
    },
    (r) => {
      r.identity.files['a/../x.rt'] = a.hash
    },
    (r) => {
      r.identity.binaryHash = 'a'.repeat(64)
    },
    (r) => {
      r.identity.files[r.identity.root] = '0'.repeat(64)
    },
    (r) => {
      r.identity.version = 'x'
    },
    (r) => {
      r.identity.compilerHash = 'abc'
    },
    (r) => {
      r.checksum = '0'.repeat(64)
    },
    (r) => {
      r.identity.bytes = -1
    },
  ]) {
    const edited = structuredClone(lock)
    change(edited)
    await assert.rejects(readLock(JSON.stringify(edited)))
  }
  for (const text of ['{', 'null', '', ' '.repeat(lockLimit + 1)]) await assert.rejects(readLock(text))
  const reversed = structuredClone(lock)
  reversed.identity.files = Object.fromEntries(Object.entries(reversed.identity.files).reverse())
  assert.deepEqual(await readLock(JSON.stringify(reversed)), lock)
})
test('all five recorded suites match exact binaries and were checked by both provers', async () => {
  assert.equal(Object.keys(catalog).length, 19)
  for (const profile of suites) {
    const file = 'rattler_' + profile + '.rt'
    const build = await compileBytes(exampleInput(files, file), wasm)
    const { changes, recorded } = await compareReference(
      build,
      await lockBuild(build),
      profile,
      catalog[file],
    )
    assert.equal(changes.length, 0)
    assert(recorded.passed && recorded.vm && recorded.trace && recorded.lean && recorded.antt)
    assert(recorded.equations.every((row) => row.holds))
    assert(!/programId|"logs"|accessCode|binary":|source":/.test(JSON.stringify(recorded)))
  }
})
test('wrong increment passes both proofs and fails the concrete premise', async () => {
  const broken = await compileBytes(exampleInput(files, name, true), wasm)
  const item = catalog['counter-plus-one']
  assert.notEqual(broken.hash, a.hash)
  const r = await review(broken, 'counter', item.receipt)
  assert(r.lean && r.antt && !r.trace && !r.vm && !r.passed)
  assert.deepEqual(r.values, { prior: '1', delta: '7', current: '2' })
  assert.deepEqual(
    r.equations.map((row) => [row.left, row.op, row.right, row.holds]),
    [
      ['8', '=', '2', false],
      ['1', '<=', '2', true],
    ],
  )
  assert.equal(files.examples[name], input.source)
  await assert.rejects(review(a, 'counter', item.receipt))
  assert(compareLocks(lock, item.lock).some((t) => t.field === 'Executable'))
})
test('no substituted, inconsistent or incomplete evidence can produce a pass', async () => {
  for (const change of [
    (r) => {
      r.requestHash = '0'.repeat(64)
    },
    (r) => {
      r.proof.lean.source += ' '
    },
    (r) => {
      r.proof.antt.exitCode = 1
    },
    (r) => {
      r.vm.profile = 'vault'
    },
    (r) => {
      r.vm.engine = 'other'
    },
    (r) => {
      r.vm.binaryHash = 'f'.repeat(64)
    },
    (r) => {
      r.vm.cases.pop()
    },
    (r) => {
      r.vm.checks.pop()
    },
    (r) => {
      r.vm.cases[0].simulationAgrees = false
    },
    (r) => {
      r.vm.cases[0].observed = 'unknown'
    },
    (r) => {
      r.vm.cases[2].label = 'Changed'
    },
    (r) => {
      r.vm.checks[1].actual = r.vm.checks[1].expected = '999'
    },
    (r) => {
      r.vm.values.current = '2'
    },
    (r) => {
      delete r.vm.values.prior
    },
    (r) => {
      r.trace.comparisons[0].left = '0'
    },
    (r) => {
      r.proof.claim = 'x = x'
    },
    (r) => {
      r.pass = false
    },
    (r) => {
      r.trace.pass = false
    },
  ]) {
    const edited = structuredClone(clean)
    change(edited)
    await assert.rejects(review(a, 'counter', edited))
  }
  assert.throws(() => requestFor(a, 'custom'))
  assert.throws(() => requestFor({ ...a, so: new Uint8Array(524289) }, 'counter'))
  const { body } = requestFor(a, 'counter')
  assert.equal(JSON.parse(body).manifestHash, lock.identity.inputHash)
  assert(!body.includes(input.source))
})
test('CLI exit status, no overwrite, nested project, source drift, artifact offset and unsafe paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mki-release-'))
  function run(code, ...args) {
    const result = spawnSync(process.execPath, ['scripts/release.mjs', ...args], {
      encoding: 'utf8',
      timeout: 90000,
    })
    assert.equal(result.status, code, result.stderr || result.stdout)
    return result.stdout ? JSON.parse(result.stdout).rows[0] : null
  }
  try {
    const path = join(dir, 'baseline.json'),
      out = join(dir, 'output.so')
    const project = join(dir, 'project')
    mkdirSync(join(project, 'src'), { recursive: true })
    const source = join(project, 'src', 'lib.rt')
    writeFileSync(source, files.examples['hello.rt'])
    const args = ['--project', project, '--entry', 'src/lib.rt']
    assert.equal(run(0, ...args, '--write-lock', path).status, 'build_only')
    const initial = readFileSync(path, 'utf8')
    assert.equal(run(0, ...args, '--lock', path).changes.length, 0)
    run(2, ...args, '--write-lock', path)
    assert.equal(readFileSync(path, 'utf8'), initial)
    writeFileSync(source, files.examples['hello.rt'] + '\n')
    assert.deepEqual(
      run(1, ...args, '--lock', path).changes.map((c) => c.field),
      ['examples/src/lib.rt'],
    )
    run(2, '--project', project, '--entry', '../hello.rt')
    symlinkSync(source, join(project, 'link.rt'))
    run(2, ...args)
    writeFileSync(out, a.so)
    assert.equal(run(0, '--example', name, '--reference', '--artifact', out).recorded, true)
    writeFileSync(out, a.so.slice(0, 15))
    assert.equal(run(1, '--example', name, '--artifact', out).firstDifferentByte, 15)
    run(2, '--all', '--artifact', out)
    run(2, '--example', 'hello.rt', '--lab')
    run(2, '--example', 'hello.rt', '--version', 'unknown')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
