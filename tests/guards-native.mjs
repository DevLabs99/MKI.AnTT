import assert from 'node:assert/strict'
import { compileGuard } from '../scripts/guard-build.mjs'
import { nativeGuard } from '../lab/guard-run.mjs'
import { checker } from '../lab/prove.mjs'
import { matchEvidence, preset, u64, generate } from '../src/guards.ts'
for (const rate of ['0', '3333', '10000']) {
  const plan = { creatorBps: rate, limit: String(u64), total: '999999' }
  const b = await compileGuard(plan),
    r = await nativeGuard(plan, b)
  matchEvidence(plan, b, r)
  assert.equal(r.deltas[0], String((999999n * BigInt(rate)) / 10000n))
  console.log('Checked', rate, 'bps and the u64 ceiling.')
}
for (const [mode, source] of Object.entries(generate(preset).proofs)) {
  const changed = source.replace('q * 5000 + w', 'q * 5000 + w + 1')
  assert.notEqual(changed, source)
  const r = await checker(mode, changed)
  assert.equal(r.pass, false)
  assert.equal(r.exitCode, 1, r.log)
  assert.match(r.log, /unsolved|failed|cannot prove|counterexample|contradiction|TacticRefused|satisf/i)
  console.log(mode, 'rejected an extra unit in the certificate formula.')
}
