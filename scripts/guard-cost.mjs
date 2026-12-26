// Compare the cost of executable payout guards locally. No proof checker runs inside sBPF.
import assert from 'node:assert/strict'
import { replayPayouts } from '../lab/payout.mjs'
const samples = []
const { cases, baseline, candidate } = await replayPayouts((row) => samples.push(row))
assert.equal(samples.length, 1 + 2 * cases.length)
console.log('LiteSVM research only. No deployment or on-chain AnTT verification.')
console.log('Executable bytes', baseline.bytes, 'to', candidate.bytes)
console.table(
  cases.map(({ label }, i) => {
    const a = samples[i + 1],
      b = samples[i + 1 + cases.length]
    assert.equal(a.wireBytes, b.wireBytes)
    assert.ok(b.wireBytes <= 1232 && b.cu > 0)
    return {
      case: label,
      wireBytes: b.wireBytes,
      baselineCU: a.cu,
      guardedCU: b.cu,
      change: b.cu - a.cu,
      code: b.code,
    }
  }),
)
