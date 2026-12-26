import { readFileSync, writeFileSync, renameSync } from 'node:fs'
import assert from 'node:assert/strict'
import { checker } from '../lab/prove.mjs'
import { replayPayouts } from '../lab/payout.mjs'

const record = process.argv[2] === '--record'
const proofs = []
for (const mode of ['lean', 'antt']) {
  const source = readFileSync('proofs/Payout.' + mode, 'utf8')
  const result = await checker(mode, source)
  assert.ok(result.pass, result.log)
  // Keep the claim intact and deliberately credit the wrong amount in the implementation.
  const wrong =
    mode === 'lean'
      ? source.replace('then c else', 'then t else')
      : source.replace('creator) c (cond', 'creator) t (cond')
  assert.notEqual(wrong, source)
  const negative = await checker(mode, wrong)
  assert.equal(negative.pass, false, mode + ' did not reject the changed payout')
  assert.equal(negative.exitCode, 1, negative.log)
  assert.match(negative.log, /creatorCredit|unsolved goals|failed|mismatch|cannot prove/i)
  const { version, sourceHash, exitCode, log } = result
  proofs.push({
    mode,
    version,
    source,
    sourceHash,
    exitCode,
    log,
    mutation: 'Creator credited treasury amount',
    rejected: !negative.pass,
  })
  console.log(mode + ' accepted the policy and rejected the swapped amount.')
}
const replay = await replayPayouts()
const data = { proofs, replay }
const dest = 'src/payout-record.json'
if (record) {
  writeFileSync(dest + '.tmp', JSON.stringify(data, null, 2) + '\n')
  renameSync(dest + '.tmp', dest)
} else {
  const saved = JSON.parse(readFileSync(dest, 'utf8'))
  // Tool timing and platform-dependent diagnostics are not part of proof identity.
  const stable = ({ proofs, replay }) => ({ proofs: proofs.map(({ log, ...proof }) => proof), replay })
  assert.deepEqual(stable(data), stable(saved))
}
console.log('Both compiled builds replayed all ' + replay.cases.length + ' cases from the same snapshot.')
