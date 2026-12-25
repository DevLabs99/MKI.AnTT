import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { compileBytes } from '../src/engine.ts'
import { exampleInput, lockBuild, suites } from '../src/replay.ts'
import { assess, bundled, byteChanges, limit, rehearse } from '../src/rehearsal.ts'

const files = JSON.parse(readFileSync('public/engine/examples.json'))
const wasm = new Uint8Array(readFileSync('public/engine/rattlec.wasm')).buffer
const compile = (q) => compileBytes(q, wasm)
const catalog = JSON.parse(readFileSync('public/proofs/replays.json'))
const samples = { mode: 'recorded', catalog }
const original = await bundled(files, 'counter', false, compile)
const broken = await bundled(files, 'counter', true, compile)
const demo = await rehearse(original, broken, 'counter', samples)
const row = (pair, label) => pair.rows.find((r) => r.label === label)
const invoke = (file, ...args) =>
  spawnSync(process.execPath, ['scripts/' + file + '.mjs', ...args], { encoding: 'utf8' })
test('compares real lock-bound transactions, model assumptions and compute deltas', () => {
  const report = assess(demo)
  assert.equal(report.status, 'blocked')
  assert.deepEqual(report.binary, {
    count: 6,
    first: 14416,
    offsets: [14416, 14417, 14420, 14424, 14425, 14428],
    sizeDelta: 0,
  })
  assert.equal(row(report, 'LiteSVM').change, 'regression')
  for (const mode of ['Lean 4', 'AnTT']) assert.equal(row(report, mode).candidate.pass, true)
  assert.equal(row(report, 'Exact sum').candidate.value, '2')
  assert.equal(row(report, 'Premise 1 · prior + delta = current').candidate.value, '8 = 2')
  assert.equal(row(report, 'Conclusion · prior <= current').candidate.pass, true)
  assert.equal(row(report, 'Rejected additions preserve state').change, 'missing')
  assert.equal(row(report, 'Increment by 18446744073709551615').cuDelta, 191)
  assert.doesNotMatch(
    JSON.stringify(report),
    /"(logs|source|asm|accessCode|so|body|authorization|methods)":/i,
  )
})
test('requires matching evidence on both sides of all five profiles', async () => {
  for (const profile of suites) {
    const a = profile === 'counter' ? original : await bundled(files, profile, false, compile)
    const report = assess(await rehearse(a, a, profile, samples), { extraBytes: 0, extraCU: 0 })
    assert.equal(report.status, 'sample_pass')
    assert.equal(report.binary.first, null)
    assert.ok(report.rows.every((r) => r.change === 'same'))
    assert.ok(report.rows.some((r) => r.group === 'Transactions'))
  }
})
test('a broken baseline blocks promotion even when the candidate fixes it', async () => {
  const reverse = assess(await rehearse(broken, original, 'counter', samples))
  assert.equal(reverse.status, 'blocked')
  assert.match(reverse.issues[0], /Baseline/)
  assert.equal(row(reverse, 'Witness').change, 'recovery')
  assert.equal(row(reverse, 'Increment by 18446744073709551615').cuDelta, -191)
})
test('zero is an enforced limit, matching the limit is allowed, missing rows are never savings', async () => {
  const pair = await rehearse(original, original, 'counter', samples)
  const tx = row(pair, 'Increment by 5')
  tx.cuDelta = 9
  pair.binary.sizeDelta = 1
  assert.equal(assess(pair).status, 'sample_pass')
  assert.equal(assess(pair, { extraCU: 9, extraBytes: 1 }).status, 'sample_pass')
  assert.equal(assess(pair, { extraCU: 0, extraBytes: 0 }).issues.length, 2)
  assert.equal(row(demo, 'Rejected additions preserve state').cuDelta, null)
  assert.equal(limit('0'), 0)
  assert.equal(limit(''), undefined)
  for (const text of ['-1', '2.2', '1e2', ' 0', '9999999999', 'NaN']) assert.throws(() => limit(text))
  for (const n of [NaN, Infinity, -1, 1.5]) assert.throws(() => assess(pair, { extraCU: n }))
})
test('counts truncated and appended data, bounding the offset list', () => {
  const a = Uint8Array.of(1, 0, 0),
    b = a.slice(0, 1)
  assert.deepEqual(byteChanges(a, b), { first: 1, count: 2, offsets: [1, 2], sizeDelta: -2 })
  assert.equal(byteChanges(b, a).sizeDelta, 2)
  assert.equal(byteChanges(new Uint8Array(300), b).offsets.length, 16)
  assert.equal(byteChanges(b, new Uint8Array(80)).first, 0)
})
test('comment-only edits and unrelated suites cannot borrow a passing sample', async () => {
  const input = exampleInput(files, 'rattler_counter.rt')
  const candidate = await compile({ ...input, source: input.source + '\n// new revision\n' })
  const artifact = { origin: 'files', lock: await lockBuild(candidate), so: candidate.so }
  const r = assess(await rehearse(original, artifact, 'counter', samples))
  assert.equal(r.binary.count, 0)
  assert.equal(r.candidate.evidence, null)
  assert.equal(r.status, 'incomplete')
  assert.equal(assess(await rehearse(original, original, 'vault', samples)).status, 'incomplete')
})
test('validates both lock and program pairs before the first request', async () => {
  let requests = 0
  const worker = {
    mode: 'local',
    run: () => {
      requests++
    },
  }
  const invalid = { ...broken, so: original.so }
  await assert.rejects(rehearse(original, invalid, 'counter', worker), /candidate executable/)
  const edited = structuredClone(original)
  edited.lock.identity.bytes++
  await assert.rejects(rehearse(edited, original, 'counter', worker), /checksum/)
  await assert.rejects(rehearse(original, broken, '__proto__', worker), /suite/)
  assert.equal(requests, 0)
})
test('malformed receipts and stale jobs cannot turn into live or historical passes', async () => {
  const pass = catalog['rattler_counter.rt'].receipt
  const forged = structuredClone(pass)
  forged.trace.comparisons[0].left = '99'
  await assert.rejects(
    rehearse(original, original, 'counter', { mode: 'local', run: () => forged }),
    /Witness/,
  )
  await assert.rejects(
    rehearse(original, broken, 'counter', { mode: 'local', run: () => pass }),
    /request or build/,
  )
  let requests = 0
  const c = new AbortController()
  await assert.rejects(
    rehearse(
      original,
      original,
      'counter',
      {
        mode: 'local',
        run: () => {
          requests++
          c.abort()
          return pass
        },
      },
      c.signal,
    ),
    { name: 'AbortError' },
  )
  assert.equal(requests, 1)
})
test('CI exports reviewed programs and distinguishes success, regression and invalid input', () => {
  const folder = mkdtempSync(join(tmpdir(), 'mki-pair-'))
  try {
    const json = join(folder, 'build.json'),
      bin = join(folder, 'build.so')
    const release = ['--example', 'rattler_counter.rt', '--write-lock', json, '--write-so', bin]
    const pair = ['--suite', 'counter', '--candidate-lock', json, '--candidate-so', bin]
    const run = invoke('release', ...release)
    assert.equal(run.status, 0, run.stderr)
    assert.equal(invoke('release', ...release).status, 2)
    const ok = invoke('rehearse', ...pair, '--max-extra-cu', '0')
    assert.equal(ok.status, 0, ok.stderr)
    assert.equal(JSON.parse(ok.stdout).status, 'sample_pass')
    const no = invoke('rehearse', '--demo')
    assert.equal(no.status, 1)
    assert.equal(JSON.parse(no.stdout).status, 'blocked')
    assert.equal(invoke('rehearse', ...pair, '--max-extra-cu', '-2').status, 2)
    assert.equal(invoke('rehearse', '--demo', ...pair).status, 2)
    assert.equal(invoke('rehearse', ...pair, '--baseline-lock', json).status, 2)
    assert.equal(invoke('rehearse', ...pair, '--suite', 'counter').status, 2)
    writeFileSync(bin, broken.so)
    const changed = invoke('rehearse', ...pair)
    assert.equal(changed.status, 2)
    assert.match(changed.stderr, /does not match/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
