import assert from 'node:assert/strict'
import { checker } from '../lab/prove.mjs'
import { executionSource } from '../src/execution.ts'
import records from '../src/execution-records.json' with { type: 'json' }
for (const { request, q } of records) {
  const { proofs } = executionSource(request, q.out)
  for (const [language, proof] of Object.entries(proofs)) {
    const ok = await checker(language, proof)
    assert(ok.pass, ok.log)
    const changed = proof.replace('x - y ≤ ' + request.amount, 'x - y ≤ ' + (BigInt(request.amount) - 1n))
    assert.notEqual(changed, proof)
    const bad = await checker(language, changed)
    assert.equal(bad.exitCode, 1, bad.log)
    assert(!bad.pass)
    assert.match(bad.log, /unsolved|failed|cannot prove|counterexample|contradiction|TacticRefused|satisf/i)
    console.log(q.venue, language, 'accepted the exact bound and rejected the stronger claim.')
  }
}
