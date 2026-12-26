import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { digest, compileBytes } from '../src/engine.ts'
import { sample, validate, decide, readReport, replayReport, rebuild } from '../src/verified.ts'
import { suites } from '../src/replay.ts'
const json = (file) => JSON.parse(readFileSync(file))
const files = json('public/engine/examples.json'),
  records = json('src/verified-records.json')
const wasm = new Uint8Array(readFileSync('public/engine/rattlec.wasm')).buffer
const compile = (q) => compileBytes(q, wasm)
const plan = sample(files)
const pair = await rebuild(plan, files, compile)
const result = await decide(plan, pair, records.counter)
test('all five profiles replay after an in-place upgrade', async () => {
  for (const s of suites) {
    const p = sample(files, s)
    const d = await decide(p, await rebuild(p, files, compile), records[s])
    assert.deepEqual(d.issues, [])
    assert.ok(d.candidate.carry.steps.length >= 2)
    assert.ok(d.rows.every((r) => r.ok && r.delta === 0))
  }
})
test('proved but faulty counter blocks from clean state and inherited state', async () => {
  const p = sample(files, 'counter', true)
  const d = await decide(p, await rebuild(p, files, compile), records.fault)
  assert.equal(d.pass, false)
  const r = d.candidate.checks[0]
  assert.ok(r.lean && r.antt && !r.trace && !r.vm)
  assert.equal(d.baseline.carry.values.current, '12')
  assert.equal(r.values.current, '2')
  assert.equal(d.candidate.carry.values.current, '6')
  assert.ok(d.issues.some((s) => s.includes('Account state changed')))
})
test('absolute and per-instruction budgets include inherited state', async () => {
  assert.ok(!(await decide({ ...plan, maxCU: 100 }, pair, records.counter)).pass)
  const data = structuredClone(records.counter)
  const step = data.candidate.carry.steps[0]
  step.units++
  step.simulationUnits++
  assert.ok(!(await decide(plan, pair, data)).pass)
  assert.ok((await decide({ ...plan, maxExtraCU: 1 }, pair, data)).pass)
})
test('replay rejects altered bytes, stale requests and contradictory verdicts even after resealing', async () => {
  const raw = JSON.stringify(result.report)
  assert.ok((await replayReport(await readReport(raw), pair)).pass)
  await assert.rejects(() => readReport(raw.replace('200000', '200001')))
  for (const change of [
    (r) => (r.candidate.binary += 'A'),
    (r) => r.issues.push('changed'),
    (r) => (r.evidence.candidate.receipts[0].requestHash = 'fake'),
    (r) => (r.evidence.candidate.receipts[0].proof.lean.source = 'invalid'),
  ]) {
    const r = JSON.parse(raw)
    delete r.checksum
    change(r)
    r.checksum = await digest(JSON.stringify(r))
    await assert.rejects(async () => replayReport(await readReport(JSON.stringify(r)), pair))
  }
})
test('missing checks, changed authority bytes or instructions, and interrupted upgrades never pass', async () => {
  for (const change of [
    (s) => s.steps.pop(),
    (s) => (s.steps[0].after[0].owner = 'changed'),
    (s) => (s.steps[0].data = 'changed'),
    (s) => (s.start[0].lamports = '0'),
    (s) => (s.steps[0].after[0].data = 'AA=='),
    (s) => s.steps[0].keys.reverse(),
    (s) => s.steps[0].simulationUnits++,
    (s) => s.checks.pop(),
  ]) {
    const data = structuredClone(records.counter)
    change(data.candidate.carry)
    assert.equal((await decide(plan, pair, data)).pass, false)
  }
  const data = structuredClone(records.counter)
  data.baseline.receipts = []
  await assert.rejects(() => decide(plan, pair, data))
})
test('custom invariants are additive and only refer to observed values', () => {
  assert.equal(validate({ ...plan, claim: 'prior + delta = current\n=> delta <= current' }).length, 2)
  for (const delta of [
    { claim: '=> absent <= current' },
    { claim: 'fake' },
    { maxCU: 0 },
    { maxExtraCU: 1.1 },
    { maxExtraBytes: -1 },
    { maxExtraCU: null },
    { suite: 'constructor' },
    { pass: true },
    { baseline: ' ' },
  ])
    assert.throws(() => validate({ ...plan, ...delta }))
})
