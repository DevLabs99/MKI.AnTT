import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { audit, example, expectedSplit, maxU64, sample, unit } from '../src/payout.ts'

test('every basis point, odd totals and u64 boundaries agree with the split product formula', () => {
  for (let bps = 0n; bps <= unit; bps++) {
    for (const n of [0n, 1n, 101n, 10000n, 20003n, 2n ** 53n + 1n, maxU64]) {
      const policy = { ...sample, total: String(n), bps: String(bps) }
      const { creatorPaid, treasuryPaid, remainder } = expectedSplit(policy)
      const c = (n / unit) * bps + ((n % unit) * bps) / unit
      const floorTreasury = (n * (unit - bps)) / unit
      assert.equal(BigInt(creatorPaid), c)
      assert.equal(BigInt(treasuryPaid), floorTreasury + BigInt(remainder !== '0'))
      assert.equal(c + BigInt(treasuryPaid), n)
    }
  }
})
test('all and only the expected splits are accepted for small totals', () => {
  for (const bps of ['0', '1', '3333', '5000', '9999', '10000']) {
    for (let i = 0; i <= 21; i++) {
      const p = { ...sample, total: String(i), bps }
      for (let c = 0; c <= i; c++) {
        const result = audit(p, { ...example(p), creatorPaid: String(c), treasuryPaid: String(i - c) })
        assert.ok(result.checks.conservation)
        assert.equal(result.pass, c === Math.floor((i * Number(bps)) / 10000))
      }
    }
  }
})
test('conservation, dust, amounts and both destinations fail independently', () => {
  assert.equal(audit(sample, example(sample)).pass, true)
  assert.deepEqual(audit(sample, example(sample, 'up')).checks, {
    conservation: true,
    floor: false,
    remainder: false,
    creator: true,
    treasury: true,
  })
  assert.deepEqual(audit(sample, example(sample, 'short')).checks, {
    conservation: false,
    floor: true,
    remainder: false,
    creator: true,
    treasury: true,
  })
  const even = { ...sample, total: '100' }
  assert.deepEqual(audit(even, example(even, 'swap')).checks, {
    conservation: true,
    floor: true,
    remainder: true,
    creator: false,
    treasury: false,
  })
  for (const k of ['creatorTo', 'treasuryTo']) {
    assert.equal(
      audit(sample, { ...example(sample), [k]: '2xea9jWJ9eca3dFiefTeSPP85c6qXqunCqL2h2JNffMW' }).pass,
      false,
    )
  }
  assert.equal(audit(sample, { ...example(sample), creatorTo: sample.treasury }).pass, false)
  assert.equal(
    audit(sample, { ...example(sample), creatorPaid: String(maxU64), treasuryPaid: String(maxU64) }).delta,
    String(2n * maxU64 - 101n),
  )
})
test('malformed numbers or keys cannot produce a verdict', () => {
  for (const bad of [
    '1e3',
    ' 1',
    '01',
    '-1',
    '+2',
    '4.0',
    '',
    null,
    ['1'],
    true,
    1,
    '1\n',
    String(maxU64 + 1n),
  ]) {
    assert.throws(() => expectedSplit({ ...sample, total: bad }))
    assert.throws(() => expectedSplit({ ...sample, bps: bad }))
    for (const k of ['creatorPaid', 'treasuryPaid'])
      assert.throws(() => audit(sample, { ...example(sample), [k]: bad }))
  }
  assert.throws(() => expectedSplit({ ...sample, bps: '10001' }))
  assert.throws(() => expectedSplit({ ...sample, creator: sample.treasury }))
  for (const k of ['', null, '1'.repeat(32), 'x'.repeat(44), '0'.repeat(32), ' ' + sample.creator]) {
    assert.throws(() => expectedSplit({ ...sample, treasury: k }))
    assert.throws(() => audit(sample, { ...example(sample), creatorTo: k }))
  }
})
test('CLI recomputes edited reports and separates blocked and invalid input', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mki-split-'))
  try {
    const path = join(dir, 'report.json')
    const run = (arg) => spawnSync(process.execPath, ['scripts/payout.mjs', arg], { encoding: 'utf8' })
    const demo = run('--demo')
    assert.equal(demo.status, 1)
    const data = JSON.parse(demo.stdout)
    data.pass = true
    writeFileSync(path, JSON.stringify(data))
    assert.equal(run(path).status, 1)
    data.observed = example(sample)
    writeFileSync(path, JSON.stringify(data))
    assert.equal(run(path).status, 0)
    for (const invalid of [
      '{}',
      '{',
      'x'.repeat(16385),
      JSON.stringify({ ...data, policy: { ...sample, total: 101 } }),
    ]) {
      writeFileSync(path, invalid)
      assert.equal(run(path).status, 2)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('pinned records bind to both proof files and the actual local program', () => {
  const { proofs, replay } = JSON.parse(readFileSync('src/payout-record.json'))
  const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
  assert.deepEqual(
    proofs.map((p) => p.mode),
    ['lean', 'antt'],
  )
  for (const p of proofs) {
    const file = 'proofs/Payout.' + p.mode
    assert.equal(hash(file), p.sourceHash)
    assert.equal(p.source, readFileSync(file, 'utf8'))
    assert.equal(p.exitCode, 0)
    assert.equal(p.rejected, true)
    assert.doesNotMatch(p.source, /\b(sorry|admit|axiom|postulate)\b/)
  }
  assert.equal(hash('lab/fixtures/payout.rt'), replay.sourceHash)
  assert.notEqual(replay.baseline.binaryHash, replay.candidate.binaryHash)
  assert.deepEqual(
    replay.baseline.steps.map((s) => s.code),
    [0, 0, 0, 0, 6, 5, 0],
  )
  assert.deepEqual(
    replay.candidate.steps.map((s) => s.code),
    [0, 9, 7, 7, 6, 5, 0],
  )
  for (const branch of [replay.baseline, replay.candidate]) {
    let prev = replay.seed.balances
    for (const step of branch.steps) {
      assert.ok(step.cu > 0)
      if (step.code !== 0) assert.deepEqual(step.balances, prev)
      assert.equal(
        step.balances.reduce((n, b) => n + BigInt(b), 0n),
        40000000n,
      )
      prev = step.balances
    }
  }
  assert.deepEqual(replay.candidate.steps.at(-1).balances, ['9979856', '10010071', '10010073', '10000000'])
})
